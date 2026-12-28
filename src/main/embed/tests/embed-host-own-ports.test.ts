// The embedded-page session sets its own request listener, so the local-node port gate (a handler of the web-request owner) never runs there: the listener refuses a shown page's request
// to a loopback port Orivon holds itself, before it waits for anything or looks a host up.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { forgetSystemSettings, systemSettingsAre } from '../../route/tests/mirror-status.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'

beforeEach(() => { systemSettingsAre() })
afterEach(() => { forgetSystemSettings(); vi.restoreAllMocks() })

vi.mock('electron', async () => (await import('./embed-host.test-helpers.js')).electronMock())
vi.mock('../../shell/page-dialogs.js', () => ({ watchPageDialogs: vi.fn() }))

const { installEmbedHost } = await import('../embed-host.js')
const { fakeApp, fakeEmbedder, sessionsByPartition } = await import('./embed-host.test-helpers.js')
type FakeSession = import('./embed-host.test-helpers.js').FakeSession
const { holdNewSession } = await import('../../route/session-hold.js')
const { nodePort, loopbackPort } = await import('../../verifier/loopback-port.js')
const { seatIntegrationListenPorts, seatRouteFrontPorts } = await import('../../sessions/own-port-question.js')

const { setOwnNodePlace } = await import('../../sessions/own-node-place.js')

const ORIGIN = 'https://a.example'
const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

/** The listener the embed session was given, once a webview for `ORIGIN` is about to attach. */
function configuredSession (): { session: FakeSession, listener: (details: { url: string, resourceType: string }, callback: (response: { cancel: boolean }) => void) => void } {
  fakeApp.removeAllListeners()
  sessionsByPartition.clear()
  const broker = { embed: { originsSync: () => ['*'], holdsListenerSync: () => false, onListenerClosed: () => () => {}, scriptSync: () => undefined, attach: vi.fn(), setScript: async () => {} } } as unknown as Broker
  installEmbedHost(broker, '/preload/embed.js')
  const embedder = fakeEmbedder(`${ORIGIN}/tab`)
  fakeApp.emit('web-contents-created', {}, embedder)
  embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
  const [session] = sessionsByPartition.values()
  if (session === undefined) throw new Error('no session was configured')
  session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))
  return { session, listener: session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as never }
}

describe('the embedded-page session\'s own request listener and the ports Orivon holds', () => {
  it('cancels at once, with no wait and no lookup, a shown page\'s request to a node\'s, the verifier\'s, a route front\'s or an integration listener\'s port, at every name of this computer', async () => {
    const front = 41_021
    const listener = 41_022
    seatRouteFrontPorts((port) => port === front)
    seatIntegrationListenPorts(() => new Set([listener]))
    try {
      const { session, listener: onBeforeRequest } = configuredSession()
      // A session whose first proxy setting has not come: everything else waits, and this does not.
      holdNewSession(session as unknown as Session)
      const own = [nodePort('embed-test-node'), loopbackPort(), front, listener]
      for (const port of own) {
        for (const host of ['127.0.0.1', 'localhost', '[::1]', '0.0.0.0', 'localhost4']) {
          const url = `http://${host}:${String(port)}/`
          const callback = vi.fn()
          onBeforeRequest({ url, resourceType: 'xhr' }, callback)
          expect(callback, url).toHaveBeenCalledExactlyOnceWith({ cancel: true })
        }
      }
      await flush()
      expect(session.resolveHost).not.toHaveBeenCalled()
    } finally {
      seatRouteFrontPorts(() => false)
      seatIntegrationListenPorts(() => new Set())
    }
  })

  it('goes on as before for a request that names no port of Orivon\'s: a site waits for the session\'s first setting and is looked up', async () => {
    seatRouteFrontPorts((port) => port === 41_023)
    try {
      const { session, listener } = configuredSession()
      holdNewSession(session as unknown as Session)
      for (const url of ['https://good.example/', 'https://good.example:41023/', 'http://10.0.0.1:41023/']) {
        const callback = vi.fn()
        listener({ url, resourceType: 'xhr' }, callback)
        await flush()
        expect(callback, url).not.toHaveBeenCalled()
      }
    } finally {
      seatRouteFrontPorts(() => false)
    }
  })

  it('cancels a request to a front when the question about the fronts cannot be answered', () => {
    seatRouteFrontPorts(() => { throw new Error('the route controller is not there') })
    try {
      const { listener } = configuredSession()
      const callback = vi.fn()
      listener({ url: 'http://127.0.0.1:41024/', resourceType: 'xhr' }, callback)
      expect(callback).toHaveBeenCalledExactlyOnceWith({ cancel: true })
    } finally {
      seatRouteFrontPorts(() => false)
    }
  })
})

describe('the embedded-page session\'s own request listener and the node the person named', () => {
  it('cancels a request to a name that leads to that node, or to an integration\'s listener, by what this session resolves it to', async () => {
    setOwnNodePlace({ host: '127.0.0.1', port: 1633 })
    seatIntegrationListenPorts(() => new Set([41_025]))
    try {
      const { session, listener: onBeforeRequest } = configuredSession()
      session.resolveHost.mockImplementation(async (host: string) => ({ endpoints: [{ address: host === 'here.example' ? '127.0.0.1' : '93.184.216.34', family: 'ipv4' }] }))
      const answers: Record<string, boolean> = {}
      for (const url of ['http://here.example:1633/bzz/x', 'http://here.example:41025/', 'http://there.example:1633/', 'http://there.example:41025/', 'http://here.example:3000/']) {
        answers[url] = await new Promise((resolve) => { onBeforeRequest({ url, resourceType: 'image' }, ({ cancel }) => { resolve(cancel) }) })
      }
      expect(answers).toEqual({ 'http://here.example:1633/bzz/x': true, 'http://here.example:41025/': true, 'http://there.example:1633/': false, 'http://there.example:41025/': false, 'http://here.example:3000/': false })
    } finally {
      setOwnNodePlace(undefined)
      seatIntegrationListenPorts(() => new Set())
    }
  })

  it('cancels a shown page\'s request to that node\'s port on this computer, and lets another port through', async () => {
    setOwnNodePlace({ host: '127.0.0.1', port: 1633 })
    try {
      const { listener: onBeforeRequest } = configuredSession()
      for (const url of ['http://127.0.0.1:1633/bzz/x', 'ws://localhost:1633/', 'http://[::1]:1633/']) {
        const callback = vi.fn()
        onBeforeRequest({ url, resourceType: 'image' }, callback)
        expect(callback, url).toHaveBeenCalledExactlyOnceWith({ cancel: true })
      }
      const other = vi.fn()
      onBeforeRequest({ url: 'https://example.com/a.png', resourceType: 'image' }, other)
      await vi.waitFor(() => { expect(other).toHaveBeenCalledExactlyOnceWith({ cancel: false }) })
    } finally {
      setOwnNodePlace(undefined)
    }
  })
})
