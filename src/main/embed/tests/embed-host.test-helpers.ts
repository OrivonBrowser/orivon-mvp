// The fakes the embed host's test files drive. The importing file mocks 'electron' with `electronMock` before it imports the host.
import { EventEmitter } from 'node:events'
import { vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { GuestRoutes } from '../embed-host.js'

export const fakeApp = Object.assign(new EventEmitter(), {})
fakeApp.setMaxListeners(0)

export interface FakeSession {
  on: ReturnType<typeof vi.fn>
  webRequest: { onBeforeRequest: ReturnType<typeof vi.fn>, onBeforeSendHeaders: ReturnType<typeof vi.fn> }
  resolveHost: ReturnType<typeof vi.fn>
  resolveProxy: ReturnType<typeof vi.fn>
  setDevicePermissionHandler: ReturnType<typeof vi.fn>
  cookies: { on: ReturnType<typeof vi.fn>, get: () => Promise<never[]> }
}

/** Keyed by partition string, the way the real `session.fromPartition` reuses one Session per partition -- lets a test retrieve the exact fake session `configureEmbedSession` wired. */
export const sessionsByPartition = new Map<string, FakeSession>()

export function fakeSession (): FakeSession {
  return {
    on: vi.fn(),
    webRequest: { onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn() },
    resolveHost: vi.fn(async () => ({ endpoints: [] })),
    resolveProxy: vi.fn(async () => 'DIRECT'),
    setDevicePermissionHandler: vi.fn(),
    cookies: { on: vi.fn(), get: async () => [] }
  }
}

/** An embedder WebContents: a real EventEmitter (embed-host.ts attaches `will-attach-webview`/`did-attach-webview` to it) with a mutable top-frame URL and a frame that records what is sent to it. */
export function fakeEmbedder (url: string): EventEmitter & { mainFrame: { url: string, origin: string, send: ReturnType<typeof vi.fn> }, destroyed: boolean } {
  let opaque: string | undefined
  const mainFrame = {
    url,
    // As Chromium answers for an ordinary document; a test sets 'null' for a sandboxed one.
    get origin (): string { return opaque ?? new URL(mainFrame.url).origin },
    set origin (value: string) { opaque = value },
    send: vi.fn()
  }
  const embedder = Object.assign(new EventEmitter(), {
    destroyed: false,
    mainFrame,
    getType: () => 'window',
    isDestroyed: () => embedder.destroyed
  })
  return embedder
}

/** `session` is the guest's OWN Session object, the way Electron hands back whatever `webPreferences.partition` the attach actually used -- did-attach-webview reads origin from it, never from the embedder. */
export function fakeGuest (id: number, session: FakeSession, frameUrls: ReadonlyArray<string | { url: string, origin: string }> = []): { id: number, session: FakeSession, isDestroyed: () => boolean, close: ReturnType<typeof vi.fn>, setWindowOpenHandler: ReturnType<typeof vi.fn>, once: ReturnType<typeof vi.fn>, on: ReturnType<typeof vi.fn>, mainFrame: { framesInSubtree: Array<{ url: string, origin?: string }> } } {
  return { id, session, isDestroyed: () => false, close: vi.fn(), setWindowOpenHandler: vi.fn(), once: vi.fn(), on: vi.fn(), mainFrame: { framesInSubtree: frameUrls.map((frame) => typeof frame === 'string' ? { url: frame } : frame) } }
}

export function fakeBroker (
  origins: ReadonlySet<string>,
  attach: ReturnType<typeof vi.fn>,
  patterns: readonly string[] = ['*'],
  holdsListenerSync: (origin: string, port: number) => boolean = () => false,
  onListenerClosed: (listener: (origin: string, port: number) => void) => () => void = () => () => {}
): Broker {
  return {
    embed: {
      originsSync: (origin: string) => origins.has(origin) ? patterns : undefined,
      holdsListenerSync,
      onListenerClosed,
      scriptSync: () => undefined,
      attach,
      setScript: async () => {}
    }
  } as unknown as Broker
}

export const ORIGIN_A = 'https://a.example'
export const ORIGIN_B = 'https://b.example'
export const NO_ROUTE: GuestRoutes = { isRouted: () => false, wayOf: () => 'own', join: async () => {}, askRouteOf: () => ({ route: undefined }) }

export function electronMock (): Record<string, unknown> {
  return {
    app: fakeApp,
    session: {
      fromPartition: vi.fn((partition: string) => {
        let s = sessionsByPartition.get(partition)
        if (s === undefined) { s = fakeSession(); sessionsByPartition.set(partition, s) }
        return s
      })
    }
  }
}
