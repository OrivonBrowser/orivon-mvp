// Building a transaction for the person's own coins: which of the coins the site lists are the person's, which to
// spend, where the change goes. The result is a PSBT that proves nothing it is not asked to; signing checks it again.
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { decodeAddress, dustLimit, encodeAddress, inputVBytes, outputVBytes, scriptKind, scriptOfKey, xOnlyOf, type BtcNetwork } from './btc-address.js'
import { btcPath, KIND_OF_PURPOSE, parseBtcPath, readOwnIndexes, schemeOfPurpose, type BtcPath } from './btc-paths.js'
import { mostSelectable, selectCoins, type Selection } from './coin-select.js'
import { attachProof, MAX_PSBT_INPUTS, MAX_PSBT_OUTPUTS, pathSegments } from './psbt-inspect.js'

/**
 * What building asks the rest of the wallet for. All are reads: nothing here signs. A set of deps serves one caller:
 * `getTransaction` is bound to the principal it reads for, so a site's reads are counted against that site alone.
 */
export interface BuildDeps {
  /** The compressed public key the Account holds at `path`, asked with `scheme`; null when it will not say. */
  readonly publicKey: (scheme: string, path: string) => Promise<Uint8Array | null>
  /** The bytes of a transaction by id, from the Bitcoin network read; null when unknown. */
  readonly getTransaction: (txid: string) => Promise<Uint8Array | null>
  /**
   * Receive indexes of the account, beside the site's own, whose coins the person's payment may spend. Given to the payments caller alone, from
   * the addresses the wallet took for the person's own receiving; a caller given none builds from the two addresses of its own index.
   */
  readonly ownIndexes?: readonly number[]
}

export const MIN_FEE_RATE = 0.1
export const MAX_FEE_RATE = 5000
export const MAX_DATA_BYTES = 80
/** Most previous transactions one build reads, so a build costs a bounded number of network calls. */
export const MAX_PROOF_READS = 25
/** The most coins one build takes. */
export const MAX_COINS = 1000
const MAX_SATS = 2_100_000_000_000_000
const BASE_VBYTES = 11
const SEQUENCE_REPLACEABLE = 0xfffffffd
const TXID = /^[0-9a-f]{64}$/

/**
 * The coins one payment can be built from, of the `coins` held: the largest ones whose funding transactions a build proves (`MAX_PROOF_READS` of
 * them, a transaction counted once for all the coins it funds) and that one transaction has room for (`MAX_PSBT_INPUTS`). A payment built from
 * these always has the proof of each input, and a sum of these is what a build can pay, so a planner that counts them counts no coin that one build
 * cannot prove or fit (`selectSpend` then says whether they also pay the fee). The largest first; coins of the same size by their outpoint, so the same coins are chosen whatever order they come in.
 */
export function buildableCoins<T extends Pick<CoinArg, 'txid' | 'index' | 'sats'>> (coins: readonly T[]): T[] {
  const ordered = [...coins].sort((a, b) => b.sats - a.sats || (`${a.txid}:${String(a.index)}` < `${b.txid}:${String(b.index)}` ? -1 : 1))
  const proven = new Set<string>()
  const kept: T[] = []
  for (const coin of ordered) {
    if (kept.length >= MAX_PSBT_INPUTS) break
    if (!proven.has(coin.txid)) {
      if (proven.size >= MAX_PROOF_READS) continue
      proven.add(coin.txid)
    }
    kept.push(coin)
  }
  return kept
}

/** What a build asks of coin selection. The planner's reserve for a payment's network fee is this same call, so a route is offered exactly when a build of it would be funded. */
export interface SpendParams {
  /** Satoshis of each coin offered; all sit at addresses of `kind`. */
  readonly sats: readonly number[]
  readonly kind: 'p2wpkh' | 'p2tr'
  /** What the recipients receive, in total. */
  readonly targetSats: number
  readonly feeRate: number
  /** The scripts of every output but the change. */
  readonly outputScripts: readonly Uint8Array[]
  /** The script the change would go to. */
  readonly changeScript: Uint8Array
}

/** The virtual size of a payment of `inputs` inputs of `kind` to `outputScripts`, with its change to `changeScript`. */
export function paymentVBytes (params: { readonly inputs: number, readonly kind: SpendParams['kind'], readonly outputScripts: readonly Uint8Array[], readonly changeScript: Uint8Array }): number {
  return BASE_VBYTES + params.outputScripts.reduce((sum, script) => sum + outputVBytes(script), 0) + params.inputs * inputVBytes(params.kind) + outputVBytes(params.changeScript)
}

/** What a selection is asked over, whatever the recipients receive. */
const poolOf = (params: Pick<SpendParams, 'sats' | 'kind' | 'feeRate' | 'outputScripts'>): Parameters<typeof mostSelectable>[0] => ({
  candidates: params.sats.map((sats) => ({ sats, inputVBytes: inputVBytes(params.kind) })),
  feeRate: params.feeRate,
  baseVBytes: BASE_VBYTES + params.outputScripts.reduce((sum, script) => sum + outputVBytes(script), 0),
  maxInputs: MAX_PSBT_INPUTS
})

/**
 * The most satoshis a payment of `params.sats` can send to the first of `outputScripts`, the network fee paid: the target above which `selectSpend` answers that they cannot pay. 0 when that is
 * less than the payee's own dust limit, since no payment of so little is built.
 */
export function mostSpend (params: Omit<SpendParams, 'targetSats' | 'changeScript'>): number {
  const most = mostSelectable(poolOf(params))
  const [payee] = params.outputScripts
  return payee === undefined || most < dustLimit(payee) ? 0 : most
}

/** The selection a build makes of `params.sats`: which coins, the fee and the change, or why none can pay. */
export function selectSpend (params: SpendParams): Selection {
  return selectCoins({
    ...poolOf(params),
    targetSats: params.targetSats,
    changeVBytes: outputVBytes(params.changeScript),
    dustSats: dustLimit(params.changeScript)
  })
}

export interface RecipientArg { readonly script: Uint8Array, readonly amount: bigint }
export interface CoinArg { readonly txid: string, readonly index: number, readonly sats: number, readonly address: string }

export interface BuildInput {
  readonly recipients: readonly RecipientArg[]
  /** The bytes of one data output, or null. */
  readonly data: Uint8Array | null
  readonly feeRate: number
  readonly coins: readonly CoinArg[]
}

export type BuildRefusal = 'bad-arguments' | 'insufficient' | 'unavailable' | 'failed'
export type BuildResult =
  | { readonly ok: true, readonly psbt: Uint8Array, readonly feeSats: number, readonly changeSats: number, readonly changeAddress: string | null }
  | { readonly ok: false, readonly reason: BuildRefusal }

const refuse = (reason: BuildRefusal): BuildResult => ({ ok: false, reason })

interface Key {
  readonly script: Uint8Array
  readonly parts: BtcPath
  readonly publicKey: Uint8Array
}

interface OwnCoin extends Key {
  readonly coin: CoinArg
}

/** The data output script: OP_RETURN and one push. */
export function dataScriptOf (data: Uint8Array): Uint8Array {
  return data.length <= 75 ? Uint8Array.from([0x6a, data.length, ...data]) : Uint8Array.from([0x6a, 0x4c, data.length, ...data])
}

/**
 * The key behind each coin, when the coin pays to one of the two addresses the site chose (its receive address and the
 * change address at the same index) or, for a caller given `deps.ownIndexes`, to the receive address at one of those. A coin
 * anywhere else in the account is refused, so a build never tells a site whether an address it names belongs to the person.
 */
async function ownCoins (coins: readonly CoinArg[], from: BtcPath, network: BtcNetwork, change: Key, deps: BuildDeps): Promise<OwnCoin[] | null> {
  const kind = KIND_OF_PURPOSE[from.purpose]
  const receiveParts: BtcPath = { ...from, chain: 0 }
  const receiveKey = await deps.publicKey(schemeOfPurpose(from.purpose), btcPath(receiveParts))
  const receiveScript = receiveKey === null ? null : scriptOfKey(receiveKey, kind)
  const keys = new Map<string, Key>([[hex.encode(change.script), change]])
  if (receiveKey !== null && receiveScript !== null) keys.set(hex.encode(receiveScript), { parts: receiveParts, publicKey: receiveKey, script: receiveScript })
  const own: OwnCoin[] = []
  let widened = false
  for (const coin of coins) {
    const decoded = decodeAddress(coin.address)
    if (decoded === null || decoded.network !== network || scriptKind(decoded.script) !== kind) return null
    let key = keys.get(hex.encode(decoded.script))
    if (key === undefined && !widened) {
      // The keys of the extra indexes are asked for once, and only when a coin is not at the site's own two addresses.
      widened = true
      for (const index of readOwnIndexes(deps.ownIndexes) ?? []) {
        const parts: BtcPath = { ...from, chain: 0, index }
        const publicKey = await deps.publicKey(schemeOfPurpose(from.purpose), btcPath(parts))
        const script = publicKey === null ? null : scriptOfKey(publicKey, kind)
        if (publicKey !== null && script !== null && !keys.has(hex.encode(script))) keys.set(hex.encode(script), { parts, publicKey, script })
      }
      key = keys.get(hex.encode(decoded.script))
    }
    if (key === undefined) return null
    own.push({ coin, ...key })
  }
  return own
}

/** The derivation fields of an input or an output for a key of this path. A builder does not know the master fingerprint, so it writes zero. */
function derivationOf (parts: BtcPath, publicKey: Uint8Array): Record<string, unknown> {
  const path = pathSegments(btcPath(parts)) ?? []
  if (parts.purpose === 84) return { bip32Derivation: [[publicKey, { fingerprint: 0, path }]] }
  const internal = xOnlyOf(publicKey) ?? new Uint8Array()
  return { tapInternalKey: internal, tapBip32Derivation: [[internal, { hashes: [], der: { fingerprint: 0, path } }]] }
}

function argumentsAreSane (input: BuildInput): boolean {
  const outputs = input.recipients.length + (input.data === null ? 0 : 1)
  if (outputs === 0 || outputs > MAX_PSBT_OUTPUTS - 1 || input.coins.length === 0 || input.coins.length > MAX_COINS) return false
  if (!(input.feeRate >= MIN_FEE_RATE && input.feeRate <= MAX_FEE_RATE)) return false
  if (input.data !== null && (input.data.length === 0 || input.data.length > MAX_DATA_BYTES)) return false
  if (input.recipients.some((recipient) => recipient.amount < BigInt(dustLimit(recipient.script)) || recipient.amount > BigInt(MAX_SATS))) return false
  if (input.coins.some((coin) => !TXID.test(coin.txid) || !Number.isSafeInteger(coin.index) || coin.index < 0 || coin.index > 0xffffffff || !Number.isSafeInteger(coin.sats) || coin.sats <= 0 || coin.sats > MAX_SATS)) return false
  return new Set(input.coins.map((coin) => `${coin.txid}:${String(coin.index)}`)).size === input.coins.length
}

/**
 * A PSBT that spends some of `input.coins` into `input.recipients`, with change to the internal address at the index of the site's own.
 * `fromPath` is the path of the address the site chose: its kind of key and index decide which coins can be spent. A
 * coin that pays to anything but that receive address or that change address makes the whole call `bad-arguments`.
 */
export async function buildTransaction (input: BuildInput, fromPath: string, network: BtcNetwork, deps: BuildDeps): Promise<BuildResult> {
  const from = parseBtcPath(fromPath)
  if (from === null || !argumentsAreSane(input)) return refuse('bad-arguments')
  const kind = KIND_OF_PURPOSE[from.purpose]
  const dataScript = input.data === null ? null : dataScriptOf(input.data)
  const outputScripts = [...input.recipients.map((recipient) => recipient.script), ...(dataScript === null ? [] : [dataScript])]
  const target = input.recipients.reduce((sum, recipient) => sum + recipient.amount, 0n)
  let coins: OwnCoin[] | null
  let changeParts: BtcPath
  let changeKey: Uint8Array
  let changeScript: Uint8Array
  try {
    changeParts = { ...from, chain: 1 }
    const key = await deps.publicKey(schemeOfPurpose(from.purpose), btcPath(changeParts))
    const script = key === null ? null : scriptOfKey(key, kind)
    if (key === null || script === null) return refuse('unavailable')
    changeKey = key
    changeScript = script
    coins = await ownCoins(input.coins, from, network, { parts: changeParts, publicKey: key, script }, deps)
  } catch {
    return refuse('unavailable')
  }
  if (coins === null) return refuse('bad-arguments')

  const selection = selectSpend({ sats: coins.map((own) => own.coin.sats), kind, targetSats: Number(target), feeRate: input.feeRate, outputScripts, changeScript })
  if (!selection.ok) return refuse(selection.reason === 'insufficient' ? 'insufficient' : 'bad-arguments')

  try {
    const tx = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })
    for (const at of selection.picked) {
      const own = coins[at] as OwnCoin
      tx.addInput({
        txid: own.coin.txid, index: own.coin.index, sequence: SEQUENCE_REPLACEABLE,
        witnessUtxo: { script: own.script, amount: BigInt(own.coin.sats) },
        ...derivationOf(own.parts, own.publicKey)
      })
    }
    for (const recipient of input.recipients) tx.addOutput({ script: recipient.script, amount: recipient.amount })
    if (dataScript !== null) tx.addOutput({ script: dataScript, amount: 0n })
    if (selection.changeSats > 0) tx.addOutput({ script: changeScript, amount: BigInt(selection.changeSats), ...derivationOf(changeParts, changeKey) })
    // A segwit v0 signature commits only to the amount of its own input, so each input carries the transaction that proves it.
    if (kind === 'p2wpkh') {
      const reads = new Map<string, Uint8Array | null>()
      for (const [position, at] of selection.picked.entries()) {
        const { txid } = (coins[at] as OwnCoin).coin
        if (!reads.has(txid) && reads.size < MAX_PROOF_READS) reads.set(txid, await deps.getTransaction(txid).catch(() => null))
        const raw = reads.get(txid)
        if (raw !== undefined && raw !== null) attachProof(tx, position, raw)
      }
    }
    return { ok: true, psbt: tx.toPSBT(0), feeSats: selection.feeSats, changeSats: selection.changeSats, changeAddress: selection.changeSats > 0 ? encodeAddress(changeScript, network) : null }
  } catch {
    return refuse('failed')
  }
}
