// Who listens for which event: an extension's pages, each for as long as its document lasts, and its worker, asleep or not.
import type { WebContents } from 'electron'

export interface Subscriber {
  readonly extensionId: string
  /** Null for the extension's service worker. */
  readonly page: WebContents | null
}

/** A subscription asked for by an extension that is not loaded yet. */
export interface Waiting extends Subscriber {
  readonly event: string
}

export interface Subscriptions {
  /** A repeat of a subscription is ignored: the page counts its own callbacks. */
  readonly add: (event: string, subscriber: Subscriber) => void
  /** Also takes back a subscription that is still waiting. */
  readonly remove: (event: string, subscriber: Subscriber) => void
  /** Notes a subscription that cannot be added yet; undefined when the same one is noted already. */
  readonly expect: (event: string, subscriber: Subscriber) => Waiting | undefined
  /** True once, when the noted subscription was neither removed nor left behind by its page. */
  readonly claim: (waiting: Waiting) => boolean
  /** In the order they subscribed; a copy. */
  readonly of: (event: string, extensionId: string | undefined) => Subscriber[]
  readonly forgetExtension: (extensionId: string) => void
}

const same = (a: Subscriber, b: Subscriber): boolean => a.extensionId === b.extensionId && a.page === b.page

export function createSubscriptions (): Subscriptions {
  const events = new Map<string, Subscriber[]>()
  const waiting = new Set<Waiting>()
  const watched = new WeakSet<WebContents>()

  const drop = (event: string, gone: (subscriber: Subscriber) => boolean): void => {
    const kept = (events.get(event) ?? []).filter((subscriber) => !gone(subscriber))
    if (kept.length === 0) events.delete(event)
    else events.set(event, kept)
  }

  const forget = (gone: (subscriber: Subscriber) => boolean): void => {
    for (const event of [...events.keys()]) drop(event, gone)
    for (const entry of waiting) if (gone(entry)) waiting.delete(entry)
  }

  /** False when the page is gone already. */
  const watch = (page: WebContents | null): boolean => {
    if (page === null) return true
    if (page.isDestroyed()) return false
    if (watched.has(page)) return true
    watched.add(page)
    const everything = (): void => { forget((subscriber) => subscriber.page === page) }
    page.once('destroyed', everything)
    page.on('render-process-gone', everything)
    // A main frame that moves to another extension, or to a site, takes its listeners with it.
    page.on('did-navigate', (_event, url) => {
      forget((subscriber) => subscriber.page === page && !url.startsWith(`chrome-extension://${subscriber.extensionId}/`))
    })
    return true
  }

  const waitingFor = (event: string, subscriber: Subscriber): Waiting | undefined =>
    [...waiting].find((entry) => entry.event === event && same(entry, subscriber))

  return {
    add: (event, subscriber) => {
      const list = events.get(event) ?? []
      if (list.some((other) => same(other, subscriber)) || !watch(subscriber.page)) return
      events.set(event, [...list, subscriber])
    },
    remove: (event, subscriber) => {
      const entry = waitingFor(event, subscriber)
      if (entry !== undefined) waiting.delete(entry)
      drop(event, (other) => same(other, subscriber))
    },
    expect: (event, subscriber) => {
      if (waitingFor(event, subscriber) !== undefined || !watch(subscriber.page)) return undefined
      const entry = { ...subscriber, event }
      waiting.add(entry)
      return entry
    },
    claim: (entry) => waiting.delete(entry),
    of: (event, extensionId) => (events.get(event) ?? []).filter((subscriber) => extensionId === undefined || subscriber.extensionId === extensionId),
    forgetExtension: (extensionId) => {
      for (const event of [...events.keys()]) drop(event, (subscriber) => subscriber.extensionId === extensionId)
    }
  }
}
