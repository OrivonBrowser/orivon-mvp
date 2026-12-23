// The embedded-page session sets its own request listener, so the hold on a new session (route/session-hold.ts) reaches it
// there: a request waits for the session's first proxy setting before the host is looked up, and is cancelled while that
// setting failed. The pages a page in a tunnel shows are in a session of that tunnel, whose requests wait for it the same way.

import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { forgetSystemSettings, systemSettingsAre } from '../../route/tests/mirror-status.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { GuestRoutes } from '../embed-host.js'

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
function configuredSession (route?: GuestRoutes): { session: FakeSession, listener: (details: { url: string, resourceType: string }, callback: (response: { cancel: boolean }) => void) => void } {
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

  it('holds nothing for a session the route never began to hold', async () => {
    const { session, listener } = configuredSession()
    const callback = vi.fn()
    listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, callback)
    await flush()
    expect(session.resolveHost).toHaveBeenCalledWith('good.example')
    expect(callback).toHaveBeenCalledWith({ cancel: false })
  })
})

describe('the session of the pages that a page in a tunnel shows', () => {
  const INSTALLED = 't-0123456789abcdef'
  const joining = () => vi.fn(async (_tunnel: string, _session: Session): Promise<void> => {})
  const shownFrom = (way: string, join = joining()): GuestRoutes => ({ isRouted: () => false, wayOf: () => way, join, askRouteOf: () => ({ route: undefined }) })

  it('is one of that tunnel, joined to it before the first page exists, apart from the one of the website\'s direct pages', () => {
    const join = joining()
    const { session } = configuredSession(shownFrom(INSTALLED, join))
    expect(join).toHaveBeenCalledExactlyOnceWith(INSTALLED, session)
    const names = [...sessionsByPartition.keys()]
    configuredSession(shownFrom('own', join))
    expect([...sessionsByPartition.keys()]).not.toEqual(names)
    expect(join).toHaveBeenCalledTimes(1)
  })

  it('is not made at all for a page whose way cannot be told', () => {
    expect(() => configuredSession(shownFrom('unknown'))).toThrow('no session was configured')
  })

  it('answers no request before it has joined, and looks no name up on this computer', async () => {
    let joined!: () => void
    const { session, listener } = configuredSession(shownFrom('socks5', vi.fn(async () => { await new Promise<void>((resolve) => { joined = resolve }) })))
    const callback = vi.fn()
    listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, callback)
    await flush()
    expect(callback).not.toHaveBeenCalled()
    joined()
    await flush()
    expect(callback).toHaveBeenCalledWith({ cancel: false })
    expect(session.resolveHost).not.toHaveBeenCalled()
    expect(session.resolveProxy).not.toHaveBeenCalled()
  })

  it('loads nothing while it cannot join, and tries again with the next request', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const join = joining().mockRejectedValueOnce(new Error('no front')).mockRejectedValueOnce(new Error('still none'))
    const { listener } = configuredSession(shownFrom('socks5', join))
    const answers: boolean[] = []
    for (let time = 0; time < 2; time += 1) {
      listener({ url: 'https://good.example/', resourceType: 'mainFrame' }, ({ cancel }) => { answers.push(cancel) })
      await flush()
    }
    expect(answers).toEqual([true, false])
  })
})
