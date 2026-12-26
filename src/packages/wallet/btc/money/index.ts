// The money functions of `CRYPTO_RULES_0_2` for BTC_0_1: what a payment asks of Bitcoin. The Crypto says and checks; the browser asks the person, and nothing here signs. Each call reads through the
// codes it was handed, keeps nothing between calls, and answers an argument it cannot read with a refusal.
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import type { AnsweredKey } from '../../../../wallet/crypto.js'
import { BTC_CODE } from '../../../coin-lib/btc/btc-code.js'
import { btcBuild } from './build.js'
import { btcCost } from './cost.js'
import type { Later } from './cost.js'
import { btcHoldings } from './holdings.js'
import { btcLook } from './look.js'
import { btcMove } from './move.js'
import { createBtcNode } from './node.js'
import { btcRecipient } from './recipient.js'
import { BTC_ASSET } from './assets.js'

const MAX_LIST = 256
/** The keys a call may name, the standard's bound. */
const MAX_KEYS = 128
const SATS = /^[0-9]{1,16}$/
/** The most a later payment may be priced above now, in percent: the standard's bound. */
const MAX_MARGIN = 1_000
const OUTPOINT = /^[0-9a-f]{64}:\d{1,10}$/

const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.length <= MAX_LIST && value.every((each) => typeof each === 'string')

function keysOf (value: unknown): readonly AnsweredKey[] | undefined {
  if (value === null || value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_KEYS) return undefined
  const keys: AnsweredKey[] = []
  for (const each of value as unknown[]) {
    const key = record(each)
    if (key === undefined || typeof key['scheme'] !== 'string' || typeof key['path'] !== 'string' || !(key['publicKey'] instanceof Uint8Array)) return undefined
    keys.push({ scheme: key['scheme'], path: key['path'], publicKey: key['publicKey'] })
  }
  return keys
}

/** The address of every source, or undefined when one has none to read. */
function addressesOf (sources: unknown): readonly string[] | undefined {
  if (!Array.isArray(sources) || sources.length > MAX_LIST) return undefined
  const addresses = sources.map((source) => record(source)?.['address'])
  return strings(addresses) ? addresses : undefined
}

function laterOf (value: unknown): Later | undefined {
  const { arriving, margin } = record(value) ?? { arriving: null }
  if (arriving !== undefined && !(typeof arriving === 'string' && SATS.test(arriving))) return undefined
  if (margin !== undefined && !(typeof margin === 'number' && Number.isSafeInteger(margin) && margin >= 0 && margin <= MAX_MARGIN)) return undefined
  return { ...(arriving === undefined ? {} : { arriving: BigInt(arriving) }), ...(margin === undefined ? {} : { margin }) }
}

const BAD = { ok: false, words: 'this is not a Bitcoin payment' } as const

export function createBtcMoney (): IntegrationImplementation {
  return {
    recipient: (_context: IntegrationCallContext, coin: unknown, asset: unknown, text: unknown) => coin !== BTC_CODE || asset !== BTC_ASSET || typeof text !== 'string' ? BAD : btcRecipient(text),

    holdings: async (context: IntegrationCallContext, coin: unknown, sources: unknown, assets: unknown) => {
      if (coin !== BTC_CODE || !Array.isArray(sources) || sources.length > MAX_LIST || !strings(assets)) return []
      const addresses = addressesOf(sources)
      // A source with no address to read is one that cannot be read.
      if (addresses === undefined) throw new Error('a source of a Bitcoin holding has no address')
      return await btcHoldings(createBtcNode(context.use), addresses, assets)
    },

    cost: async (context: IntegrationCallContext, coin: unknown, moves: unknown, sources: unknown = null, later: unknown = null) => {
      const from = sources === null ? null : addressesOf(sources)
      const after = later === null ? null : laterOf(later)
      return coin !== BTC_CODE || !Array.isArray(moves) || moves.length > 64 || from === undefined || after === undefined ? BAD : await btcCost(createBtcNode(context.use), moves, from, after)
    },

    // A Bitcoin transaction takes no numbered place in line: the coins it spends are its place.
    place: () => null,

    build: async (context: IntegrationCallContext, coin: unknown, move: unknown, from: unknown, _place: unknown, spent: unknown, keys: unknown) => {
      const sent = btcMove(move)
      const source = record(from)
      const given = keysOf(keys)
      if (coin !== BTC_CODE || sent === null || given === undefined || source === undefined || typeof source['path'] !== 'string' || typeof source['scheme'] !== 'string' || typeof source['address'] !== 'string') return BAD
      // Every entry must be a coin that can be read: one passed over would let two payments of the same money be mined.
      if (!strings(spent) || !spent.every((outpoint) => OUTPOINT.test(outpoint))) return BAD
      const signing = { accountId: 'host', path: source['path'], scheme: source['scheme'], address: source['address'] }
      const built = await btcBuild(createBtcNode(context.use), sent, signing, spent, given, keys !== null)
      return built.ok && 'kind' in built ? { ...built, keys: [...built.keys] } : built
    },


    look: async (context: IntegrationCallContext, coin: unknown, id: unknown, raw: unknown, move: unknown = null, shownOnly: unknown = null) => {
      if (coin !== BTC_CODE || typeof id !== 'string' || typeof raw !== 'string') throw new Error('not a Bitcoin payment')
      return await btcLook(createBtcNode(context.use), id, raw, move, shownOnly === true)
    }
  }
}
