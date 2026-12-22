// Fakes for the ports of the Boltz executor: a wallet that signs a lockup and a refund the way the Account does (with the pure functions the
// Account uses), a chain that holds the lockup and what spent it, and a service that says what it is told to. The record is a real swap's.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { checkQuotedLeg } from '../../../../payments/check-quote.js'
import { BITCOIN, createBoltzFacilitator, LIGHTNING } from '../../../../payments/facilitators/boltz.js'
import type { BoltzSwapRecord, FreshRefund } from '../../../../payments/facilitators/boltz.js'
import type { KeptSwap } from '../../swap-store.js'
import { HASH, PREIMAGE, recordOf } from '../../../../payments/facilitators/tests/swap-builder.js'
import { validInvoice } from '../../../../payments/tests/invoice-builder.js'
import { decodeAddress, encodeAddress } from '../../../../wallet/btc/btc-address.js'
import { readSignedBitcoinTransaction } from '../../../../wallet/btc/btc-signed.js'
import { readPsbt, viewOutputs } from '../../../../wallet/btc/psbt-inspect.js'
import { readSpendingTransaction } from '../../../../wallet/btc/swap-spend.js'
import { finishRefund, inspectSwapRefund, refundDigest } from '../../../../wallet/btc/swap-refund.js'
import { buildPsbt, funding } from '../../../../wallet/btc/tests/psbt-fixtures.js'
import { confirmedLeg, LegError } from '../executor.js'
import type { ConfirmedLeg, Payer } from '../executor.js'
import type { BoltzPorts, ChainCoin } from '../boltz-ports.js'
import { createBoltzExecutor } from '../boltz.js'
import type { BoltzExecutorDeps } from '../boltz.js'
import { PortError } from '../ports.js'
import type { Coin, Outspend } from '../ports.js'

export const NOW = 1_800_000_000_000
export const PAYER: Payer = { origin: 'https://shop.eth', sender: 7 }
export const BACKGROUND: Payer = { origin: 'https://shop.eth', background: true }
export const TIMEOUT = 900_144
export const TIP = 900_000
export const FUNDS = 1_000_000n
export const REFUND_PRIVATE = new Uint8Array(32).fill(9)

const walletKey = Uint8Array.from({ length: 32 }, (_, index) => index + 1)
const own = p2wpkh(secp256k1.getPublicKey(walletKey, true))
/** The transaction that holds the coin the wallet funds a lockup from, so that the bytes of a transaction that spends it can be checked against it. */
const FUNDING_TX = funding([{ script: own.script, amount: 1_000_000n }], 1)
export const FUNDING_COIN = `${FUNDING_TX.txid}:0`
const stranger = p2wpkh(secp256k1.getPublicKey(Uint8Array.from({ length: 32 }, (_, index) => index + 60), true))
export const OWN_ADDRESS = encodeAddress(own.script, 'mainnet') ?? ''
export const STRANGER_ADDRESS = encodeAddress(stranger.script, 'mainnet') ?? ''
/** A second address of the person's, which a refund taken to a fresh address pays, and the path the wallet derives it at. */
const freshWallet = p2wpkh(secp256k1.getPublicKey(Uint8Array.from({ length: 32 }, (_, index) => index + 120), true))
export const FRESH_ADDRESS = encodeAddress(freshWallet.script, 'mainnet') ?? ''
export const FRESH_PATH = "m/84'/0'/0'/0/7"

/** The invoice the swap pays: 100,000 satoshis, for the hash of `PREIMAGE`, good for a day. */
export const INVOICE = validInvoice({ hash: HASH, amountSats: 100_000, expirySeconds: 86_400, timestamp: NOW / 1000 })

export type RefundAnswer = 'sign' | 'decline' | 'cancel' | 'elsewhere'

export interface World {
  record: BoltzSwapRecord
  /** The clock the executor reads; a test moves it past a grace or a deadline. */
  now: number
  settled: string[]
  /** The kept swaps: the rig's one. */
  kept: KeptSwap | undefined
  /** Why the file of swaps is left as it is, as the store says when it could be neither read nor set aside; the swaps are not found then. */
  blocked: string | undefined
  tip: number | undefined
  rate: number | null
  /** The service's word for the swap; `down` makes the call fail. */
  word: string | null
  down: boolean
  statusCalls: number
  historyCalls: number
  coins: Coin[]
  utxos: ChainCoin[]
  history: string[]
  /** The transactions of `history` that no block has: the swap address lists them with no height. The others are listed in a block. */
  unmined: string[]
  /** The transactions of `history` that paid the swap address instead of spending from it. */
  deposits: string[]
  raws: Map<string, Uint8Array>
  confirmations: Map<string, number>
  /** Makes the node's answer about a transaction fail. */
  confirmationsDown: boolean
  /** What spends an output, by `<txid>:<index>`: unspent unless a test says otherwise; null stands for a node that does not know the transaction the output is in. */
  outspends: Map<string, Outspend | null>
  /** Makes the node unable to say what spends an output. */
  outspendDown: boolean
  /** How many times the node was asked what spends an output. */
  outspendReads: number
  /** The address the wallet pays from and takes a refund to: the main Account's. */
  address: string
  /** Makes the wallet unable to name the address it pays from. */
  addressDown: boolean
  sent: Uint8Array[]
  sendError: PortError | null
  /** The confirmations a refund has once it is sent; 0 leaves it in the mempool. */
  refundConfirmations: number
  lockupSigns: number
  refundSigns: number
  /** The payers the refund was asked of. */
  refundPayers: Payer[]
  refundPsbts: Uint8Array[]
  /** The path of the payee the refund was asked with, one for each time it was asked; undefined when it was asked for the funding address. */
  refundPayeePaths: Array<string | undefined>
  refundAnswer: RefundAnswer
  /** What the wallet answers when a refund asks for a fresh address; `undefined` leaves the dependency out, so a refund pays the address that funded the lockup. */
  fresh: FreshRefund | undefined
  /** How many times the wallet was asked for a fresh address. */
  freshAsks: number
  /** How many indexes the wallet kept: an address it was asked for that the executor accepted, answered before the executor gave up. */
  taken: number
  /** What the executor said of an address the wallet made and it could not accept, one for each time. */
  rejected: string[]
  /** How the wallet answers: at once (`answer`), never (`hang`), or when `release` is called (`late`, after which it keeps the index only if the executor has not given up). */
  freshMode: 'answer' | 'hang' | 'late'
  release: (() => void) | undefined
  /** The events of a refund that matter in order: an address kept with the swap and the signature asked for. */
  events: string[]
  /** The addresses kept with the swap, one for each time the store was updated. */
  updates: Array<{ readonly id: string, readonly refundAddress: string, readonly refundAddressPath: string }>
  /** Whether the store refuses to keep an address, as a disk that cannot be written does. */
  updateFails: boolean
  /** The lines the executor logged. */
  logs: string[]
  walletKeyAt: (index: number) => Uint8Array
  /** The signed refund, once there is one. */
  signedRefund: Uint8Array | undefined
}

/** The wallet as the executor asks it: the address is made, the executor says whether it can use it, and only then is the index kept, and not if the executor has given up by then. */
async function askFresh (w: World, accept: Parameters<NonNullable<BoltzExecutorDeps['refundAddress']>>[0], signal: AbortSignal): Promise<FreshRefund> {
  w.freshAsks += 1
  if (w.freshMode === 'hang') await new Promise<never>(() => {})
  if (w.freshMode === 'late') await new Promise<void>((resolve) => { w.release = resolve })
  const answer = w.fresh as FreshRefund
  if (!answer.ok) return answer
  const refusal = accept(answer)
  if (refusal !== undefined) {
    w.rejected.push(refusal)
    return { ok: false, reason: refusal }
  }
  if (!signal.aborted) w.taken += 1
  return answer
}

export const FRESH_OK: FreshRefund = { ok: true, address: FRESH_ADDRESS, path: FRESH_PATH }

export function world (over: { network?: 'mainnet' | 'regtest', timeout?: number, account?: string, fresh?: FreshRefund, recorded?: boolean, freshMode?: World['freshMode'] } = {}): World {
  const timeout = over.timeout ?? TIMEOUT
  const made = recordOf({ invoice: INVOICE, network: over.network ?? 'mainnet', ...(over.recorded === true ? { refundAddress: FRESH_ADDRESS, refundAddressPath: FRESH_PATH } : {}) }, over.network ?? 'mainnet', timeout)
  const record = over.account === undefined ? made : { ...made, account: over.account }
  return {
    record, now: NOW, settled: [], kept: record, blocked: undefined, tip: TIP, rate: 12, word: 'transaction.confirmed', down: false, statusCalls: 0, historyCalls: 0,
    coins: [{ txid: FUNDING_TX.txid, index: 0, sats: Number(FUNDS), address: OWN_ADDRESS }], utxos: [], history: [], unmined: [], deposits: [], raws: new Map([[FUNDING_TX.txid, FUNDING_TX.raw]]), confirmations: new Map(), confirmationsDown: false, outspends: new Map(), outspendDown: false, outspendReads: 0, address: OWN_ADDRESS, addressDown: false,
    sent: [], sendError: null, refundConfirmations: 1, lockupSigns: 0, refundSigns: 0, refundPayers: [], refundPsbts: [], refundPayeePaths: [], refundAnswer: 'sign', fresh: over.fresh, freshAsks: 0, taken: 0, rejected: [], freshMode: over.freshMode ?? 'answer', release: undefined, events: [], updates: [], updateFails: false, logs: [], walletKeyAt: () => secp256k1.getPublicKey(REFUND_PRIVATE, true), signedRefund: undefined
  }
}

const idOf = (raw: Uint8Array): string => readSignedBitcoinTransaction(raw)?.txid ?? ''

/** The Account's signature of a refund PSBT, made with the same functions the Account uses. */
function signRefund (psbt: Uint8Array, key: Uint8Array): Uint8Array {
  const read = inspectSwapRefund(psbt, secp256k1.getPublicKey(key, true))
  if (!read.ok) throw new LegError('refused', `the wallet refuses this refund: ${read.reason}`)
  const finished = finishRefund(read, schnorr.sign(refundDigest(read), key, new Uint8Array(32)))
  return Transaction.fromPSBT(finished, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true }).extract()
}

export function ports (w: World): BoltzPorts {
  return {
    btc: {
      address: async () => { if (w.addressDown) throw new PortError('unavailable'); return w.address },
      coins: async () => w.coins,
      feeRate: async () => w.rate,
      build: async (outputs) => {
        const first = (outputs as readonly { readonly address: string, readonly amountSats: number }[])[0]
        const paid = BigInt(first?.amountSats ?? 0)
        const target = first === undefined ? null : decodeAddress(first.address)
        const built = buildPsbt([{ script: own.script, amount: FUNDS, proof: true }], [{ script: target?.script ?? stranger.script, amount: paid }, { script: own.script, amount: FUNDS - paid - 2_000n }])
        return { psbt: built.bytes, changeAddress: OWN_ADDRESS }
      },
      send: async (raw) => {
        if (w.sendError !== null) throw w.sendError
        w.sent.push(raw)
        const id = idOf(raw)
        if (!w.confirmations.has(id)) w.confirmations.set(id, (readSpendingTransaction(raw)?.lockTime ?? 0) > 0 ? w.refundConfirmations : 0)
        return id
      },
      confirmations: async (txid) => {
        if (w.confirmationsDown) throw new PortError('unavailable')
        return w.confirmations.get(txid) ?? null
      },
      raw: async (txid) => {
        if (w.confirmationsDown) throw new PortError('unavailable')
        return w.raws.get(txid) ?? null
      },
      outspend: async (txid, index) => {
        w.outspendReads += 1
        if (w.outspendDown) throw new PortError('unavailable')
        const key = `${txid}:${String(index)}`
        return w.outspends.has(key) ? w.outspends.get(key) ?? null : { spent: false }
      },
      legKey: async () => { throw new Error('no leg key in this rig') },
      freshAddress: async () => ({ ok: false as const, reason: 'no fresh address in this rig' })
    },
    sign: {
      ethereum: async () => { throw new Error('an Ethereum signature is not asked for a swap') },
      bitcoin: async (psbt) => {
        w.lockupSigns += 1
        const read = readPsbt(psbt)
        const tx = new Transaction()
        tx.addInput({ txid: FUNDING_TX.txid, index: 0, witnessUtxo: { script: own.script, amount: FUNDS } })
        for (const view of read === null ? [] : viewOutputs(read)) tx.addOutput({ script: view.script, amount: view.amount })
        tx.sign(walletKey)
        tx.finalize()
        return tx.extract()
      },
      refundKey: async (index) => w.walletKeyAt(index),
      refund: async (psbt, _index, payer, _signal, payeePath) => {
        w.refundSigns += 1
        w.refundPayers.push(payer)
        w.refundPsbts.push(psbt)
        w.refundPayeePaths.push(payeePath)
        w.events.push('signature asked')
        if (w.refundAnswer === 'decline') throw new LegError('declined', 'the person did not confirm the signature')
        if (w.refundAnswer === 'cancel') throw new LegError('cancelled', 'the signature sheet closed without an answer')
        const signed = w.refundAnswer === 'elsewhere' ? signRefund(redirected(psbt), REFUND_PRIVATE) : signRefund(psbt, REFUND_PRIVATE)
        w.signedRefund = signed
        return signed
      },
      leafSpend: async () => { throw new Error('no leaf spend in this rig') }
    },
    chain: {
      tip: async () => { if (w.tip === undefined) throw new PortError('unavailable'); return w.tip },
      unspent: async () => w.utxos,
      history: async () => { w.historyCalls += 1; return w.history.map((txid) => ({ txid, sats: w.deposits.includes(txid) ? 1_000 : -1_000, height: w.unmined.includes(txid) ? null : TIP - 3 })) },
      raw: async (txid) => w.raws.get(txid) ?? null
    },
    service: {
      status: async () => {
        w.statusCalls += 1
        if (w.down) throw new PortError('unavailable')
        return w.word
      }
    }
  }
}

/** The refund PSBT with its one output paid to a stranger instead. */
function redirected (psbt: Uint8Array): Uint8Array {
  const tx = Transaction.fromPSBT(psbt, { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true, allowUnknown: true })
  const output = tx.getOutput(0)
  const next = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true, lockTime: tx.lockTime })
  next.addInput({ ...tx.getInput(0) })
  next.addOutput({ script: stranger.script, amount: output.amount as bigint })
  return next.toPSBT(0)
}

export interface Rig {
  readonly w: World
  readonly deps: BoltzExecutorDeps
  /** A fresh executor over the same world: what the browser has after a restart. */
  readonly executor: () => ReturnType<typeof createBoltzExecutor>
  /** The leg the person confirmed, from the facilitator's own quote and the record. */
  readonly confirm: (over?: { destination?: string, payer?: Payer }) => Promise<ConfirmedLeg>
  readonly signal: AbortSignal
}

export function rig (over: Parameters<typeof world>[0] & { freshMs?: number } = {}): Rig {
  const w = world(over)
  const deps: BoltzExecutorDeps = {
    now: () => w.now,
    monotonic: () => w.now,
    network: over.network ?? 'mainnet',
    swaps: {
      find: (address) => w.kept !== undefined && w.kept.address === address ? w.kept : undefined,
      blocked: () => w.blocked,
      settle: (id) => { w.settled.push(id) },
      update: (id, change) => {
        if (w.updateFails) throw new Error('the disk refuses')
        w.updates.push({ id, ...change })
        w.events.push('address kept')
        w.kept = w.kept === undefined ? w.kept : { ...w.kept, ...change }
      }
    },
    portsFor: () => ports(w),
    log: (message) => { w.logs.push(message) },
    ...(over.freshMs === undefined ? {} : { refundAddressMs: over.freshMs }),
    ...(w.fresh === undefined ? {} : { refundAddress: async (accept, signal) => await askFresh(w, accept, signal) })
  }
  const facilitator = createBoltzFacilitator({
    service: { pairs: async () => { throw new Error('not asked') }, createSubmarine: async () => { throw new Error('not asked') }, swapStatus: async () => null },
    network: over.network ?? 'mainnet',
    now: () => NOW,
    tipHeight: async () => TIP,
    refundKeys: { reserve: async () => { throw new Error('not asked') } },
    swaps: { save: async () => {} }
  })
  return {
    w, deps, signal: new AbortController().signal,
    executor: () => createBoltzExecutor(deps),
    async confirm (options = {}) {
      const request = { from: BITCOIN, to: LIGHTNING, amount: BigInt(w.record.invoiceSats) }
      const input = BigInt(w.record.expectedAmount)
      const checked = checkQuotedLeg({
        from: BITCOIN, to: LIGHTNING, mechanism: 'lightning', input, output: request.amount, fee: { asset: BITCOIN, amount: input - request.amount }, expiresAt: NOW + 120_000,
        duration: { expected: 1800, worst: 1152 * 600 }, custody: 'time-locked', timelockBlocks: 1152, whoCanStop: ['provider'], ifItFails: 'refund after the timeout block'
      }, request, facilitator, NOW, { maxQuoteLifetimeMs: 300_000 })
      if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
      const destination = options.destination ?? INVOICE
      return confirmedLeg({ leg: checked.leg, prepared: { input, output: request.amount, fee: { asset: BITCOIN, amount: input - request.amount }, target: w.record.address }, destination, payer: options.payer ?? PAYER })
    }
  }
}

/** A claim of the lockup through the claim leaf with `preimage`, as Boltz's claim transaction shows on chain. */
export function claimOf (w: World, lockupTxid: string, vout: number, preimage: Uint8Array = PREIMAGE): Uint8Array {
  const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })
  tx.addInput({ txid: lockupTxid, index: vout, witnessUtxo: { script: Uint8Array.from([0x51, 0x20, ...Buffer.from(w.record.outputKey, 'hex')]), amount: BigInt(w.record.expectedAmount) } })
  tx.addOutput({ script: stranger.script, amount: 90_000n })
  tx.updateInput(0, { finalScriptWitness: [new Uint8Array(64).fill(5), preimage, Buffer.from(w.record.claimLeaf, 'hex'), new Uint8Array(65).fill(6)] }, true)
  return tx.extract()
}

export { PREIMAGE }

/** A transaction the person's key signed that spends the coin the lockup is funded from, as a node serves it: another payment of the person's, or one made in another wallet with the same seed. */
export function spenderOf (w: World, options: { readonly key?: Uint8Array } = {}): { readonly txid: string, readonly raw: Uint8Array } {
  const key = options.key ?? walletKey
  const script = p2wpkh(secp256k1.getPublicKey(key, true)).script
  const tx = new Transaction()
  tx.addInput({ txid: FUNDING_TX.txid, index: 0, witnessUtxo: { script, amount: FUNDS } })
  tx.addOutput({ script: stranger.script, amount: FUNDS - 5_000n })
  tx.sign(key)
  tx.finalize()
  const raw = tx.extract()
  w.raws.set(tx.id, raw)
  return { txid: tx.id, raw }
}
