// Tells `page-activity.ts` what the page of one tab asks for while it loads, from the events of its session's network. They tell of an app too: an address
// with a loading screen runs where websites run, and the verifier relays its requests to the app's handler. The listeners exist only while the page loads:
// each costs a request a trip through the main process.
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { WebRequestOwner } from '../sessions/web-request-owner.js'
import type { AppServing, PageActivities } from './page-activity.js'

export interface PageWatchDeps {
  readonly activities: PageActivities
  readonly requestsOf: (contents: WebContents) => Pick<WebRequestOwner, 'onSendHeaders' | 'onCompleted' | 'onErrorOccurred'>
  /** How the app at `origin` is served now, or undefined for what is no app. */
  readonly servingOf: (origin: string) => AppServing | undefined
  /** What a call the page made waits on, in the words that complete "Asking ...", now and as it changes. */
  readonly askingOf: (contents: WebContents) => string | undefined
  readonly onAskingChange: (listener: () => void) => () => void
}

const WEB = { urls: ['https://*/*', 'http://*/*'] }
const ANY = (): boolean => true

const lengthOf = (headers: Record<string, string[]> | undefined): number => {
  const name = Object.keys(headers ?? {}).find((key) => key.toLowerCase() === 'content-length')
  const length = Number(name === undefined ? 0 : headers?.[name]?.[0])
  return Number.isSafeInteger(length) && length > 0 ? length : 0
}

export interface PageWatch {
  /** A navigation of the tab to `url` began. */
  readonly begin: (url: string) => void
  /** The navigation committed: the document is the tab's page now. */
  readonly arrived: () => void
  /** The page is shown, or will not be: nothing more is heard of it. */
  readonly stop: () => void
}

export function watchPage (contents: WebContents, deps: PageWatchDeps): PageWatch {
  const page = contents.id
  const { activities } = deps
  let stops: Array<() => void> = []
  const stop = (): void => {
    for (const off of stops.splice(0)) off()
    activities.forget(page)
  }
  return {
    begin (url) {
      stop()
      const origin = originFromUrl(url)
      activities.begin(page, url, origin === null ? undefined : deps.servingOf(origin))
      const mine = (details: { readonly webContentsId?: number }): boolean => details.webContentsId === page
      const network = deps.requestsOf(contents)
      const handles = [
        network.onSendHeaders(WEB, ANY, (details) => { if (mine(details)) activities.asked(page, details) }),
        network.onCompleted(WEB, ANY, (details) => { if (mine(details)) activities.ended(page, details.id, { status: details.statusCode, bytes: lengthOf(details.responseHeaders) }) }),
        network.onErrorOccurred(WEB, ANY, (details) => { if (mine(details)) activities.ended(page, details.id, { error: details.error }) })
      ]
      stops = handles.map((handle) => () => { handle.remove() })
      const asking = (): void => { activities.asking(page, contents.isDestroyed() ? undefined : deps.askingOf(contents)) }
      stops.push(deps.onAskingChange(asking))
    },
    arrived () { activities.arrived(page) },
    stop
  }
}
