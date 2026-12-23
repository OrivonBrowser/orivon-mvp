// The embedded-page session sets its own request listener, so the hold on a new session (route/session-hold.ts) reaches it
// there: a request waits for the session's first proxy setting before the host is looked up, and is cancelled while that
// setting failed.

import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { forgetSystemSettings, systemSettingsAre } from '../../route/tests/mirror-status.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { EmbedRoute } from '../embed-host.js'

beforeEach(() => { systemSettingsAre() })
afterEach(() => { forgetSystemSettings(); vi.restoreAllMocks() })

const fakeApp = Object.assign(new EventEmitter(), {})

interface FakeSession {
  on: ReturnType<typeof vi.fn>
  webRequest: { onBeforeRequest: ReturnType<typeof vi.fn>, onBeforeSendHeaders: ReturnType<typeof vi.fn> }
  resolveHost: ReturnType<typeof vi.fn>
  resolveProxy: ReturnType<typeof vi.fn>
  setDevicePermissionHandler: ReturnType<typeof vi.fn>
}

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
          resolveHost: vi.fn(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] })),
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
const { holdNewSession } = await import('../../route/session-hold.js')
const { trackProxySet } = await import('../../route/proxy-answers.js')

const ORIGIN = 'https://a.example'
const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

/** The listener the embed session was given, and the session itself, once a webview for `ORIGIN` is about to attach. */
function configuredSession (route?: EmbedRoute): { session: FakeSession, listener: (details: { url: string, resourceType: string }, callback: (response: { cancel: boolean }) => void) => void } {
  fakeApp.removeAllListeners()
  sessionsByPartition.clear()
  const broker = { embed: { originsSync: () => ['*'], holdsListenerSync: () => false, onListenerClosed: () => () => {}, scriptSync: () => undefined, attach: vi.fn(), setScript: async () => {} } } as unknown as Broker
  installEmbedHost(broker, '/preload/embed.js', route)
  const embedder = Object.assign(new EventEmitter(), { mainFrame: { url: `${ORIGIN}/tab`, send: vi.fn() }, getType: () => 'window', isDestroyed: () => false })
  fakeApp.emit('web-contents-created', {}, embedder)
  embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
  const [session] = sessionsByPartition.values()
  if (session === undefined) throw new Error('no session was configured')
  return { session, listener: session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as never }
}

describe('the embedded-page session\'s own request listener', () => {
  it('waits for the session\'s first proxy setting before it looks a host up, and passes once a change of its proxy ends', async () => {
    const { session, listener } = configuredSession()
    holdNewSession(session as unknown as Session)
    const callback = vi.fn()
    listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, callback)
    await flush()
    expect(session.resolveHost, 'no lookup before the session has a setting').not.toHaveBeenCalled()
    expect(callback).not.toHaveBeenCalled()

    await trackProxySet(session, async () => {}, undefined, { mode: 'system' })
    await flush()
    expect(session.resolveHost).toHaveBeenCalledWith('good.example')
    expect(callback).toHaveBeenCalledWith({ cancel: false })
  })

  it('cancels, and looks nothing up, while the session\'s first change of proxy failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { session, listener } = configuredSession()
    holdNewSession(session as unknown as Session)
    await expect(trackProxySet(session, async () => { throw new Error('refused') })).rejects.toThrow('refused')
    const callback = vi.fn()
    listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, callback)
    await flush()
    expect(session.resolveHost).not.toHaveBeenCalled()
    expect(callback).toHaveBeenCalledWith({ cancel: true })
  })

  it('waits, before it looks a host up, until the session leaves the way the origin that shows the page does, and cancels when it cannot', async () => {
    let settle!: { readonly resolve: () => void, readonly reject: (error: Error) => void }
    const follow = vi.fn(async (_appOrigin: string, _session: Session) => { await new Promise<void>((resolve, reject) => { settle = { resolve, reject } }) })
    const { session, listener } = configuredSession({ isRouted: () => false, follow, askRouteOf: () => ({ route: undefined }) })
    const first = vi.fn()
    listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, first)
    await flush()
    expect(follow).toHaveBeenCalledWith(ORIGIN, session)
    expect(session.resolveHost).not.toHaveBeenCalled()
    expect(first).not.toHaveBeenCalled()
    settle.resolve()
    await flush()
    expect(first).toHaveBeenCalledWith({ cancel: false })

    const second = vi.fn()
    listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, second)
    await flush()
    settle.reject(new Error('no front'))
    await flush()
    expect(second).toHaveBeenCalledWith({ cancel: true })
  })

  it('holds nothing for a session the route never began to hold', async () => {
    const { session, listener } = configuredSession()
    const callback = vi.fn()
    listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, callback)
    await flush()
    expect(session.resolveHost).toHaveBeenCalledWith('good.example')
    expect(callback).toHaveBeenCalledWith({ cancel: false })
  })
})
