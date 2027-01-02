// SPDX-License-Identifier: GPL-3.0-or-later
// A node and a contract for tests: the simulated vault behind JSON-RPC, with the ABI of the real
// one. Proofs and signatures are checked for real. The contract's own code isn't here, so what it
// accepts and refuses is what this vault does.
import {
  type VaultIdentity,
  type WalletEvent,
  Trees,
  WalletError,
  depositContext,
  isOperation,
  vaultStateOf,
  withdrawContext,
} from '@galeon/wallet-core'
import { approvalSummary } from '../../src/chain/approvals.js'
import { ChainVault } from '../../src/chain/chain-vault.js'
import { galeonVault } from '../../src/chain/galeon-vault.js'
import { CallRefused, type Call, Rpc, type Transport, hexAddress } from '../../src/chain/rpc.js'
import { ConnectionError, type Receipt } from '../../src/vault/vault.js'
import { type Log, answer, callOf, logOf, proofOf, refuse } from './abi.js'
import type { SimulatedVault } from './simulated-vault.js'
import { MULTICALL, balancesAnswer } from './token.js'

const number = (x: number) => '0x' + x.toString(16)
const bare = (hex: unknown) => (hex as string).slice(2)
const NOBODY = hexAddress(0n)
const NO_BYTES = '0x' + '00'.repeat(32)

/** The logs a vault writes for one event. The app has no use for some of them. */
function logsOf(e: WalletEvent): Log[] {
  if (e.kind === 'key') {
    const keys = { nullifyingKeyHash: e.nkh, authDigest: e.auth, viewingKey: '0x' + e.pub }
    const registered = { owner: hexAddress(e.owner), ...keys, leafIndex: 0n, position: 0n }
    return [logOf('KeysRegistered', registered)]
  }
  if (e.kind === 'exit') {
    const { nullifier } = e
    const owner = { owner: NOBODY, value: 1n, label: 1n, fee: 0n, feeRecipient: NOBODY }
    return [
      logOf('NullifierSpent', { nullifier, position: 0n, operation: 2 }),
      logOf('PublicReturn', { commitment: 1n, nullifier, ...owner }),
    ]
  }
  if (!isOperation(e)) {
    return [logOf('RootPublished', { tree: 2, root: 1n, size: 1n, timestamp: e.time })]
  }
  const [{ cm: commitment, leaf, time: timestamp }] = e.outputs
  const envelope = '0x' + e.envelopes[0]
  const note = logOf('NoteAdded', { leafIndex: BigInt(leaf), commitment, timestamp, envelope })
  const free = { fee: 0n, feeRecipient: NOBODY }
  if (e.kind === 'deposit') {
    const paid = { funder: hexAddress(e.funder), value: e.value, ...free }
    return [note, logOf('Deposit', { commitment, ...paid, approvalsRecord: '0x' + e.aspEnvelope })]
  }
  const { nullifier, amountOut } = e
  const terms = { destination: NOBODY, amountOut, ...free, adapter: NOBODY, quoteId: NO_BYTES }
  return [
    logOf('NullifierSpent', { nullifier, position: 0n, operation: 1 }),
    note,
    logOf('Withdrawal', { nullifiers: [nullifier], ...terms }),
  ]
}

function returnOf(args: Readonly<Record<string, unknown>>) {
  const said = args.terms as Fields & Text
  const { commitment, keystoreRoot, value, label, fee, deadline } = said
  const [owner, feeRecipient] = [BigInt(said.owner), BigInt(said.feeRecipient)]
  const terms = { commitment, keystoreRoot, owner, value, label, fee, feeRecipient, deadline }
  return { nullifier: args.nullifier as bigint, terms }
}

/** The contract's name for each refusal of the simulated vault. */
const ERRORS: Record<string, string> = {
  deadline: 'DeadlinePassed',
  spent: 'NullifierAlreadySpent',
  registered: 'OwnerAlreadyRegistered',
  signature: 'InvalidSignature',
  commitment: 'CommitmentAlreadyUsed',
  amount: 'ZeroValue',
  fee: 'FeeTooHigh',
  length: 'WrongEnvelopeLength',
  proof: 'InvalidProof',
  'public signals': 'InvalidProof',
  approvals: 'ApprovedRootSizeMismatch',
  funder: 'CallerNotFunder',
  publisher: 'CallerNotPublisher',
  owner: 'CallerNotOwner',
  note: 'CommitmentNotIssued',
}
/** Values for whatever an error names. Nobody reads them. */
const DETAILS = {
  ...{ deadline: 1n, nullifier: 1n, owner: NOBODY, commitment: 1n, fee: 1n, length: 1n },
  ...{ root: 1n, size: 1n, caller: NOBODY, retiredAt: 1n },
}

type Fields = Record<string, bigint>
type Text = Record<string, string>

function withdrawalOf(vault: VaultIdentity, args: Readonly<Record<string, unknown>>) {
  const terms = args.terms as Fields & Text
  const { state, keystore, approved } = args.roots as Fields
  const [envelope] = (args.envelopes as string[]).map(bare)
  const call = {
    ...{ destination: BigInt(terms.destination), amountOut: terms.amountOut, fee: terms.fee },
    ...{ feeRecipient: BigInt(terms.feeRecipient), adapter: BigInt(terms.adapter) },
    ...{ quoteId: bare(terms.quoteId), deadline: terms.deadline, envelopes: [envelope] },
    shape: [Number(terms.shape) >> 8, Number(terms.shape) & 255] as const,
  }
  const paid = [call.amountOut, call.amountOut ? vault.token : 0n]
  const spent = [args.nullifier, args.commitment, state, keystore, approved]
  const signals = [...spent, ...paid, withdrawContext(vault, call)]
  const proof = proofOf(args.proof as string, signals)
  return { ...call, amount: call.amountOut, envelope, proof }
}

function depositOf(vault: VaultIdentity, args: Readonly<Record<string, unknown>>) {
  const terms = args.terms as Fields & Text
  const { commitment, value, fee, deadline } = terms
  const call = {
    ...{ funder: BigInt(terms.funder), commitment, value, fee, deadline },
    ...{ feeRecipient: BigInt(terms.feeRecipient) },
    ...{ envelope: bare(args.envelope), aspEnvelope: bare(args.approvalsRecord) },
  }
  const signals = [commitment, vault.token, value, depositContext(vault, call).context]
  return { ...call, proof: proofOf(args.proof as string, signals) }
}

function registrationOf(vault: VaultIdentity, args: Readonly<Record<string, unknown>>) {
  const { nullifyingKeyHash: nkh, authDigest: auth, nonce, deadline } = args as Fields
  const keys = { owner: BigInt(args.owner as string), nkh, auth, pub: bare(args.viewingKey) }
  return { keystore: vault.vault, nonce, deadline, keys, signature: args.signature as string }
}

/** The only account that may publish approvals here. */
export const PUBLISHER = 0x9b11cn

export function chainOver(
  vault: SimulatedVault,
  list?: () => readonly bigint[],
  publisher = PUBLISHER,
  approvalsKey = '00'.repeat(32)
) {
  const leaves: bigint[] = []
  const published = () => list?.() ?? leaves
  const receipts = new Map<string, unknown>()
  const seen: string[] = []
  /** Money that went straight to an address, outside the vault. */
  const straight = new Map<bigint, bigint>()
  /** Whose balances were asked for, one list for each call. */
  const balancesAsked: (readonly bigint[])[] = []
  const log = async () => (await vault.history()).log

  async function run(on: SimulatedVault, { data, from }: Pick<Call, 'data' | 'from'>) {
    const { name, args } = callOf(data)
    // The app reads through here, but the vault takes only these five calls.
    if (name === 'register') {
      const call = registrationOf(on.identity, args)
      return on.registerSigned(call, call)
    }
    if (name === 'withdraw') return on.withdraw(withdrawalOf(on.identity, args))
    if (name === 'publicReturn') {
      const { nullifier, terms } = returnOf(args)
      const { commitment, keystoreRoot, owner, value, label } = terms
      // Without a signature, only from the owner's own account.
      if (args.signature !== '0x') throw new WalletError('signature')
      if (from !== owner) throw new WalletError('owner')
      const signals = [nullifier, commitment, keystoreRoot, owner, value, identity.token, label]
      return on.publicReturn({ nullifier, terms, proof: proofOf(args.proof as string, signals) })
    }
    if (name === 'deposit') {
      const call = depositOf(on.identity, args)
      // It takes a payment only from who pays it, and approvals only from their publisher.
      if (from !== call.funder) throw new WalletError('funder')
      return on.deposit(call)
    }
    if (name !== 'publishApprovals') throw new Error(name)
    if (from !== publisher) throw new WalletError('publisher')
    const { root, size } = approvalSummary(published())
    if (args.root !== root || args.size !== BigInt(size)) throw new WalletError('approvals')
    return on.approve(published().at(-1) as bigint)
  }

  /** An old root has three names, by what is old. */
  async function refusalOf(reason: string, data: string): Promise<string> {
    if (reason !== 'old root') return refuse(ERRORS[reason], DETAILS)
    const { name, args } = callOf(data)
    if (name === 'publicReturn') return refuse('UnknownRoot', { ...DETAILS, tree: 1 })
    const { approved, state } = args.roots as Fields
    const now = (await vault.history()).state
    if (approved !== now.asp.root) return refuse('ApprovedRootReplaced', DETAILS)
    if (state !== now.state.root) return refuse('StateRootExpired', DETAILS)
    return refuse('UnknownRoot', { ...DETAILS, tree: 1 })
  }

  const { identity } = vault
  let broken: (() => string) | undefined
  const fixed: Record<string, unknown> = {
    release: 1n,
    ...{ token: hexAddress(identity.token), keystore: hexAddress(identity.vault) },
    ...{ version: identity.version, configId: '0x' + identity.configId, deploymentBlock: 1n },
    approvalsEncryptionKey: '0x' + approvalsKey,
  }

  async function read(
    { to, data, from }: { to: string; data: string; from?: string },
    block: 'latest' | { readonly blockHash: string }
  ) {
    if (BigInt(to) === MULTICALL) {
      const held = (x: bigint) => (straight.get(x) ?? 0n) + vault.paidTo(x)
      const { answer: balances, asked } = balancesAnswer(identity.token, data, held)
      balancesAsked.push(asked)
      return balances
    }
    // Any other address has no contract, and a node answers with nothing.
    if (BigInt(to) !== identity.vault) return '0x'
    const { name, args } = callOf(data)
    if (name === 'release' && broken) return broken()
    if (name in fixed) return answer(name, fixed[name])
    const whole = await log()
    const last = block === 'latest' ? whole.length : await numberOf(block.blockHash)
    const all = whole.slice(0, last)
    if (name === 'ownerRecord') {
      const owner = BigInt(args.owner as string)
      const e = all.find((x) => x.kind === 'key' && x.owner === owner)
      const keys = e?.kind === 'key' ? e : { nkh: 0n, auth: 0n, pub: '00'.repeat(32) }
      const { nkh: nullifyingKeyHash, auth: authDigest, pub } = keys
      const record = { registered: e !== undefined, nullifyingKeyHash, authDigest }
      return answer(name, { ...record, viewingKey: '0x' + pub, nonce: 0n })
    }
    if (name !== 'summary') {
      const caller = from === undefined ? from : BigInt(from)
      const tried: Promise<Receipt> = run(vault.copy(), { data, from: caller })
      await tried.catch(async (err: unknown) => {
        if (!(err instanceof WalletError)) throw err
        throw new CallRefused(await refusalOf(err.reason, data))
      })
      return '0x'
    }
    const { state, keystore, asp, nullifiers, deliveries } = vaultStateOf(Trees.of(all), all)
    const tree = ({ root, size }: { root: bigint; size: number }) => ({ root, size: BigInt(size) })
    return answer(name, {
      ...{ state: tree(state), keystore: tree(keystore), approved: tree(asp) },
      ...{ spentCount: BigInt(nullifiers.count), spentHash: '0x' + nullifiers.running },
      ...{ deliveredHash: '0x' + deliveries.running, paused: false, switchedOff: false },
    })
  }

  /** One event in each block. Block 0 is empty. */
  const hashAt = (events: readonly WalletEvent[], n: number) =>
    '0x' + (events[n - 1]?.blockHash ?? '00'.repeat(32))
  async function numberOf(hash: string): Promise<number> {
    const events = await log()
    const found = [...events.keys(), events.length].find((n) => hashAt(events, n) === hash)
    if (found === undefined) throw new ConnectionError()
    return found
  }

  const transport: Transport = async (method, params) => {
    seen.push(method)
    if (method === 'eth_getBlockByNumber') {
      const { log, time } = await vault.history()
      const [name] = params as [string]
      const n = name.startsWith('0x') ? Number(name) : log.length
      if (n > log.length) return null
      // The latest block is always a new one. The others keep the time of what is in them.
      const at = name === 'latest' ? time : (log[n - 1]?.time ?? 0n)
      return { number: number(n), hash: hashAt(log, n), timestamp: number(Number(at)) }
    }
    if (method === 'eth_call')
      return read(params[0] as Text & { to: string; data: string }, params[1] as 'latest')
    if (method === 'eth_getTransactionReceipt') return receipts.get(params[0] as string) ?? null
    if (method !== 'eth_getLogs') throw new Error(method)
    const { address, fromBlock, toBlock } = params[0] as Record<string, string>
    const inside = (await log()).filter((e) => e.height >= +fromBlock && e.height <= +toBlock)
    return inside.flatMap((e) =>
      logsOf(e).map((x, i) => ({
        address,
        ...x,
        blockNumber: number(e.height),
        blockHash: '0x' + e.blockHash,
        transactionHash: '0x' + e.tx,
        logIndex: number(i),
      }))
    )
  }

  /** Puts the call in a block at once, accepted or not. */
  const send = async (call: Call): Promise<string> => {
    try {
      const { tx, height } = await run(vault, call)
      receipts.set('0x' + tx, { status: '0x1', blockNumber: number(height) })
      return tx
    } catch {
      const tx = receipts.size.toString(16).padStart(64, 'f')
      receipts.set('0x' + tx, { status: '0x0', blockNumber: '0x1' })
      return tx
    }
  }

  /** An account that signs its own transactions. */
  const as = (address: bigint) => ({
    address,
    send: (call: Call) => send({ ...call, from: address }),
  })

  const network = {
    identity: vault.identity,
    keystore: vault.identity.vault,
    startBlock: 1,
    readTag: 'latest' as const,
  }
  const connect = (change: Partial<ConstructorParameters<typeof ChainVault>[0]> = {}) =>
    new ChainVault({
      network,
      rpc: new Rpc(transport, 2),
      binding: galeonVault,
      sender: { send },
      approvals: async () => published(),
      wait: { every: 1, times: 3 },
      ...change,
    })
  /** Approves through the chain, as the service's own command does. */
  const approve = async (leaf: bigint) => {
    leaves.push(leaf)
    await connect({ sender: as(publisher) }).publishApprovals(approvalSummary(leaves))
  }
  /** Replaces the vault's code, as far as the app can see. It may not say its number any more. */
  const upgrade = (release: bigint | (() => string)) => {
    broken = typeof release === 'function' ? release : undefined
    fixed.release = release
  }
  /** A transfer of an ordinary wallet, which the vault never sees. */
  const sendStraight = (to: bigint, value: bigint) =>
    void straight.set(to, (straight.get(to) ?? 0n) + value)
  return {
    ...{ connect, transport, send, as, approve, leaves, seen, network, upgrade },
    ...{ sendStraight, balancesAsked },
  }
}
