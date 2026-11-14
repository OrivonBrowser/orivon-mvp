// Starting a send the person made in the wallet page, and telling the page how it goes. The page names a lookup (an id main handed it), an asset and an amount; the account, the
// name and the rows the sheets draw all come from what main kept of the lookup. The send is held in the send book (`send-book.ts`) from before the payment starts until it ends in
// any way, and no longer than the lookup it came from lives. Pure over the services it is handed, so it runs under plain vitest.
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
}

export type BeginRefusal = 'stale' | 'invalid' | 'busy' | 'denied' | 'unavailable'

/** What the page may read of a send: where its payment is, or why it was stopped. `paid` carries the transaction that paid it. */
export type SendStatusAnswer = OwnSendStatus | { readonly status: 'changed' | 'unread' | 'expired' }

interface Live {
  readonly owner: object
  readonly ends: AbortController
  /** Why the send was stopped by what the wallet checked, which the payment's own ending cannot say. */
  stopped?: 'changed' | 'unread' | 'expired'
  final?: OwnSendStatus
  active: boolean
  stop: () => void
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
      const left = held.expires - host.now()
      if (left <= 0) return { refused: 'stale' }
      // The lookup is held for the send's life: the recheck before the key is used reads it, and newer lookups of the page cannot push it out.
      const unpin = host.lookups.pin(held.id)
      if (unpin === undefined) return { refused: 'stale' }

      const facts = sendFacts(held, account)
      const live: Live = { owner, ends: new AbortController(), active: true, stop: () => {} }
      let hold: SendHold | undefined
      let timer: ReturnType<typeof setTimeout> | undefined
      const letGo = (): void => {
        clearTimeout(timer)
        unpin()
        if (hold?.ok === true) hold.release()
      }
      /** Ends what the send held and takes down a sheet still asking, whatever way it ended. */
      live.stop = () => {
        letGo()
        live.ends.abort()
      }
      const terms = { account, asset: paid, amount: units.units, rows: facts.rows, cautions: facts.cautions, signed: letGo }
      const entry: SendEntry = held.kind === 'typed'
        ? { kind: 'typed', ...terms }
        : {
            kind: 'name',
            ...terms,
            recheck: async (signal) => {
              if (host.now() >= held.expires) {
                live.stopped = 'expired'
                log('[wallet] send: the lookup ran out before the key was used')
                return LOOKUP_EXPIRED_WORDS
              }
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
      timer = setTimeout(() => {
        live.stopped ??= 'expired'
        log('[wallet] send: the lookup ran out, so the send was let go')
        live.stop()
      }, left)
      timer.unref()
      const began = await door.begin({ tab, asset, amount, account, facts, ends: live.ends.signal }).catch((): { readonly ok: false, readonly reason: 'unavailable' } => ({ ok: false, reason: 'unavailable' }))
      if (!began.ok) {
        live.stop()
        return { refused: began.reason }
      }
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
      for (const live of sends.values()) if (live.owner === owner && live.active) live.stop()
    }
  }
}
