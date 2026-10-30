// Building a transaction for the person's own coins: which of the coins the site lists are the person's, which to
// spend, where the change goes. The result is a PSBT that proves nothing it is not asked to; signing checks it again.
import { hex } from '@scure/base'
import { Transaction } from '@scure/btc-signer'
import { decodeAddress, dustLimit, encodeAddress, inputVBytes, outputVBytes, scriptKind, scriptOfKey, xOnlyOf, type BtcNetwork } from './btc-address.js'
import { btcPath, KIND_OF_PURPOSE, parseBtcPath, schemeOfPurpose, type BtcPath } from './btc-paths.js'
import { selectCoins } from './coin-select.js'
import { attachProof, MAX_PSBT_INPUTS, MAX_PSBT_OUTPUTS, pathSegments } from './psbt-inspect.js'

/** What building asks the rest of the wallet for. Both are reads: nothing here signs. */
export interface BuildDeps {
  /** The compressed public key the Account holds at `path`, asked with `scheme`; null when it will not say. */
  readonly publicKey: (scheme: string, path: string) => Promise<Uint8Array | null>
  /** The bytes of a transaction by id, from the Bitcoin network read; null when unknown. */
  readonly getTransaction: (txid: string) => Promise<Uint8Array | null>
  /** The first change index of `account` nothing has been sent to; without it, the one after the highest the coins spent use. */
  readonly nextChangeIndex?: (account: BtcPath) => Promise<number>
  /** How many indexes of each chain are searched for the address of a coin. */
  readonly lookahead?: number
}

export const DEFAULT_LOOKAHEAD = 50
export const MIN_FEE_RATE = 0.1
export const MAX_FEE_RATE = 5000
export const MAX_DATA_BYTES = 80
/** Most previous transactions one build reads, so a build costs a bounded number of network calls. */
export const MAX_PROOF_READS = 25
const MAX_COINS = 1000
const MAX_SATS = 2_100_000_000_000_000
const BASE_VBYTES = 11
const SEQUENCE_REPLACEABLE = 0xfffffffd
const TXID = /^[0-9a-f]{64}$/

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

interface OwnCoin {
  readonly coin: CoinArg
  readonly script: Uint8Array
  readonly parts: BtcPath
  readonly publicKey: Uint8Array
}

/** The data output script: OP_RETURN and one push. */
export function dataScriptOf (data: Uint8Array): Uint8Array {
  return data.length <= 75 ? Uint8Array.from([0x6a, data.length, ...data]) : Uint8Array.from([0x6a, 0x4c, data.length, ...data])
}

/** The key behind each coin's address among the account's first keys, or null when the address of some coin is not one of them. */
async function ownCoins (coins: readonly CoinArg[], from: BtcPath, network: BtcNetwork, deps: BuildDeps): Promise<OwnCoin[] | null> {
  const kind = KIND_OF_PURPOSE[from.purpose]
  const wanted = new Set<string>()
  for (const coin of coins) {
    const decoded = decodeAddress(coin.address)
    if (decoded === null || decoded.network !== network || scriptKind(decoded.script) !== kind) return null
    wanted.add(hex.encode(decoded.script))
  }
  const found = new Map<string, { parts: BtcPath, publicKey: Uint8Array, script: Uint8Array }>()
  const lookahead = deps.lookahead ?? DEFAULT_LOOKAHEAD
  for (const chain of [0, 1] as const) {
    for (let index = 0; index < lookahead && found.size < wanted.size; index += 1) {
      const parts: BtcPath = { ...from, chain, index }
      const publicKey = await deps.publicKey(schemeOfPurpose(from.purpose), btcPath(parts))
      const script = publicKey === null ? null : scriptOfKey(publicKey, kind)
      if (publicKey !== null && script !== null && wanted.has(hex.encode(script)) && !found.has(hex.encode(script))) found.set(hex.encode(script), { parts, publicKey, script })
    }
  }
  if (found.size < wanted.size) return null
  return coins.map((coin) => ({ coin, ...(found.get(hex.encode(decodeAddress(coin.address)?.script ?? new Uint8Array())) as { parts: BtcPath, publicKey: Uint8Array, script: Uint8Array }) }))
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
 * A PSBT that spends some of `input.coins` into `input.recipients`, with change to the account's next internal key.
 * `fromPath` is the path of the address the site chose: its account, and the kind of key it holds, decide which coins
 * can be spent. A coin whose address is not among that account's first keys makes the whole call `bad-arguments`.
 */
export async function buildTransaction (input: BuildInput, fromPath: string, network: BtcNetwork, deps: BuildDeps): Promise<BuildResult> {
  const from = parseBtcPath(fromPath)
  if (from === null || !argumentsAreSane(input)) return refuse('bad-arguments')
  const kind = KIND_OF_PURPOSE[from.purpose]
  const coins = await ownCoins(input.coins, from, network, deps)
  if (coins === null) return refuse('bad-arguments')

  const dataScript = input.data === null ? null : dataScriptOf(input.data)
  const outputScripts = [...input.recipients.map((recipient) => recipient.script), ...(dataScript === null ? [] : [dataScript])]
  const target = input.recipients.reduce((sum, recipient) => sum + recipient.amount, 0n)
  const changeParts: BtcPath = { ...from, chain: 1, index: deps.nextChangeIndex === undefined ? coins.reduce((highest, own) => (own.parts.chain === 1 ? Math.max(highest, own.parts.index) : highest), -1) + 1 : await deps.nextChangeIndex(from) }
  const changeKey = await deps.publicKey(schemeOfPurpose(from.purpose), btcPath(changeParts))
  const changeScript = changeKey === null ? null : scriptOfKey(changeKey, kind)
  if (changeKey === null || changeScript === null) return refuse('unavailable')

  const selection = selectCoins({
    candidates: coins.map((own) => ({ sats: own.coin.sats, inputVBytes: inputVBytes(kind) })),
    targetSats: Number(target),
    feeRate: input.feeRate,
    baseVBytes: BASE_VBYTES + outputScripts.reduce((sum, script) => sum + outputVBytes(script), 0),
    changeVBytes: outputVBytes(changeScript),
    dustSats: dustLimit(changeScript),
    maxInputs: MAX_PSBT_INPUTS
  })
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
      for (const [position, at] of selection.picked.slice(0, MAX_PROOF_READS).entries()) {
        const raw = await deps.getTransaction((coins[at] as OwnCoin).coin.txid)
        if (raw !== null) attachProof(tx, position, raw)
      }
    }
    return { ok: true, psbt: tx.toPSBT(0), feeSats: selection.feeSats, changeSats: selection.changeSats, changeAddress: selection.changeSats > 0 ? encodeAddress(changeScript, network) : null }
  } catch {
    return refuse('failed')
  }
}
