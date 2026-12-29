// Takes one event to one listener. Nothing here throws: a listener that cannot be reached is logged and passed over.
import type { Session, WebContents } from 'electron'
import { committedUrl } from './committed-url.js'
import { eventChannel } from './messages.js'
import { extensionPolicy } from './policy.js'
import type { Subscriber } from './subscriptions.js'

export type Deliver = (subscriber: Subscriber, event: string, args: readonly unknown[]) => void

/** How long an event waits for the one sent before it. A worker starts in well under this; a start that never answers
 * would otherwise hold every later event of its extension. */
const EARLIER_EVENT_WAIT_MS = 5000

/** Resolves when `earlier` has, or when it has taken too long. */
async function inTurn (earlier: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout | undefined
  await Promise.race([earlier, new Promise<void>((resolve) => { timer = setTimeout(resolve, EARLIER_EVENT_WAIT_MS) })])
  clearTimeout(timer)
}

export function createEventDelivery (session: Session): Deliver {
  // One queue a worker: waking it takes a turn, and its events must still arrive in the order sent.
  const queues = new Map<string, Promise<void>>()
  session.extensions.on('extension-unloaded', (_event, extension) => { queues.delete(extension.id) })

  const toWorker = (extensionId: string, channel: string, args: readonly unknown[]): void => {
    const before = queues.get(extensionId)
    const started = session.serviceWorkers.startWorkerForScope(`chrome-extension://${extensionId}/`)
    // Settled, not all: a start that fails must not let a later event pass one still waiting.
    const sent = Promise.allSettled([started, before === undefined ? undefined : inTurn(before)]).then(([woken]) => {
      if (woken.status === 'rejected') throw woken.reason
      if (!woken.value.isDestroyed()) woken.value.send(channel, ...args)
    }).catch((error: unknown) => {
      console.error(`[extensions] could not send ${channel} to the worker of ${extensionId}:`, error)
    })
    queues.set(extensionId, sent)
    // orivon:floating-ok -- `sent` ends in a catch, so it never rejects
    void sent.then(() => { if (queues.get(extensionId) === sent) queues.delete(extensionId) })
  }

  const toPage = (page: WebContents, extensionId: string, channel: string, args: readonly unknown[]): void => {
    if (page.isDestroyed()) {
      console.error(`[extensions] ${channel}: a page of ${extensionId} that listened is gone`)
      return
    }
    // The document the page holds now, not an address still loading.
    if (committedUrl(page)?.startsWith(`chrome-extension://${extensionId}/`) !== true) return
    page.send(channel, ...args)
  }

  return ({ extensionId, page }, event, args) => {
    try {
      const seen = extensionPolicy().filterEvent(extensionId, event, [...args])
      if (seen === undefined) return
      if (page === null) toWorker(extensionId, eventChannel(event), seen)
      else toPage(page, extensionId, eventChannel(event), seen)
    } catch (error) {
      console.error(`[extensions] could not send ${event} to ${extensionId}:`, error)
    }
  }
}
