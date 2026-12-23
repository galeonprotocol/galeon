// SPDX-License-Identifier: GPL-3.0-or-later
// The other side of the demo: an organisation that pays people, and the service that approves
// its deposits. Both run inside the page, only against the simulated vault.
import {
  type DepositPlan,
  type Prover,
  type WalletEvent,
  H,
  MODULUS,
  NO_SOURCE,
  WalletError,
  aspPayload,
  commitment,
  depositId,
  depositInputs,
  latestKeys,
  open,
  precommitment,
  proveRequest,
  seal,
  viewingKem,
} from '@galeon/wallet-core'
import type { SimulatedVault } from '../vault/simulated-vault.js'
import { depositContext } from '../vault/vault.js'

const hex = (bytes: Uint8Array): string =>
  [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('')

/** A uniform field element: 48 random bytes reduced, so the bias is negligible. */
const randomField = (): bigint =>
  BigInt('0x' + hex(crypto.getRandomValues(new Uint8Array(48)))) % MODULUS

/** Approves deposits from listed payers. It never learns who the money is for. */
export class ApprovalService {
  private constructor(
    private readonly vault: SimulatedVault,
    private readonly view: CryptoKeyPair,
    /** Key that deposits seal their approval envelope to. */
    readonly pub: string,
    private readonly payers: ReadonlySet<bigint>
  ) {}

  static async start(vault: SimulatedVault, payers: readonly bigint[]): Promise<ApprovalService> {
    const view = await viewingKem.generateKeyPair()
    const pub = hex(new Uint8Array(await viewingKem.serializePublicKey(view.publicKey)))
    return new ApprovalService(vault, view, pub, new Set(payers))
  }

  /** Approves the deposit at `height` if a listed payer made it. Says whether it did. */
  async review(height: number): Promise<boolean> {
    const [e] = await this.vault.read(height, height)
    if (e?.kind !== 'deposit' || !this.payers.has(e.funder)) return false
    const at = { role: 'asp', slot: 0, commitment: e.outputs[0].cm } as const
    const opened = await open(this.vault.config, e.aspEnvelope, { view: this.view }, at)
    await this.vault.approve(H(opened.label))
    return true
  }
}

const pubOf = (log: readonly WalletEvent[], owner: bigint): string | undefined =>
  latestKeys(log).find((k) => k.owner === owner)?.pub

export class Organisation {
  constructor(
    private readonly vault: SimulatedVault,
    private readonly prover: Prover,
    private readonly approvals: ApprovalService,
    /** Account the organisation pays from. */
    readonly account: bigint
  ) {}

  /** Pays `value` straight into the vault for `owner`. Returns the height of the deposit. */
  async pay(owner: bigint, value: bigint): Promise<number> {
    const { config } = this.vault
    const { height } = await this.vault.tip()
    const pub = pubOf(await this.vault.read(1, height), owner)
    if (!pub) throw new WalletError('unregistered')
    const plan = this.plan(owner, value)
    const at = { slot: 0, commitment: plan.commitment } as const
    const asp = { role: 'asp', pub: this.approvals.pub, ...at } as const
    const call = {
      funder: this.account,
      value,
      envelope: await seal(config, plan.note, { role: 'deposit', pub, ...at }),
      aspEnvelope: await seal(config, aspPayload(plan), asp),
    }
    const request = depositInputs(plan, depositContext(config, call))
    const proof = await proveRequest(this.prover, request)
    const receipt = await this.vault.deposit({ ...call, proof })
    return receipt.height
  }

  private plan(owner: bigint, value: bigint): DepositPlan {
    const { config } = this.vault
    const base = { owner, secret: randomField(), token: config.token, value }
    const origin = precommitment(base)
    const depositSecret = randomField()
    const label = H(origin, depositSecret)
    const cm = commitment({ ...base, label })
    const id = depositId(config, cm)
    const note = { ...base, label, origin, id, source: NO_SOURCE, parent: 0n }
    return { note, depositSecret, commitment: cm }
  }
}
