// The embedded-page session stamps a shown page's request to a host on the integration path with its own origin as the partition, and strips what the
// request set itself; every other host is left untouched. The path is read from the name router when each request is made.

import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetSystemSettings, systemSettingsAre } from '../../route/tests/mirror-status.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'

beforeEach(() => { systemSettingsAre() })
afterEach(() => { forgetSystemSettings() })

const fakeApp = Object.assign(new EventEmitter(), {})
fakeApp.setMaxListeners(0)

interface FakeSession {
  on: ReturnType<typeof vi.fn>
  webRequest: { onBeforeRequest: ReturnType<typeof vi.fn>, onBeforeSendHeaders: ReturnType<typeof vi.fn> }
  resolveHost: ReturnType<typeof vi.fn>
  resolveProxy: ReturnType<typeof vi.fn>
  setDevicePermissionHandler: ReturnType<typeof vi.fn>
}

/** Keyed by partition string, the way the real `session.fromPartition` reuses one Session per partition. */
const sessionsByPartition = new Map<string, FakeSession>()

vi.mock('electron', () => ({
  app: fakeApp,
  session: {
    fromPartition: vi.fn((partition: string) => {
      let made = sessionsByPartition.get(partition)
      if (made === undefined) {
        made = {
          on: vi.fn(),
          webRequest: { onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn() },
          resolveHost: vi.fn(async () => ({ endpoints: [] })),
          resolveProxy: vi.fn(async () => 'DIRECT'),
          setDevicePermissionHandler: vi.fn()
        }
        sessionsByPartition.set(partition, made)
      }
      return made
    })
  }
}))
vi.mock('../../shell/page-dialogs.js', () => ({ watchPageDialogs: vi.fn() }))

const { installEmbedHost } = await import('../embed-host.js')
const { NAME_ROUTER } = await import('../../../protocols/name-router.js')

const embedderOf = (url: string): EventEmitter & { mainFrame: { url: string, send: ReturnType<typeof vi.fn> } } =>
  Object.assign(new EventEmitter(), { mainFrame: { url, send: vi.fn() }, getType: () => 'window', isDestroyed: () => false })

function fakeBroker (origins: ReadonlySet<string>, attach: ReturnType<typeof vi.fn>): Broker {
  return { embed: { originsSync: (origin: string) => origins.has(origin) ? ['*'] : undefined, holdsListenerSync: () => false, onListenerClosed: () => () => {}, scriptSync: () => undefined, attach, setScript: async () => {} } } as unknown as Broker
}

const ORIGIN_A = 'https://a.example'

describe('configureEmbedSession -- the verifier partition header is stripped and restamped', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  function attachAndGetSession (appOrigin: string): FakeSession {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([appOrigin]), attach)
    installEmbedHost(broker, '/preload/embed.js')
    const embedder = embedderOf(`${appOrigin}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const [session] = sessionsByPartition.values()
    if (session === undefined) throw new Error('no session was configured')
    return session
  }

  interface Details { url: string, resourceType: string, requestHeaders: Record<string, string>, frame: { top: { url: string } | null } | undefined }
  type Listener = (details: Details, callback: (r: { requestHeaders: Record<string, string> }) => void) => void

  it("stamps a top-level page's own request with its own origin, never with what it sent", () => {
    const session = attachAndGetSession(ORIGIN_A)
    const onBeforeSendHeaders = session.webRequest.onBeforeSendHeaders.mock.calls[0]?.[1] as Listener
    const callback = vi.fn()
    onBeforeSendHeaders({
      url: 'https://shown.eth/',
      resourceType: 'mainFrame',
      requestHeaders: { 'x-orivon-partition': 'https://attacker.example' },
      frame: { top: { url: 'https://shown.eth/' } }
    }, callback)
    expect(callback).toHaveBeenCalledWith({ requestHeaders: { 'x-orivon-partition': 'https://shown.eth' } })
  })

  it('strips the header from a subframe request with no top frame to ask, rather than keeping what it sent', () => {
    const session = attachAndGetSession(ORIGIN_A)
    const onBeforeSendHeaders = session.webRequest.onBeforeSendHeaders.mock.calls[0]?.[1] as Listener
    const callback = vi.fn()
    onBeforeSendHeaders({
      url: 'https://shown.eth/frame',
      resourceType: 'subFrame',
      requestHeaders: { 'x-orivon-partition': 'https://attacker.example' },
      frame: undefined
    }, callback)
    expect(callback).toHaveBeenCalledWith({ requestHeaders: {} })
  })

  it("strips the headers that carry the person's choice of where a site loads from, so a shown page cannot choose for itself", () => {
    const session = attachAndGetSession(ORIGIN_A)
    const onBeforeSendHeaders = session.webRequest.onBeforeSendHeaders.mock.calls[0]?.[1] as Listener
    const callback = vi.fn()
    onBeforeSendHeaders({
      url: 'https://shown.eth/',
      resourceType: 'mainFrame',
      requestHeaders: { 'X-Orivon-Load-From': 'http', 'x-orivon-cross-check': '1', accept: '*/*' },
      frame: { top: { url: 'https://shown.eth/' } }
    }, callback)
    expect(callback).toHaveBeenCalledWith({ requestHeaders: { accept: '*/*', 'x-orivon-partition': 'https://shown.eth' } })
  })

  describe('is scoped to the hosts on the integration path, asked for each request, the same way the default session is', () => {
    afterEach(() => { NAME_ROUTER.setGroups([]) })

    function stampOf (session: FakeSession, url: string): Record<string, string> | undefined {
      const onBeforeSendHeaders = session.webRequest.onBeforeSendHeaders.mock.calls[0]?.[1] as Listener
      const callback = vi.fn()
      onBeforeSendHeaders({ url, resourceType: 'mainFrame', requestHeaders: { 'x-orivon-partition': 'https://attacker.example' }, frame: { top: { url } } }, callback)
      return (callback.mock.calls[0]?.[0] as { requestHeaders: Record<string, string> }).requestHeaders
    }

    it('hears every https request, because the table changes while the browser runs', () => {
      const session = attachAndGetSession(ORIGIN_A)
      const [filter] = session.webRequest.onBeforeSendHeaders.mock.calls[0] as [{ urls: string[] }]
      expect(filter.urls).toEqual(['https://*/*'])
    })

    it('stamps a host of a top-level domain added to the table after the session was configured, and leaves an engine-path host untouched', () => {
      NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }])
      const session = attachAndGetSession(ORIGIN_A)
      expect(stampOf(session, 'https://shown.orv/')).toEqual({ 'x-orivon-partition': 'https://attacker.example' })
      NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
      expect(stampOf(session, 'https://shown.orv/')).toEqual({ 'x-orivon-partition': 'https://shown.orv' })
    })
  })
})
