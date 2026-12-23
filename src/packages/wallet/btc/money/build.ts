// The transaction of one payment, over the coins of the paying address, its change address and the other receive addresses whose keys the browser hands. It is built, then read back as the browser's
// sheet will read it: the fee is what the inputs leave over, proven by the transactions they spend, between the rate asked and the most Orivon pays. Every coin of a send that may still be mined
// (`spent`) is spent by it, or it is not made: two payments of the same money could otherwise both be mined.
import type { AnsweredKey, CryptoOperation, MoneyRefusal, PlainValue, SigningSource } from '../../../../wallet/crypto.js'
import { decodeAddress, encodeAddress, networkAccepts, scriptOfKey } from '../../../../wallet/btc/btc-address.js'
import type { BtcNetwork } from '../../../../wallet/btc/btc-address.js'
import { buildTransaction, dataScriptOf, MAX_DATA_BYTES, selectSpend } from '../../../../wallet/btc/btc-build.js'
import { networkOfSource } from '../../../../wallet/btc/btc-code.js'
import { btcPath, KIND_OF_PURPOSE, parseBtcPath, sameAccount, schemeOfPurpose } from '../../../../wallet/btc/btc-paths.js'
import type { KeyAsk } from '../../../../wallet/btc/own-scripts.js'
import { estimateVSize, readPsbt, viewInputsForFee, viewOutputs } from '../../../../wallet/btc/psbt-inspect.js'
import { encodePlain } from '../../../../wallet/plain-wire.js'
import { keyOf } from '../own.js'
import { outpointOf, spendable, utxosOf } from './coins.js'
import type { OwnCoin } from './coins.js'
import { boundsReason, boundsWords, btcRateInBounds, DEPOSIT_RATE_TOO_HIGH_WORDS, MAX_BTC_FEE_RATE } from './fees.js'
import type { BtcMove } from './move.js'
import type { BtcNode } from './node.js'
import { buildHolding } from './spend.js'
import type { CoinKey } from './spend.js'

export type BuildReply =
  | { readonly ok: false, readonly words: string, readonly reason: MoneyRefusal }
  | { readonly ok: true, readonly kind: 'keys', readonly keys: readonly KeyAsk[] }
  | { readonly ok: true, readonly operation: string, readonly fee: string }

const MAX_TEXT = 262_144
/** The share of the rate a deposit must pay, in percent: the size of a transaction is estimated before it is signed, so a hair under the rate is not a refusal. */
const RATE_FLOOR_PERCENT = 95n

export const NOT_COVERED_WORDS = 'the paying address does not hold enough for this payment and its network fee'
export const UNLISTED_WORDS = 'An earlier payment was sent and its coins are no longer listed, so this one could be mined beside it. It was not made.'
export const HELD_SHORT_WORDS = 'The coins of an earlier payment that may still arrive cannot also pay this one, so it was not made.'

const no = (words: string, reason: MoneyRefusal = 'other'): BuildReply => ({ ok: false, words, reason })

export async function btcBuild (node: BtcNode, move: BtcMove, from: SigningSource, spent: readonly string[], keys: readonly AnsweredKey[]): Promise<BuildReply> {
  const parts = parseBtcPath(from.path)
  const network = networkOfSource(from)
  if (parts === null || network === null) return no('the paying address cannot be read')
  const payee = decodeAddress(move.to)
  if (payee === null || !networkAccepts(network, payee)) return no(move.kind === 'deposit' ? 'the deposit address is not a Bitcoin address' : 'the payee is not a Bitcoin address')
  if (move.amount <= 0n || move.amount > BigInt(Number.MAX_SAFE_INTEGER)) return no('the amount cannot be paid')
  const data = move.memo === undefined ? null : new TextEncoder().encode(move.memo)
  if (data !== null && data.length > MAX_DATA_BYTES) return no('the memo does not fit in a Bitcoin data output')

  const scheme = schemeOfPurpose(parts.purpose)
  const kind = KIND_OF_PURPOSE[parts.purpose]
  const pair: KeyAsk[] = ([0, 1] as const).map((chain) => ({ scheme, path: btcPath({ ...parts, chain }) }))
  if (pair.some((ask) => keyOf(keys, ask) === undefined)) return { ok: true, kind: 'keys', keys: pair }

  // The paying address and its change address, then the receive address of each other key of this account the browser handed: the ones it took for the person's own receiving.
  const byAddress = new Map<string, CoinKey>()
  const others: number[] = []
  const add = (path: string, asked: string): string | null => {
    const found = parseBtcPath(path)
    const publicKey = keyOf(keys, { scheme: asked, path })
    const script = publicKey === undefined ? null : scriptOfKey(publicKey, kind)
    const address = script === null ? null : encodeAddress(script, network)
    if (found === null || publicKey === undefined || script === null || address === null) return null
    byAddress.set(address, { script, parts: found, publicKey })
    return address
  }
  const receive = add(pair[0]?.path ?? '', scheme)
  const change = add(pair[1]?.path ?? '', scheme)
  if (receive === null || change === null || decodeAddress(from.address) === null || receive !== from.address) return no('the keys are not those of the paying address')
  for (const key of keys) {
    const found = parseBtcPath(key.path)
    if (key.scheme !== scheme || found === null || !sameAccount(found, parts) || found.chain !== 0 || found.index === parts.index) continue
    if (add(key.path, key.scheme) !== null) others.push(found.index)
  }

  const wallet = await node.feeRate()
  if (!btcRateInBounds(wallet)) return no(boundsWords(wallet), boundsReason(wallet))
  const rate = Math.max(wallet, move.feeRate ?? 0)
  if (!btcRateInBounds(rate)) return no(DEPOSIT_RATE_TOO_HIGH_WORDS, 'fee-too-high')
  const coins = spendable(await utxosOf(node, [...byAddress.keys()]))
  const listed = new Set(coins.map(outpointOf))
  if (spent.some((outpoint) => !listed.has(outpoint))) return no(UNLISTED_WORDS, 'held')

  const extra = data === null ? [] : [dataScriptOf(data)]
  const changeKey = byAddress.get(change) as CoinKey
  const covers = selectSpend({ sats: coins.map((coin) => coin.sats), kind, targetSats: Number(move.amount), feeRate: rate, outputScripts: [payee.script, ...extra], changeScript: changeKey.script })
  if (!covers.ok) return no(NOT_COVERED_WORDS, 'fee-short')

  const getTransaction = async (txid: string): Promise<Uint8Array | null> => (await node.transaction(txid))?.raw ?? null
  const psbt = spent.length === 0
    ? await plain(coins)
    : await buildHolding({ held: coins.filter((coin) => spent.includes(outpointOf(coin))), others: coins.filter((coin) => !spent.includes(outpointOf(coin))), outputs: [{ script: payee.script, amount: move.amount }, ...extra.map((script) => ({ script, amount: 0n }))], feeRate: rate, change: changeKey, keyOf: (address) => byAddress.get(address) }, getTransaction)
  if (psbt === null) return spent.length === 0 ? no('the wallet could not build this payment') : no(HELD_SHORT_WORDS, 'held')
  return checked(psbt)

  async function plain (pool: readonly OwnCoin[]): Promise<Uint8Array | null> {
    const built = await buildTransaction({ recipients: [{ script: (payee as { script: Uint8Array }).script, amount: move.amount }], data, feeRate: rate, coins: pool }, from.path, network as BtcNetwork, {
      publicKey: async (asked, path) => keyOf(keys, { scheme: asked, path }) ?? null,
      getTransaction,
      ...(others.length === 0 ? {} : { ownIndexes: others })
    })
    return built.ok ? built.psbt : null
  }

  function checked (made: Uint8Array): BuildReply {
    const tx = readPsbt(made)
    if (tx === null) return no('the wallet built a payment that cannot be read')
    const views = viewInputsForFee(tx)
    if (views.length === 0 || views.some((view) => view.amount === null || view.proof === 'none' || view.contradictory)) return no('the fee of the payment cannot be known')
    const fee = views.reduce((sum, view) => sum + (view.amount ?? 0n), 0n) - viewOutputs(tx).reduce((sum, output) => sum + output.amount, 0n)
    const size = BigInt(estimateVSize(tx, views))
    if (fee < 0n || fee > BigInt(MAX_BTC_FEE_RATE) * size) return no('the fee of the payment is above what Orivon pays')
    if (move.feeRate !== undefined && fee * 100n < BigInt(Math.ceil(move.feeRate)) * size * RATE_FLOOR_PERCENT) return no('the fee of the payment is below the rate asked for this deposit')
    const operation: CryptoOperation = { name: 'signTransaction', args: [made] }
    const text = encodePlain(operation as unknown as PlainValue, MAX_TEXT)
    return text === null ? no('the payment is too large to sign here') : { ok: true, operation: text, fee: fee.toString() }
  }
}
