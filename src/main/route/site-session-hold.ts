// The hold on a profile session until it is ready (`site-sessions.ts` makes it ready): a handler ahead of the session's others makes each
// request wait for the readiness attempt `current` returns, and refuses it when that attempt fails. Tied to Electron through the session it is
// handed.
import type { Session } from 'electron'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import type { WebRequestHandlerHandle } from '../sessions/web-request-owner.js'
import type { SiteSession } from './site-sessions.js'

/** Puts the hold on `held` and returns the call that puts it on again for a later attempt, which ends it in its turn. */
export function holdSiteSession (held: SiteSession, current: () => Promise<void>): () => void {
  let handle: WebRequestHandlerHandle | undefined
  const arm = (): void => {
    handle ??= webRequestOwnerFor(held as Session).onBeforeRequest(-1, { urls: ['<all_urls>'] }, () => true, async (_details, soFar) => {
      try {
        await current()
      } catch {
        return { cancel: true }
      }
      return soFar
    })
  }
  arm()
  // Once the session is ready the handler is taken away; a session that could not be made ready keeps refusing everything until a later attempt works. A later attempt (the extensions waking) arms it again until its own end.
  const watch = (): void => {
    arm()
    const waiting = current()
    waiting.then(() => {
      if (current() !== waiting) return
      handle?.remove()
      handle = undefined
    }, () => {})
  }
  watch()
  return watch
}
