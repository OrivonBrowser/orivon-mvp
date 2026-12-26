// A stand-in for the browser: the preload runs here, and what it sends to the page runs as source text in a fresh realm.
import { createContext } from 'node:vm'
import { installExtensionApis } from '../install.js'
import { ID, emitter, invoke, realm, send, sendSync } from './electron-mock.js'

export { ID, electronMock, emitter, invoke, send, sendSync } from './electron-mock.js'

export interface PageOptions {
  manifest?: Record<string, unknown>
  path?: string
  worker?: boolean
  href?: string
  /** What Electron's `chrome` holds before setup, besides `runtime`. */
  chrome?: Record<string, unknown>
  runtime?: Record<string, unknown>
  globals?: Record<string, unknown>
}

export function newPage (options: PageOptions = {}): any {
  const manifest = options.manifest ?? { manifest_version: 3 }
  const path = options.path ?? '/page.html'
  const g: any = createContext({ console, URL, Blob, btoa })
  g.chrome = { runtime: { id: ID, getManifest: () => manifest, ...options.runtime }, ...options.chrome }
  g.location = { href: options.href ?? `chrome-extension://${ID}${path}`, pathname: path }
  g.self = g
  g.crypto = { getRandomValues: (bytes: Uint8Array) => bytes.fill(1) }
  if (options.worker !== true) g.document = {}
  g.globalThis = g
  Object.assign(g, options.globals)
  return g
}

/** Sets up a new page or worker, with `additions` as the namespaces run after the platform's own. */
export function inject (options: PageOptions = {}, additions: Array<() => void> = []): any {
  const page = realm.page = newPage(options)
  emitter.removeAllListeners()
  Object.defineProperty(process, 'contextIsolated', { value: true, configurable: true })
  // A worker's preload realm has no `location`.
  const g = globalThis as { location?: unknown }
  if (options.worker === true) delete g.location
  else g.location = page.location
  installExtensionApis(additions)
  return page
}

/** An event main sends to this context. */
export function deliver (event: string, ...args: unknown[]): void {
  emitter.emit(`orivon-extensions:event:${event}`, {}, ...args)
}

export const sentOn = (channel: string): unknown[][] => send.mock.calls.filter((call) => call[0] === channel)

/** Lets every queued promise step run. */
export const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

export function reset (): void {
  invoke.mockReset().mockImplementation(async () => undefined)
  send.mockReset()
  sendSync.mockReset().mockImplementation(() => false)
}
