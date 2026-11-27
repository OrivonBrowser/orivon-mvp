// The Crypto for BTC_0_1. It holds no key: it turns a public key into an address, a site's call into a request the
// Account can sign, and the signature back into the answer. The facts a person confirms are never produced here.
import { base64, hex } from '@scure/base'
import { schnorr } from '@noble/curves/secp256k1'
import type { Transaction } from '@scure/btc-signer'
import type { AddressRequest, CryptoOperation, CryptoProvider, CryptoRefusal, CryptoRequires, FinishResult, PlainValue, PrepareResult, SigningSource } from '../crypto.js'
import type { SignRequest } from '../account.js'
import { BTC_PSBT, BTC_BIP322, BTC_SWAP_REFUND } from '../sign-payloads/btc.js'
import { decodeAddress, encodeAddress, networkAccepts, scriptKind, scriptOfKey, type BtcNetwork } from './btc-address.js'
import { BTC_CODE, parseFormat, swapRefundPath, type BtcFormat } from './btc-address-lists.js'
import { verifySimple } from './bip322.js'
import { buildTransaction, MAX_DATA_BYTES, MAX_PROOF_READS, type BuildDeps, type BuildInput, type CoinArg, type RecipientArg } from './btc-build.js'
import { BTC_RESERVED_KEYS, btcPath, coinOf, ECDSA_SCHEME, KIND_OF_PURPOSE, parseBtcPath, readOwnIndexes, sameAccount, schemeOfPurpose } from './btc-paths.js'
import { messagePayload, readMessagePayload } from './message-frame.js'
import { ownScripts } from './own-scripts.js'
import { checkPsbtAnswer } from './psbt-answer.js'
import { attachProof, derivationsOf, MAX_PSBT_BYTES, readPsbt, signsHashType, viewInputs, viewInputsForFee } from './psbt-inspect.js'
import { finishRefund, inspectSwapRefund, refundDigest, withRefundPayee } from './swap-refund.js'

export { BTC_CODE }

/** The keys this Crypto will ask an Account for: the BIP-84 and BIP-86 subtrees, whatever the coin type; the BIP-44 and BIP-49 accounts are held back, asked for by nothing yet. */
export const BTC_REQUIRES: CryptoRequires = { scheme: ECDSA_SCHEME, capabilities: ['sign'], keyList: ['m/84\'/{*}', 'm/86\'/{*}'], reserved: BTC_RESERVED_KEYS }

/** The chain word of a sign request's context. */
export const BTC_CHAIN = 'bitcoin'
const MAX_MESSAGE_BYTES = 65_536
const MAX_OUTPUTS = 99
const MAX_COINS = 1000
const MAX_REFUND_INDEX = 0x7fffffff

export type BuildOutcome = { readonly ok: true, readonly result: PlainValue } | { readonly ok: false, readonly reason: CryptoRefusal }

/** The Crypto plus `build`, the one operation that needs no signature and so has no place in `prepare` and `finish`. */
export interface BtcCrypto extends CryptoProvider {
  build: (args: readonly PlainValue[], from: SigningSource) => Promise<BuildOutcome>
}

const refuse = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const isRecord = (value: unknown): value is { readonly [key: string]: PlainValue } => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

/** The network the site's chosen address is for, when it is a native segwit or taproot address the path agrees with. */
function networkOfSource (from: SigningSource): BtcNetwork | null {
  const decoded = decodeAddress(from.address)
  const parts = parseBtcPath(from.path)
  if (decoded === null || parts === null || decoded.legacy || KIND_OF_PURPOSE[parts.purpose] !== scriptKind(decoded.script) || coinOf(decoded.network) !== parts.coin) return null
  return decoded.network
}

function contextFor (network: BtcNetwork): SignRequest['context'] {
  return { chain: BTC_CHAIN, network }
}

function recipientOf (value: PlainValue, network: BtcNetwork): { recipient?: RecipientArg, data?: Uint8Array } | null {
  if (!isRecord(value)) return null
  const keys = Object.keys(value)
  if (keys.length === 1 && keys[0] === 'data' && typeof value.data === 'string' && /^(?:[0-9a-f]{2})+$/.test(value.data) && value.data.length <= MAX_DATA_BYTES * 2) return { data: hex.decode(value.data) }
  if (keys.length !== 2 || typeof value.address !== 'string' || typeof value.amountSats !== 'number' || !Number.isSafeInteger(value.amountSats) || value.amountSats <= 0) return null
  const found = decodeAddress(value.address)
  if (found === null || !networkAccepts(network, found)) return null
  return { recipient: { script: found.script, amount: BigInt(value.amountSats) } }
}

function coinOfArg (value: PlainValue): CoinArg | null {
  if (!isRecord(value) || Object.keys(value).length !== 4) return null
  const { txid, index, sats, address } = value
  if (typeof txid !== 'string' || typeof index !== 'number' || typeof sats !== 'number' || typeof address !== 'string') return null
  return { txid, index, sats, address }
}

function buildInputOf (args: readonly PlainValue[], network: BtcNetwork): BuildInput | null {
  const [outputs, feeRate, coins, ...extra] = args
  if (extra.length > 0 || !Array.isArray(outputs) || typeof feeRate !== 'number' || !Array.isArray(coins) || outputs.length > MAX_OUTPUTS || coins.length > MAX_COINS) return null
  const recipients: RecipientArg[] = []
  let data: Uint8Array | null = null
  for (const entry of outputs) {
    const read = recipientOf(entry, network)
    if (read === null) return null
    if (read.recipient !== undefined) recipients.push(read.recipient)
    else if (data === null && read.data !== undefined) data = read.data
    else return null
  }
  const parsed = coins.map(coinOfArg)
  if (parsed.some((coin) => coin === null)) return null
  return { recipients, data, feeRate, coins: parsed as CoinArg[] }
}

/** What `finish` of a transaction needs of `prepare`: the PSBT the Account was asked to sign and the scripts the person owns for the request. */
function transactionCarry (carry: PlainValue | undefined): { readonly psbt: Uint8Array, readonly owned: readonly Uint8Array[] } | null {
  if (!isRecord(carry) || !(carry.psbt instanceof Uint8Array) || !Array.isArray(carry.owned)) return null
  const owned = carry.owned as readonly PlainValue[]
  return owned.every((script) => script instanceof Uint8Array) ? { psbt: carry.psbt, owned: owned as readonly Uint8Array[] } : null
}

/**
 * Whether an input the wallet would sign for this request names a hash type it signs none of. Such an input pays to a script of the person's
 * (`owned`) and lists the key origin of the key that pays to it: the two things the signer and the judging of an answer both ask before
 * a signature counts. An input without them is not the wallet's to sign, so the hash type it names is the page's own.
 */
function namesUnsignedHashType (tx: Transaction, owned: readonly Uint8Array[]): boolean {
  const mine = new Set(owned.map((script) => hex.encode(script)))
  return viewInputs(tx).some((view) => {
    const kind = view.kind
    if (view.script === null || (kind !== 'p2wpkh' && kind !== 'p2tr') || signsHashType(kind, view.sighashType)) return false
    const script = hex.encode(view.script)
    if (!mine.has(script)) return false
    const origins = derivationsOf(tx.getInput(view.index))
    return (kind === 'p2wpkh' ? origins.ecdsa : origins.taproot).some((entry) => {
      const paid = scriptOfKey(entry.publicKey, kind)
      return paid !== null && hex.encode(paid) === script
    })
  })
}

function finishTransaction (carry: PlainValue | undefined, answer: Uint8Array): FinishResult {
  const asked = transactionCarry(carry)
  if (asked === null) return refuse('failed')
  const judged = checkPsbtAnswer(asked.psbt, asked.owned, answer)
  return judged.ok ? { ok: true, result: { psbt: judged.psbt, txHex: judged.txHex } } : refuse('failed')
}

/** The proof of control of the address the request named, which is the answer when it verifies for that address and message. */
function finishMessage (carry: PlainValue | undefined, signature: Uint8Array): FinishResult {
  const frame = carry instanceof Uint8Array ? readMessagePayload(carry) : null
  return frame !== null && verifySimple(frame.address, frame.message, signature) ? { ok: true, result: base64.encode(signature) } : refuse('failed')
}

/** Whether `signature` is the Schnorr signature of the refund digest by the leaf's key: the one thing of the answer that is used. */
function refundSignatureHolds (signature: Uint8Array, digest: Uint8Array, refundKey: Uint8Array): boolean {
  try {
    return signature.length === 64 && schnorr.verify(signature, digest, refundKey.subarray(1))
  } catch {
    return false
  }
}

/** The refund finished from the signature of the Account's answer, over the refund this Crypto asked for: nothing else of the answer is kept. */
function finishSwapRefund (carry: PlainValue | undefined, answer: Uint8Array): FinishResult {
  if (!isRecord(carry) || !(carry.payload instanceof Uint8Array) || !(carry.refundKey instanceof Uint8Array)) return refuse('failed')
  const read = inspectSwapRefund(carry.payload, carry.refundKey)
  const answered = readPsbt(answer)
  const signature = answered?.getInput(0).finalScriptWitness?.[0]
  if (!read.ok || signature === undefined || !refundSignatureHolds(signature, refundDigest(read), carry.refundKey)) return refuse('failed')
  const psbt = finishRefund(read, signature)
  let txHex: string | null = null
  try {
    txHex = hex.encode(read.tx.extract())
  } catch { /* the refund is final once its witness is written; a library refusal leaves the PSBT for the caller */ }
  return { ok: true, result: { psbt, txHex } }
}

function formatFor (request: AddressRequest): BtcFormat | null {
  const parts = parseBtcPath(request.path)
  if (parts === null) return null
  const kind = KIND_OF_PURPOSE[parts.purpose]
  if (request.format === undefined) return { kind, network: parts.coin === 0 ? 'mainnet' : 'testnet' }
  const format = parseFormat(request.format)
  return format === null || format.kind !== kind || coinOf(format.network) !== parts.coin ? null : format
}

/** The algorithm of the key at the chosen path: a Crypto states one scheme, so a taproot list is asked for with the path's own. */
function schemeFor (from: SigningSource): string {
  const parts = parseBtcPath(from.path)
  return parts === null ? from.scheme : schemeOfPurpose(parts.purpose)
}

export function createBtcCrypto (deps: BuildDeps): BtcCrypto {
  const fillProofs = async (tx: NonNullable<ReturnType<typeof readPsbt>>): Promise<void> => {
    const reads = new Map<string, Uint8Array | null>()
    for (const view of viewInputsForFee(tx)) {
      if (view.proof !== 'none' || view.contradictory || view.kind === null) continue
      const txid = tx.getInput(view.index).txid
      if (txid === undefined) continue
      const id = hex.encode(txid)
      if (!reads.has(id)) {
        if (reads.size >= MAX_PROOF_READS) continue
        reads.set(id, await deps.getTransaction(id).catch(() => null))
      }
      const raw = reads.get(id)
      if (raw !== undefined && raw !== null) attachProof(tx, view.index, raw)
    }
  }

  /** The indexes of `deps.ownIndexes` that an input of the PSBT names the receive key of, in the request's own account: all the signer is asked to sign beside the request's index. */
  const refundIndexesNamedBy = (tx: NonNullable<ReturnType<typeof readPsbt>>, from: SigningSource): number[] => {
    const allowed = new Set(readOwnIndexes(deps.ownIndexes) ?? [])
    const requested = parseBtcPath(from.path)
    if (allowed.size === 0 || requested === null) return []
    const named = new Set<number>()
    for (let at = 0; at < tx.inputsLength; at += 1) {
      const origins = derivationsOf(tx.getInput(at))
      for (const entry of [...origins.ecdsa, ...origins.taproot]) {
        const parts = parseBtcPath(entry.path)
        if (parts !== null && parts.chain === 0 && sameAccount(parts, requested) && allowed.has(parts.index)) named.add(parts.index)
      }
    }
    return [...named].sort((a, b) => a - b)
  }

  const prepareTransaction = async (args: readonly PlainValue[], from: SigningSource, network: BtcNetwork): Promise<PrepareResult> => {
    const psbt = args[0]
    if (args.length !== 1 || !(psbt instanceof Uint8Array) || psbt.length > MAX_PSBT_BYTES) return refuse('bad-arguments')
    const tx = readPsbt(psbt)
    if (tx === null) return refuse('bad-arguments')
    await fillProofs(tx)
    const named = refundIndexesNamedBy(tx, from)
    const parts = parseBtcPath(from.path)
    if (parts === null) return refuse('bad-arguments')
    const payload = tx.toPSBT(0)
    const owned = await ownScripts(parts, (scheme, path) => deps.publicKey(scheme, path).catch(() => null), named)
    // The signer and the judging of an answer would refuse such an input after the sheet; the person is not shown a sheet that can only fail.
    if (namesUnsignedHashType(tx, owned)) return refuse('sighash')
    return { ok: true, request: { scheme: schemeFor(from), path: from.path, payloadType: BTC_PSBT, payload, context: contextFor(network), ...(named.length === 0 ? {} : { ownIndexes: named }) }, carry: { psbt: payload, owned } }
  }

  /**
   * The refund of a swap's lockup. The key is the one at the swap-refund path of `index`, read from the Account, and the PSBT must be the
   * refund of a lockup that key's leaf names. It pays the address at `payeePath` (a BIP-84 or BIP-86 path of this network), or with none the
   * address this call was made for; the Crypto derives that address's key, checks it pays the output, and writes the path into the output
   * for the signer, which proves it again from the seed.
   */
  const prepareRefund = async (args: readonly PlainValue[], from: SigningSource, network: BtcNetwork): Promise<PrepareResult> => {
    const [psbt, index, payeePath] = args
    const given = decodeAddress(from.address)
    if (args.length < 2 || args.length > 3 || !(psbt instanceof Uint8Array) || psbt.length > MAX_PSBT_BYTES) return refuse('bad-arguments')
    if (typeof index !== 'number' || !Number.isSafeInteger(index) || index < 0 || index > MAX_REFUND_INDEX || given === null) return refuse('bad-arguments')
    if (payeePath !== undefined && typeof payeePath !== 'string') return refuse('bad-arguments')
    const path = swapRefundPath(network, index)
    const key = await deps.publicKey(ECDSA_SCHEME, path)
    if (key === null) return refuse('failed')
    const read = inspectSwapRefund(psbt, key)
    if (!read.ok) return refuse('bad-arguments')
    const named = derivationsOf(read.tx.getOutput(0))
    const parts = parseBtcPath(payeePath ?? from.path)
    if (named.ecdsa.length + named.taproot.length > 0 || parts === null || parts.coin !== coinOf(network)) return refuse('bad-arguments')
    if (payeePath === undefined && hex.encode(read.payScript) !== hex.encode(given.script)) return refuse('bad-arguments')
    const payeeKey = await deps.publicKey(schemeOfPurpose(parts.purpose), btcPath(parts))
    if (payeeKey === null) return refuse('failed')
    const script = scriptOfKey(payeeKey, KIND_OF_PURPOSE[parts.purpose])
    if (script === null || hex.encode(script) !== hex.encode(read.payScript)) return refuse('bad-arguments')
    const payload = withRefundPayee(read, parts, payeeKey)
    return { ok: true, request: { scheme: ECDSA_SCHEME, path, payloadType: BTC_SWAP_REFUND, payload, context: contextFor(network) }, carry: { payload, refundKey: key } }
  }

  const prepareMessage = (args: readonly PlainValue[], from: SigningSource, network: BtcNetwork): PrepareResult => {
    const message = args[0]
    if (args.length !== 1 || typeof message !== 'string') return refuse('bad-arguments')
    const bytes = new TextEncoder().encode(message)
    if (bytes.length > MAX_MESSAGE_BYTES) return refuse('bad-arguments')
    const payload = messagePayload(from.address, bytes)
    return { ok: true, request: { scheme: schemeFor(from), path: from.path, payloadType: BTC_BIP322, payload, context: contextFor(network) }, carry: payload }
  }

  return {
    code: BTC_CODE,
    requires: BTC_REQUIRES,

    async addressFromKey (publicKey, request) {
      const format = formatFor(request)
      if (format === null) return null
      const script = scriptOfKey(publicKey, format.kind)
      return script === null ? null : encodeAddress(script, format.network)
    },

    async prepare (operation: CryptoOperation, from: SigningSource): Promise<PrepareResult> {
      const network = networkOfSource(from)
      if (network === null) return refuse('bad-arguments')
      switch (operation.name) {
        case 'signTransaction': return await prepareTransaction(operation.args, from, network)
        case 'signMessage': return prepareMessage(operation.args, from, network)
        case 'signSwapRefund': return await prepareRefund(operation.args, from, network)
        default: return refuse('unsupported-operation')
      }
    },

    async finish (operation, carry, signature): Promise<FinishResult> {
      if (!(signature instanceof Uint8Array) || signature.length === 0) return refuse('failed')
      switch (operation.name) {
        case 'signTransaction': return finishTransaction(carry, signature)
        case 'signMessage': return finishMessage(carry, signature)
        case 'signSwapRefund': return finishSwapRefund(carry, signature)
        default: return refuse('unsupported-operation')
      }
    },

    async build (args, from) {
      const network = networkOfSource(from)
      const input = network === null ? null : buildInputOf(args, network)
      if (network === null || input === null) return refuse('bad-arguments')
      const built = await buildTransaction(input, from.path, network, deps)
      if (!built.ok) return refuse(built.reason === 'unavailable' || built.reason === 'failed' ? built.reason : 'bad-arguments')
      return { ok: true, result: { psbt: built.psbt, feeSats: built.feeSats, changeSats: built.changeSats, changeAddress: built.changeAddress } }
    }
  }
}
