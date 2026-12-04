// Starting a send the person made in the wallet page, and telling the page how it goes. The page names a lookup (an id main handed it), an asset and an amount; the account, the
// name and the rows the sheets draw all come from what main kept of the lookup. The send is held in the send book (`send-book.ts`) from before the payment starts until the payment
// ends in any way, under a token that only that payment carries to the signature. The lookup it came from is kept for as long, and when its time runs out a send nobody has paid
// yet is taken down with words; one the person pressed Pay on goes on, because the name is read again before the key is used. Pure over the services it is handed, so it runs
// under plain vitest.
import { randomUUID } from 'node:crypto'
import { parseUnits } from '../../payments/units.js'
import { recipientText } from '../../protocols/resolution/coin-types.js'
import type { RecheckOutcome, SendLookups } from './send-lookups.js'
import { RECHECK_CHANGED_WORDS, RECHECK_UNREAD_WORDS } from './send-lookups.js'
import { sendFacts } from './send-facts.js'
import type { PaidAsset, SendBook, SendEntry, SendHold } from './send-book.js'
import type { SendAsset } from './send-assets.js'
import { isOwnSendEnd } from './send-door.js'
import type { OwnSendEnd, OwnSends, OwnSendStatus } from './send-door.js'
import type { NoteSend, SendEnding } from './send-stats.js'

export const LOOKUP_EXPIRED_WORDS = 'This name was looked up too long ago: look it up again.'

/** How many sends one page has going at once, and how many of the ended ones are remembered for it to read. */
export const SEND_LIVE_LIMIT = 4
export const SEND_KEPT_LIMIT = 16
/** How often a payment whose state could not be read is read again, for as long as it is held. */
export const SEND_REREAD_MS = 15_000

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
  /** Counts how each send ends, for the report; never a name, an account or an amount. Left out, nothing is counted. */
  readonly counts?: { readonly note: NoteSend }
  /** A fresh token for a send: unguessable, and made of what `own-send-origin.ts` reads. */
  readonly token?: () => string
}

export type BeginRefusal = 'stale' | 'invalid' | 'busy' | 'denied' | 'unavailable'

/** Why a send did not start: what the page is told, and `closed` for a send the gate closed before its sheet was shown, which the page is told as it is told of a click not seen. */
type Refusal = BeginRefusal | 'closed'

/** What the page may read of a send: where its payment is, or why it was stopped. `paid` carries the transaction that paid it. */
export type SendStatusAnswer = OwnSendStatus | { readonly status: 'changed' | 'unread' | 'expired' }

interface Live {
  readonly owner: object
  /** The number the send is named by in the log, which says nothing of what it pays. */
  readonly number: number
  /** Whether the wallet page was closed while the send was going. */
  left?: true
  /** Set while the payment's state could not be read: reads it again, and lets go of what is held once it has ended. */
  reread?: () => Promise<OwnSendStatus>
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
  const log = host.log ?? ((line: string) => { console.log(line) })
  const tokenOf = host.token ?? ((): string => randomUUID())
  const note = host.counts?.note ?? ((): void => {})
  const sends = new Map<string, Live>()

  /** One line for the report's log, fixed words and the send's number (the lookup's, in the one thread of lines a send leaves), and one count: what a send did is told without saying who it paid. */
  const told = (number: number | undefined, ending: SendEnding, words: string): void => {
    note(ending)
    log(`[wallet] send${number === undefined ? '' : ` #${String(number)}`}: ${words}`)
  }

  /** The words and the count of a send that never started; `number` is that of its lookup, none when no lookup is held under the id the page named. */
  function notStarted (number: number | undefined, reason: Refusal): { readonly refused: BeginRefusal } {
    const ending: Record<Refusal, SendEnding> = { stale: 'sendStale', invalid: 'sendInvalid', busy: 'sendBusy', denied: 'sendRefused', closed: 'sendClosed', unavailable: 'sendUnavailable' }
    const words: Partial<Record<Refusal, string>> = { denied: 'refused (no click seen, or the tab is not the wallet page)', closed: 'closed before its sheet was shown (the tab left the wallet page, or the page was closed)' }
    told(number, ending[reason], `not started, ${words[reason] ?? reason}`)
    return { refused: reason === 'closed' ? 'denied' : reason }
  }

  /** How a send that started ended, in the one count and the words that say it: what the wallet checked says why before what the payment's end can. */
  function endedAs (live: Live, end: OwnSendEnd, tabLeft: boolean): readonly [SendEnding, string] {
    if (live.stopped === 'changed') return ['sendChanged', 'the name changed before the key was used']
    if (live.stopped === 'unread') return ['sendUnread', 'the name could not be read again before the key was used']
    if (live.stopped === 'expired') return ['sendExpired', 'the lookup ran out before it was paid']
    switch (end.status) {
      case 'paid': return ['sendPaid', 'paid']
      case 'failed': return ['sendFailed', 'failed']
      case 'unknown': return ['sendUnknown', 'its payment could not be read']
      case 'denied': return live.left === true ? ['sendPageGone', 'the wallet page was closed'] : tabLeft ? ['sendNavigated', 'the tab went to another page'] : ['sendDeclined', 'declined']
    }
  }

  function forgetOldEnded (): void {
    const ended = [...sends].filter(([, live]) => !live.active)
    for (const [id] of ended.slice(0, Math.max(0, ended.length - SEND_KEPT_LIMIT))) sends.delete(id)
  }

  return {
    limits: { id: MAX_ID, amount: MAX_AMOUNT },
    async begin (owner, tab, id, asset, amount) {
      const held = host.lookups.held(owner, id)
      if (held === undefined || held.coinType !== asset.coinType) return notStarted(held?.number, 'stale')
      const { number } = held
      const units = parseUnits(amount, asset.decimals)
      const paid = paidAsset(asset)
      if (!units.ok || paid === undefined) return notStarted(number, 'invalid')
      // The account in the one spelling the signature is read back in, so the book finds it by the bytes: a resolver's own spelling is never the key.
      const account = recipientText(asset.kind === 'bitcoin' ? BITCOIN_COIN : ETHEREUM_COIN, held.account)
      if (typeof account !== 'string') return notStarted(number, 'stale')
      const book = host.book()
      const door = host.door()
      if (book === undefined || door === undefined) return notStarted(number, 'unavailable')
      if ([...sends.values()].filter((live) => live.owner === owner && live.active).length >= SEND_LIVE_LIMIT) return notStarted(number, 'busy')
      if (held.expires - host.now() <= 0) return notStarted(number, 'stale')
      // The lookup is held until the payment ends: the recheck before the key is used reads it, and newer lookups of the page cannot push it out.
      const unpin = host.lookups.pin(held.id)
      if (unpin === undefined) return notStarted(number, 'stale')

      const token = tokenOf()
      const { rows, cautions } = sendFacts(held, account)
      const live: Live = { owner, number, ends: new AbortController(), active: true }
      let hold: SendHold | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      let rereading: ReturnType<typeof setTimeout> | undefined
      /** Lets the entry and the lookup go: when the payment ends in any way, or the door never started one. */
      const letGo = (): void => {
        clearTimeout(timer)
        clearTimeout(rereading)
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
        return notStarted(number, 'busy')
      }
      const began = await door.begin({ tab, asset, amount, account, facts: { rows, cautions, token }, ends: live.ends.signal }).catch((): { readonly ok: false, readonly reason: 'unavailable' } => ({ ok: false, reason: 'unavailable' }))
      if (!began.ok) {
        letGo()
        return notStarted(number, began.reason)
      }
      told(number, 'begun', 'started')
      // The lookup runs out: a send nobody has paid is taken down with the words that say why, and one the person pressed Pay on is left to go on.
      timer = setTimeout(() => {
        if (!began.expire(LOOKUP_EXPIRED_WORDS)) return
        live.stopped ??= 'expired'
        log(`[wallet] send #${String(number)}: the lookup ran out before it was paid, so it was taken down`)
      }, Math.max(0, held.expires - host.now()))
      timer.unref()
      sends.set(began.id, live)
      /** The payment ended: what is held for it goes, and the page may read how it ended. */
      const settle = (end: OwnSendEnd): void => {
        live.final = end
        live.active = false
        delete live.reread
        letGo()
        forgetOldEnded()
      }
      /**
       * The wait gave up on a state it could not read, which says nothing of whether the payment went: it may still be asked for a signature the entry covers, so nothing is let go of until
       * it is read again and has ended, by the page asking for its status or by the clock, and the send keeps its place among the page's live ones.
       */
      const keepReading = (end: OwnSendEnd): void => {
        live.final = end
        live.reread = async () => {
          const now = await (host.door()?.status(began.id) ?? Promise.resolve<OwnSendStatus>({ status: 'unknown' })).catch((): OwnSendStatus => ({ status: 'unknown' }))
          if (!isOwnSendEnd(now) || now.status === 'unknown' || live.reread === undefined) return now
          log(`[wallet] send #${String(number)}: its payment, which could not be read, then ended`)
          settle(now)
          return now
        }
        const again = (): void => {
          rereading = setTimeout(() => {
            void live.reread?.()
              .finally(() => { if (live.reread !== undefined) again() })
              .catch((error: unknown) => { console.error('[wallet] a payment that could not be read could not be read again:', error) })
          }, SEND_REREAD_MS)
          rereading.unref()
        }
        again()
      }
      void began.ended.then((end) => {
        const [ending, words] = endedAs(live, end, began.left())
        if (end.status === 'unknown') keepReading(end)
        else settle(end)
        told(number, ending, `ended, ${words}`)
      }).catch((error: unknown) => { console.error('[wallet] a send could not be let go of when its payment ended:', error) })
      return { sendId: began.id }
    },
    async status (owner, sendId) {
      const live = sends.get(sendId)
      // One answer for an id nobody issued, another page's and one forgotten.
      if (live?.owner !== owner) return { status: 'denied' }
      if (live.stopped !== undefined) return { status: live.stopped }
      if (live.reread !== undefined) return await live.reread()
      if (live.final !== undefined) return live.final
      return await (host.door()?.status(sendId) ?? Promise.resolve<OwnSendStatus>({ status: 'failed' }))
    },
    gone (owner) {
      // The sheet still asking goes with the page; a payment the person confirmed ends by itself, and its entry goes with it.
      for (const live of sends.values()) {
        if (live.owner !== owner || !live.active) continue
        live.left = true
        log(`[wallet] send #${String(live.number)}: the wallet page was closed while it went`)
        live.ends.abort()
      }
    }
  }
}
