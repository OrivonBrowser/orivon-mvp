// The method of each tab's last failed main-frame request: a load is made again by itself only when it was a GET, so
// that a form is never sent twice. Chromium reports the request's failure before the page's.
import type { Session, WebContents } from 'electron'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'

const failed = new WeakMap<WebContents, { url: string, method: string }>()
const byId = new Map<number, WebContents>()
const listening = new WeakSet<Session>()

export function noteFailedMethods (contents: WebContents): void {
  const { id } = contents
  if (byId.has(id)) return
  byId.set(id, contents)
  contents.once('destroyed', () => { byId.delete(id) })
  const session = contents.session
  if (listening.has(session)) return
  listening.add(session)
  // An observing event: the internal pages' session keeps its own `onBeforeRequest`, which a second one would replace.
  webRequestOwnerFor(session).onErrorOccurred({ urls: ['<all_urls>'], types: ['mainFrame'] }, () => true, (details) => {
    if (details.resourceType !== 'mainFrame' || details.webContentsId === undefined) return
    const tab = byId.get(details.webContentsId)
    if (tab !== undefined) failed.set(tab, { url: details.url, method: details.method })
  })
}

/** The method `contents` asked `url` with when it last failed; undefined when none was seen. Answered once, so an earlier failure never speaks for a later one. */
export function failedMethod (contents: WebContents, url: string): string | undefined {
  const last = failed.get(contents)
  failed.delete(contents)
  return last?.url === url ? last.method : undefined
}
