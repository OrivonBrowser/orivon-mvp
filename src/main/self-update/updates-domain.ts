// What the Settings page may ask about updates: to look now, what is on offer, to see the page of the release
// that was found, to report a look that failed, and what the automatic update is doing, with the restart into what it
// made ready. Whether Orivon looks and installs by itself are settings. A private session looks at nothing.
import type { InternalCaller, InternalDomain } from '../pages/internal-ipc.js'
import type { AutoUpdate } from './auto-update.js'
import type { UpdateAnswer, UpdateOffer } from './update-notice.js'
import { SITE_URL } from './release-url.js'

/** What Settings is told of a release on offer, in the shape of a look's answer. */
export function answerOfOffer (offer: UpdateOffer | null): UpdateAnswer | null {
  return offer === null ? null : { reached: true, current: offer.current, latest: offer.latest, newer: true, url: offer.url }
}

/**
 * `notify` defaults to a no-op so a caller that does not care about a second
 * open Settings window -- every existing test -- needs no change. The real
 * one (start-internal-pages.ts) broadcasts the answer this tab just found to
 * every other one.
 */
export function updatesDomain (
  checkNow: () => Promise<UpdateAnswer>,
  isPrivate: boolean,
  notify: (answer: UpdateAnswer) => void = () => {},
  /** Opens `url` in a new tab of the window `caller` is in. */
  openPage: (caller: InternalCaller, url: string) => void = () => {},
  /** A Microsoft Store install is updated by the Store, so it neither looks nor sends the person to GitHub. */
  fromStore = false,
  /** The newer release on offer, whichever look found it. The page never says which page to open: only that it wants this one. */
  offered: () => UpdateOffer | null = () => null,
  /** Opens the report form about the look that failed, in the window `caller` is in. The page only says it wants a report: main knows which problem it is about. */
  reportLook: (caller: InternalCaller) => void = () => {},
  /** The automatic update: what it is doing, and the restart into what it made ready. */
  auto?: Pick<AutoUpdate, 'describe' | 'restartNow' | 'lookNow' | 'handedReason'>
): InternalDomain {
  return {
    pages: ['settings'],
    handle: async (command, caller) => {
      const type = typeof command === 'object' && command !== null ? (command as { type?: unknown }).type : undefined
      if (type !== 'check' && type !== 'openRelease' && type !== 'state' && type !== 'report' && type !== 'restart') return undefined
      // Nothing is on offer where nothing looks: the page shows nothing, which is not a refusal to explain.
      if (type === 'state') {
        const silent = fromStore || isPrivate
        return { ok: true, answer: silent ? null : answerOfOffer(offered()), ...(auto === undefined || silent ? {} : { auto: await auto.describe() }) }
      }
      if (fromStore) return { ok: false, reason: 'store' }
      if (isPrivate) return { ok: false, reason: 'private' }
      if (type === 'restart') {
        auto?.restartNow()
        return { ok: true }
      }
      if (type === 'report') {
        reportLook(caller)
        return { ok: true }
      }
      if (type === 'openRelease') {
        const offer = offered()
        if (offer === null) return { ok: false, reason: 'none' }
        // An unsigned release the automatic update gave up on: the site, never its files.
        openPage(caller, auto?.handedReason(offer.latest)?.kind === 'unsigned' ? SITE_URL : offer.url)
        return { ok: true }
      }
      const answer = await checkNow()
      notify(answer)
      // The person asked, so the automatic update reads again too, without keeping the answer waiting.
      auto?.lookNow().catch((error: unknown) => { console.error('[self-update] the update could not look:', error) })
      return { ok: true, answer }
    }
  }
}
