// `eth_subscribe` of `newHeads` and `logs`, over the door's own wait: a page holds no socket, so what it subscribed to is looked for when the chain's head moves, with the page's own
// reads under its own grant, and told as `message` events. What a subscription asks and how far it was told are part of what the page is told (`sub:<id>`), which the browser keeps for one
// document and forgets with it. The host keeps only which ids each site holds, to bound them and to know whether an id to end is the site's.
import type { PlainValue } from '../../../../wallet/crypto.js'
import { invalidParams, unsupportedMethod } from './eip1193.js'

/** The subscriptions one site and one page hold at once. With `MAX_BLOCKS`, one look stays within a request's steps. */
export const MAX_SUBSCRIPTIONS = 8
/** The blocks one look tells: a page that fell further behind hears the newest of them. */
export const MAX_BLOCKS = 4
/** The blocks one look for logs asks about, the most a log query may span: a page that fell further behind misses the oldest, and hears the rest. */
export const MAX_LOG_BLOCKS = 1024
/** How long after a page was last looked for the head is worth reading: a document that is gone waits for nothing and never ends its own subscriptions. */
export const LIVE_MS = 120_000
const KEY = 'sub:'

/** One read of the page's own, answered as a node answers it. */
export type Read = (method: string, params: readonly unknown[]) => Promise<unknown>

interface Held { readonly kind: 'newHeads' | 'logs', readonly filter?: { readonly address?: PlainValue, readonly topics?: PlainValue }, readonly last: number }

type Fields = Readonly<Record<string, PlainValue>>
export type Heard = { readonly name: string, readonly value: PlainValue }

const fields = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const hex = (value: number): string => `0x${value.toString(16)}`
const numberOf = (value: unknown): number => Number.parseInt(String(value), 16)

export interface Subscribed { readonly value: string | boolean, readonly told: Fields }

export interface Subscriptions {
  /** Starts one from the head there is now. `params` are those of `eth_subscribe`; a kind that is not carried is 4200. */
  readonly start: (origin: string, params: unknown, read: Read) => Promise<Subscribed>
  readonly end: (origin: string, params: unknown) => Subscribed
  /** Whether a page that waits holds one, so the head is worth reading. */
  readonly any: () => boolean
  /** What the subscriptions in `told` are owed up to the head, and how far each was told. A read that fails is tried again at the next look. */
  readonly look: (told: Readonly<Record<string, unknown>>, read: Read) => Promise<{ readonly events: readonly Heard[], readonly told: Fields }>
}

function heldOf (value: unknown): Held | undefined {
  const held = fields(value)
  return held !== undefined && (held['kind'] === 'newHeads' || held['kind'] === 'logs') && typeof held['last'] === 'number' ? held as unknown as Held : undefined
}

export function createSubscriptions (random: () => string = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join(''), now: () => number = Date.now): Subscriptions {
  const sites = new Map<string, Set<string>>()
  let seenAt = Number.NEGATIVE_INFINITY

  return {
    async start (origin, params, read) {
      const [kind, filter] = Array.isArray(params) ? params as unknown[] : []
      if (kind === 'syncing' || kind === 'newPendingTransactions') throw unsupportedMethod()
      if (kind !== 'newHeads' && kind !== 'logs') throw invalidParams("eth_subscribe takes 'newHeads' or 'logs'.")
      if (filter !== undefined && kind === 'logs' && fields(filter) === undefined) throw invalidParams('The filter must be an object.')
      const { address, topics } = fields(filter) ?? {}
      const last = numberOf(await read('eth_blockNumber', []))
      const id = `0x${random()}`
      seenAt = now()
      const mine = sites.get(origin) ?? new Set<string>()
      sites.set(origin, mine.add(id))
      // The oldest of a site is let go: a document that is gone never ends its own.
      for (const old of mine) {
        if (mine.size <= MAX_SUBSCRIPTIONS) break
        mine.delete(old)
      }
      const held: Held = { kind, last, ...(kind === 'logs' ? { filter: { ...(address === undefined ? {} : { address: address as PlainValue }), ...(topics === undefined ? {} : { topics: topics as PlainValue }) } } : {}) }
      return { value: id, told: { [`${KEY}${id}`]: held as unknown as PlainValue } }
    },

    end (origin, params) {
      const [id] = Array.isArray(params) ? params as unknown[] : []
      if (typeof id !== 'string') throw invalidParams('eth_unsubscribe takes the id of a subscription.')
      const mine = sites.get(origin)
      const was = mine?.delete(id) === true
      if (mine?.size === 0) sites.delete(origin)
      return { value: was, told: was ? { [`${KEY}${id}`]: null } : {} }
    },

    any: () => sites.size > 0 && now() - seenAt < LIVE_MS,

    async look (told, read) {
      const events: Heard[] = []
      const next: Record<string, PlainValue> = {}
      const active = Object.entries(told).flatMap(([key, value]) => {
        const held = key.startsWith(KEY) ? heldOf(value) : undefined
        return held === undefined ? [] : [{ key, id: key.slice(KEY.length), held }]
      }).slice(-MAX_SUBSCRIPTIONS)
      if (active.length === 0) return { events, told: next }
      seenAt = now()
      let head: number
      try { head = numberOf(await read('eth_blockNumber', [])) } catch { return { events, told: next } }
      const blocks = new Map<number, unknown>()
      for (const { key, id, held } of active) {
        if (head <= held.last) continue
        const tell = (result: unknown): void => { events.push({ name: 'message', value: { type: 'eth_subscription', data: { subscription: id, result: result as PlainValue } } }) }
        try {
          if (held.kind === 'logs') {
            const logs = await read('eth_getLogs', [{ ...held.filter, fromBlock: hex(Math.max(held.last + 1, head - MAX_LOG_BLOCKS + 1)), toBlock: hex(head) }])
            for (const log of Array.isArray(logs) ? logs : []) tell(log)
            next[key] = { ...held, last: head } as unknown as PlainValue
            continue
          }
          let last = Math.max(held.last, head - MAX_BLOCKS)
          while (last < head) {
            const block = blocks.has(last + 1) ? blocks.get(last + 1) : await read('eth_getBlockByNumber', [hex(last + 1), false])
            // A block the node has not yet is told at the next look.
            const header = fields(block)
            if (header === undefined) break
            blocks.set(last + 1, block)
            const { transactions: _transactions, ...heading } = header
            tell(heading)
            last += 1
          }
          next[key] = { ...held, last } as unknown as PlainValue
        } catch {
          // Kept as far as it was told, and asked again; a long range of logs that cannot be answered is not asked for ever, and the next look asks for the newest blocks alone.
          if (held.kind === 'logs' && head - held.last > MAX_BLOCKS * 8) next[key] = { ...held, last: head - MAX_BLOCKS } as unknown as PlainValue
        }
      }
      return { events, told: next }
    }
  }
}
