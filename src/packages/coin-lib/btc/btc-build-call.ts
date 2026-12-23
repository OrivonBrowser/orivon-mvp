// The call that builds a payment's transaction, as the browser's own payments make it: plain arguments (the recipients, the fee rate, the coins) read into a build, and the build's result
// as plain data that signs and finishes. It reads the Account's keys and the funding transactions of the coins, and it signs nothing: no Crypto does this, the payments do.
import { hex } from '@scure/base'
import type { CryptoRefusal, PlainValue, SigningSource } from '../../../wallet/crypto.js'
import { decodeAddress, networkAccepts, type BtcNetwork } from './btc-address.js'
import { buildTransaction, MAX_DATA_BYTES, type BuildDeps, type BuildInput, type CoinArg, type RecipientArg } from './btc-build.js'
import { networkOfSource } from './btc-code.js'

const MAX_OUTPUTS = 99
const MAX_COINS = 1000

export type BuildOutcome = { readonly ok: true, readonly result: PlainValue } | { readonly ok: false, readonly reason: CryptoRefusal }

const refuse = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })
const isRecord = (value: unknown): value is { readonly [key: string]: PlainValue } => typeof value === 'object' && value !== null && !Array.isArray(value) && !(value instanceof Uint8Array)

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

/** The transaction a payment asks for, built over the keys and the funding reads of `deps`, or why it cannot be. */
export async function buildCall (args: readonly PlainValue[], from: SigningSource, deps: BuildDeps): Promise<BuildOutcome> {
  const network = networkOfSource(from)
  const input = network === null ? null : buildInputOf(args, network)
  if (network === null || input === null) return refuse('bad-arguments')
  const built = await buildTransaction(input, from.path, network, deps)
  if (!built.ok) return refuse(built.reason === 'unavailable' || built.reason === 'failed' ? built.reason : 'bad-arguments')
  return { ok: true, result: { psbt: built.psbt, feeSats: built.feeSats, changeSats: built.changeSats, changeAddress: built.changeAddress } }
}
