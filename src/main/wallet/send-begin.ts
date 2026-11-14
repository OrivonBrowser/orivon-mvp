// Starting a send the person made in the wallet page, and telling the page how it goes. The page names a lookup (an id main handed it), an asset and an amount; the account, the
// name and the rows the sheets draw all come from what main kept of the lookup. The send is held in the send book (`send-book.ts`) from before the payment starts until the payment
// ends in any way, under a token that only that payment carries to the signature. The lookup it came from is kept for as long, and when its time runs out a send nobody has paid
// yet is taken down with words; one the person pressed Pay on goes on, because the name is read again before the key is used. Pure over the services it is handed, so it runs
// under plain vitest.
import { randomUUID } from 'node:crypto'
import { parseUnits } from '../../payments/units.js'
import { recipientText } from '../../protocols/ens/coin-types.js'
import type { RecheckOutcome, SendLookups } from './send-lookups.js'
import { RECHECK_CHANGED_WORDS, RECHECK_UNREAD_WORDS } from './send-lookups.js'
import { sendFacts } from './send-facts.js'
import type { PaidAsset, SendBook, SendEntry, SendHold } from './send-book.js'
import type { SendAsset } from './send-assets.js'
import type { OwnSends, OwnSendStatus } from './send-door.js'

export const LOOKUP_EXPIRED_WORDS = 'This name was looked up too long ago: look it up again.'

/** How many sends one page has going at once, and how many of the ended ones are remembered for it to read. */
export const SEND_LIVE_LIMIT = 4
export const SEND_KEPT_LIMIT = 16

const ETHEREUM_COIN = 60
const BITCOIN_COIN = 0
const MAX_ID = 64
const MAX_AMOUNT = 80

export interface SendBeginHost {
  readonly book: () => SendBook | undefined
  readonly door: () => OwnSends | undefined
  readonly lookups: Pick<SendLookups, 'held' | 'recheck' | 'pin'>
  readonly now: () => number
  readonly log?: (line: string) => void
  /** A fresh token for a send: unguessable, and made of what `own-send-origin.ts` reads. */
  readonly token?: () => string
}

export type BeginRefusal = 'stale' | 'invalid' | 'busy' | 'denied' | 'unavailable'

/** What the page may read of a send: where its payment is, or why it was stopped. `paid` carries the transaction that paid it. */
export type SendStatusAnswer = OwnSendStatus | { readonly status: 'changed' | 'unread' | 'expired' }

interface Live {
  readonly owner: object
  /** Aborted when the page goes: the sheet still asking is taken down, and a payment the person confirmed is left to end. */
  readonly ends: AbortController
  /** Why the send was stopped by what the wallet checked, which the payment's own ending cannot say. */
  stopped?: 'changed' | 'unread' | 'expired'
  final?: OwnSendStatus
  active: boolean
}

const paidAsset = (asset: SendAsset): PaidAsset | undefined => {
  if (asset.kind === 'bitcoin') return { kind: 'bitcoin' }
  if (asset.chainId === undefined) return undefined
  return asset.kind === 'token' && asset.contract !== undefined ? { kind: 'token', chainId: asset.chainId, contract: asset.contract } : { kind: 'ether', chainId: asset.chainId }
}

export function createSendBegin (host: SendBeginHost): {
  readonly begin: (owner: object, tab: unknown, id: string, asset: SendAsset, amount: string) => Promise<{ readonly sendId: string } | { readonly refused: BeginRefusal }>
  readonly status: (owner: object, sendId: string) => Promise<SendStatusAnswer>
  readonly gone: (owner: object) => void
  readonly limits: { readonly id: number, readonly amount: number }
} {
  const log = host.log ?? ((line: string) => { console.warn(line) })
  const tokenOf = host.token ?? ((): string => randomUUID())
  const sends = new Map<string, Live>()

  function forgetOldEnded (): void {
    const ended = [...sends].filter(([, live]) => !live.active)
    for (const [id] of ended.slice(0, Math.max(0, ended.length - SEND_KEPT_LIMIT))) sends.delete(id)
  }

  return {
    limits: { id: MAX_ID, amount: MAX_AMOUNT },
    async begin (owner, tab, id, asset, amount) {
      const held = host.lookups.held(owner, id)
      if (held === undefined || held.coinType !== asset.coinType) return { refused: 'stale' }
      const units = parseUnits(amount, asset.decimals)
      const paid = paidAsset(asset)
      if (!units.ok || paid === undefined) return { refused: 'invalid' }
      // The account in the one spelling the signature is read back in, so the book finds it by the bytes: a resolver's own spelling is never the key.
      const account = recipientText(asset.kind === 'bitcoin' ? BITCOIN_COIN : ETHEREUM_COIN, held.account)
      if (typeof account !== 'string') return { refused: 'stale' }
      const book = host.book()
      const door = host.door()
      if (book === undefined || door === undefined) return { refused: 'unavailable' }
      if ([...sends.values()].filter((live) => live.owner === owner && live.active).length >= SEND_LIVE_LIMIT) return { refused: 'busy' }
      if (held.expires - host.now() <= 0) return { refused: 'stale' }
      // The lookup is held until the payment ends: the recheck before the key is used reads it, and newer lookups of the page cannot push it out.
      const unpin = host.lookups.pin(held.id)
      if (unpin === undefined) return { refused: 'stale' }

      const token = tokenOf()
      const { rows, cautions } = sendFacts(held, account)
      const live: Live = { owner, ends: new AbortController(), active: true }
      let hold: SendHold | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      /** Lets the entry and the lookup go: when the payment ends in any way, or the door never started one. */
      const letGo = (): void => {
        clearTimeout(timer)
        unpin()
        if (hold?.ok === true) hold.release()
      }
      const terms = { token, account, asset: paid, amount: units.units, rows, cautions }
      const entry: SendEntry = held.kind === 'typed'
        ? { kind: 'typed', ...terms }
        : {
            kind: 'name',
            ...terms,
            recheck: async (signal) => {
              const outcome: RecheckOutcome = await host.lookups.recheck(held.id, signal)
              if (outcome === 'same') return undefined
              live.stopped = outcome
              return outcome === 'changed' ? RECHECK_CHANGED_WORDS : RECHECK_UNREAD_WORDS
            }
          }
      hold = book.hold(entry)
      if (!hold.ok) {
        unpin()
        return { refused: 'busy' }
      }
      const began = await door.begin({ tab, asset, amount, account, facts: { rows, cautions, token }, ends: live.ends.signal }).catch((): { readonly ok: false, readonly reason: 'unavailable' } => ({ ok: false, reason: 'unavailable' }))
      if (!began.ok) {
        letGo()
        return { refused: began.reason }
      }
      // The lookup runs out: a send nobody has paid is taken down with the words that say why, and one the person pressed Pay on is left to go on.
      timer = setTimeout(() => {
        if (!began.expire(LOOKUP_EXPIRED_WORDS)) return
        live.stopped ??= 'expired'
        log('[wallet] send: the lookup ran out before it was paid, so it was taken down')
      }, Math.max(0, held.expires - host.now()))
      timer.unref()
      sends.set(began.id, live)
      void began.ended.then((end) => {
        live.final = end
        live.active = false
        letGo()
        forgetOldEnded()
      }).catch((error: unknown) => { console.error('[wallet] a send could not be let go of when its payment ended:', error) })
      return { sendId: began.id }
    },
    async status (owner, sendId) {
      const live = sends.get(sendId)
      // One answer for an id nobody issued, another page's and one forgotten.
      if (live?.owner !== owner) return { status: 'denied' }
      if (live.stopped !== undefined) return { status: live.stopped }
      if (live.final !== undefined) return live.final
      return await (host.door()?.status(sendId) ?? Promise.resolve<OwnSendStatus>({ status: 'failed' }))
    },
    gone (owner) {
      // The sheet still asking goes with the page; a payment the person confirmed ends by itself, and its entry goes with it.
      for (const live of sends.values()) if (live.owner === owner && live.active) live.ends.abort()
    }
  }
}
