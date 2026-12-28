// SPDX-License-Identifier: GPL-3.0-or-later
// The other side: an organisation that pays people, and the service that approves its deposits.
import {
  type DepositPlan,
  type Prover,
  H,
  MODULUS,
  NO_SOURCE,
  WalletError,
  aspPayload,
  commitment,
  depositContext,
  depositId,
  depositInputs,
  open,
  precommitment,
  proveRequest,
  seal,
  viewingKem,
} from '@galeon/wallet-core'
import type { PayingVault } from '../../src/vault/vault.js'

const hex = (bytes: Uint8Array): string =>
  [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('')

/** A uniform field element: 48 random bytes reduced, so the bias is negligible. */
const randomField = (): bigint =>
  BigInt('0x' + hex(crypto.getRandomValues(new Uint8Array(48)))) % MODULUS

/** Seconds a deposit has to land. */
const DEPOSIT_TIME = 1800n

/** Publishes the approval of a payment. `leaf` is `H(label)`. */
export type Approve = (leaf: bigint) => Promise<unknown>

/** Approves deposits from listed payers. It never learns who the money is for. */
export class ApprovalService {
  private constructor(
    private readonly vault: PayingVault,
    private readonly approve: Approve,
    private readonly view: CryptoKeyPair,
    /** Key that deposits seal their approval envelope to. */
    readonly pub: string,
    private readonly payers: ReadonlySet<bigint>
  ) {}

  static async start(
    vault: PayingVault,
    approve: Approve,
    payers: readonly bigint[],
    keys?: CryptoKeyPair
  ): Promise<ApprovalService> {
    const view = keys ?? (await viewingKem.generateKeyPair())
    const pub = hex(new Uint8Array(await viewingKem.serializePublicKey(view.publicKey)))
    return new ApprovalService(vault, approve, view, pub, new Set(payers))
  }

  /** Approves the deposit made in `tx` if it came from a listed payer. Says whether it did. */
  async review(tx: string): Promise<boolean> {
    const e = (await this.vault.history()).log.find((x) => x.tx === tx)
    if (!e) throw new WalletError('payment not found')
    if (e.kind !== 'deposit' || !this.payers.has(e.funder)) return false
    const at = { role: 'asp', slot: 0, commitment: e.outputs[0].cm } as const
    const opened = await open(this.vault.identity, e.aspEnvelope, { view: this.view }, at)
    await this.approve(H(opened.label))
    return true
  }
}

export class Organisation {
  constructor(
    private readonly vault: PayingVault,
    private readonly prover: Prover,
    private readonly approvals: ApprovalService,
    /** Account the organisation pays from. */
    readonly account: bigint
  ) {}

  /** Pays `value` straight into the vault for `owner`. Returns the transaction. */
  async pay(owner: bigint, value: bigint): Promise<string> {
    const { identity } = this.vault
    const pub = await this.vault.viewingKey(owner)
    if (!pub) throw new WalletError('unregistered')
    const { time } = await this.vault.history()
    const plan = this.plan(owner, value)
    const at = { slot: 0, commitment: plan.commitment } as const
    const asp = { role: 'asp', pub: this.approvals.pub, ...at } as const
    const call = {
      funder: this.account,
      commitment: plan.commitment,
      value,
      fee: 0n,
      feeRecipient: 0n,
      deadline: time + DEPOSIT_TIME,
      envelope: await seal(identity, plan.note, { role: 'deposit', pub, ...at }),
      aspEnvelope: await seal(identity, aspPayload(plan), asp),
    }
    const request = depositInputs(plan, depositContext(identity, call).context)
    const proof = await proveRequest(this.prover, request)
    const receipt = await this.vault.deposit({ ...call, proof })
    return receipt.tx
  }

  private plan(owner: bigint, value: bigint): DepositPlan {
    const { identity } = this.vault
    const base = { owner, secret: randomField(), token: identity.token, value }
    const origin = precommitment(base)
    const depositSecret = randomField()
    const label = H(origin, depositSecret)
    const cm = commitment({ ...base, label })
    const id = depositId(identity, cm)
    const note = { ...base, label, origin, id, source: NO_SOURCE, parent: 0n }
    return { note, depositSecret, commitment: cm }
  }
}
