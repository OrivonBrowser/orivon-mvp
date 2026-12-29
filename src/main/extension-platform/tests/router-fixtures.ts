// A session, its pages and its workers as the router sees them, and the handlers the router attaches.
import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import { senderMatchesClaimedExtensionId } from '../../extensions/extension-sender-id-check.js'
import { createMessageRouter } from '../message-router.js'
import { EXTENSION_CALL_CHANNEL, EXTENSION_LISTEN_CHANNEL, EXTENSION_UNLISTEN_CHANNEL, eventChannel, TOOLBAR_CALL_CHANNEL } from '../messages.js'
import { resetExtensionPolicy, setExtensionPolicy } from '../policy.js'
import { ipc } from './router-electron-mock.js'

export const A = 'a'.repeat(32)
export const B = 'b'.repeat(32)
export const address = (id: string, path = 'page.html'): string => `chrome-extension://${id}/${path}`

export interface FakeSession {
  readonly session: any
  readonly load: (id: string, manifest?: Record<string, unknown>) => void
  readonly unload: (id: string) => void
  readonly worker: { send: ReturnType<typeof vi.fn>, isDestroyed: () => boolean }
  readonly start: ReturnType<typeof vi.fn>
}

export function fakeSession (loaded: Record<string, Record<string, unknown>> = { [A]: {}, [B]: {} }): FakeSession {
  const extensions = new Map(Object.entries(loaded).map(([id, manifest]) => [id, { id, manifest }]))
  const worker = { send: vi.fn(), isDestroyed: () => false }
  const start = vi.fn(async (_scope: string) => worker)
  const events = Object.assign(new EventEmitter(), { getExtension: (id: string) => extensions.get(id) ?? null })
  const serviceWorkers = Object.assign(new EventEmitter(), { startWorkerForScope: start, getWorkerFromVersionID: vi.fn() })
  return {
    session: { extensions: events, serviceWorkers },
    worker,
    start,
    load: (id, manifest = {}) => {
      const extension = { id, manifest }
      extensions.set(id, extension)
      events.emit('extension-loaded', {}, extension)
    },
    unload: (id) => {
      const extension = extensions.get(id)
      extensions.delete(id)
      events.emit('extension-unloaded', {}, extension)
    }
  }
}

/** A tab or view showing `url`. */
export function fakePage (session: unknown, url = address(A)): any {
  const page = Object.assign(new EventEmitter(), {
    session,
    url,
    isDestroyed: () => false,
    mainFrame: { get url (): string { return page.url } },
    send: vi.fn()
  })
  return page
}

export const frameEvent = (page: any, url: string = page.url, origin = new URL(url).protocol === 'chrome-extension:' ? url.split('/').slice(0, 3).join('/') : 'null'): any =>
  ({ type: 'frame', sender: page, senderFrame: { url, origin } })

export const workerEvent = (session: unknown, id = A): any =>
  ({ type: 'service-worker', session, serviceWorker: { scope: `chrome-extension://${id}/` } })

export const call = (event: unknown, id: unknown, name: unknown, ...args: unknown[]): Promise<any> =>
  ipc.handled.get(EXTENSION_CALL_CHANNEL)!(event, id, name, ...args)
export const toolbarCall = (event: unknown, partition: unknown, name: unknown, ...args: unknown[]): Promise<any> =>
  ipc.handled.get(TOOLBAR_CALL_CHANNEL)!(event, partition, name, ...args)
export const listen = (event: unknown, id: unknown, name: unknown): void => { ipc.heard.get(EXTENSION_LISTEN_CHANNEL)!(event, id, name) }
export const unlisten = (event: unknown, id: unknown, name: unknown): void => { ipc.heard.get(EXTENSION_UNLISTEN_CHANNEL)!(event, id, name) }
export { eventChannel }

/** A router on a fake session, with the sender check the browser uses and every permission refused. */
export function setup (loaded?: Record<string, Record<string, unknown>>): FakeSession & { router: ReturnType<typeof createMessageRouter> } {
  resetExtensionPolicy()
  setExtensionPolicy({ senderIs: senderMatchesClaimedExtensionId, filterEvent: (_id, _event, args) => args })
  const fake = fakeSession(loaded)
  return { ...fake, router: createMessageRouter(fake.session) }
}

/** Lets every pending promise run. */
export const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }
