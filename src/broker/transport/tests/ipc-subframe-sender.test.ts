// No call of the control channel has a subframe as its sender. `page-leaving.ts` keys a call's document on the tab, and ends it on the main frame's own
// events, which is right only while every call that reaches `documentOf` was sent by the tab's top frame. This is that fact, pinned for every method the
// channel has: a frame that is not the top frame of its WebContents is refused before anything is begun, held or dispatched, and a call is held to a
// document only once its sender is the top frame. The preload that sends the calls does not run in a subframe either (`src/preload/tests/frame-gate.test.ts`,
// `src/main/shell/tests/tab-web-preferences.test.ts`); this covers a renderer that sends them without it.
import { describe, expect, it, vi } from 'vitest'
import type { ControlMethod } from '../control-methods.js'
import { isControlMethod } from '../control-methods.js'
import { handleControlRequest } from '../ipc.js'
import type { ControlEvent, PortDeliveryFrame } from '../relay/port-transport.js'
import { APP, DEFAULT_SESSION, envelope, stubBroker } from './ipc.test-helpers.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { FakeTab } from './page-sender.js'

/** Every method of the channel. A method added to `ControlMethod` fails to compile here until it is listed, so none escapes the sweep below. */
const EVERY_METHOD: Readonly<Record<ControlMethod, true>> = {
  'app.manifest': true, 'app.grants': true, 'app.requestGrant': true, 'app.nextOpenUrl': true, 'app.requestSchemeHandler': true, 'app.isSchemeHandler': true,
  'app.clientId': true, 'app.setProgress': true, 'app.setBadge': true, 'app.openDevTools': true,
  'fs.readFile': true, 'fs.writeFile': true, 'fs.mkdir': true, 'fs.readdir': true, 'fs.stat': true, 'fs.rm': true, 'fs.rename': true,
  'fs.rmdir': true, 'fs.utimes': true, 'fs.chmod': true, 'fs.dirRmdir': true,
  'fs.open': true, 'fs.read': true, 'fs.write': true, 'fs.fstat': true, 'fs.truncate': true, 'fs.sync': true, 'fs.close': true,
  'fs.userSelected': true,
  'fs.dirReaddir': true, 'fs.dirStat': true, 'fs.dirMkdir': true, 'fs.dirRm': true, 'fs.dirRename': true,
  'fs.dirReadFile': true, 'fs.dirWriteFile': true, 'fs.dirOpen': true, 'fs.dirWatch': true, 'fs.watchNext': true,
  'id.publicKey': true, 'id.sign': true,
  'net.connect': true, 'net.connectSecure': true, 'net.udpBind': true, 'net.listen': true, 'net.listenSecure': true, 'net.close': true,
  'net.setNoDelay': true, 'net.setKeepAlive': true, 'net.lookup': true, 'net.resolve': true, 'net.localAddresses': true, 'net.cancel': true,
  'net.udpJoinGroup': true, 'net.udpLeaveGroup': true, 'net.udpMulticastInterface': true, 'net.udpMulticastLoopback': true,
  'fetch.open': true,
  'web.openContext': true, 'web.evaluate': true, 'web.close': true, 'web.awaitClose': true, 'web.setEmbedScript': true,
  'secrets.available': true, 'secrets.encrypt': true, 'secrets.decrypt': true,
  'trust.websiteScore': true, 'trust.mark': true,
  'use.request': true, 'use.call': true, 'use.stream': true, 'use.next': true, 'use.cancel': true,
  'pay.request': true, 'pay.status': true,
  'integrations.installed': true, 'integrations.install': true,
  'bare.run': true, 'bare.paths': true, 'bare.close': true, 'bare.kill': true, 'bare.awaitExit': true,
  'door.request': true, 'door.wait': true
}
const METHODS = Object.keys(EVERY_METHOD) as ControlMethod[]

const EXTENSION = `chrome-extension://${'p'.repeat(32)}`

function frame (origin: string, path: string): PortDeliveryFrame {
  return { url: `${origin}${path}`, origin, postMessage: vi.fn() }
}

/** A tab whose top frame is at `origin`, and a call sent by `from`: the top frame itself, or a frame below it. */
function tabOf (origin: string, from: 'top' | 'below', below: string = origin): { readonly tab: FakeTab, readonly event: ControlEvent } {
  const top = frame(origin, '/index.html')
  const tab = new FakeTab(top)
  return { tab, event: { senderFrame: from === 'top' ? top : frame(below, '/frame.html'), sender: tab } }
}

/** What would accept anything it is asked about, so that nothing but the frame decides. */
const everyoneAttributed = (): boolean => true

function stubbed (calls: BrokerCall[]) {
  return stubBroker(calls, { manifest: async () => ({ orivonApiVersion: 0, id: APP, name: 'App', version: '1.0.0', entry: 'index.html', capabilities: {} }) })
}

describe('the sender of a control call is the top frame of its tab', () => {
  it('covers every method the channel has', () => {
    expect(METHODS.length).toBeGreaterThan(50)
    for (const method of METHODS) expect(isControlMethod(method), method).toBe(true)
  })

  it.each([
    ['at the origin of the page', APP],
    ['at another origin', 'https://elsewhere.example']
  ])('refuses a frame below the top frame, %s, for every method, and holds it to no document', async (_name, below) => {
    for (const method of METHODS) {
      const calls: BrokerCall[] = []
      const { tab, event } = tabOf(APP, 'below', below)
      const response = await handleControlRequest(
        stubbed(calls), event, envelope(method, undefined), undefined, undefined, undefined, undefined, everyoneAttributed
      )
      expect(response, method).toMatchObject({ ok: false, code: 'denied' })
      expect(calls, method).toEqual([])
      expect(tab.listenerCount('did-navigate'), `${method} was held to a document of the tab`).toBe(0)
    }
  })

  it('refuses a frame below the page of a running extension for every use call, and holds it to no document', async () => {
    for (const method of METHODS.filter((each) => each.startsWith('use.'))) {
      const calls: BrokerCall[] = []
      const { tab, event } = tabOf(EXTENSION, 'below')
      const response = await handleControlRequest(
        stubbed(calls), event, envelope(method, { codes: [] }), undefined, undefined, undefined, undefined, everyoneAttributed, undefined, () => true
      )
      expect(response, method).toMatchObject({ ok: false, code: 'denied' })
      expect(calls, method).toEqual([])
      expect(tab.listenerCount('did-navigate'), `${method} was held to a document of the tab`).toBe(0)
    }
  })

  it('refuses a frame that is gone, which has no origin to speak for', async () => {
    const calls: BrokerCall[] = []
    const { tab } = tabOf(APP, 'top')
    const response = await handleControlRequest(
      stubbed(calls), { senderFrame: null, sender: tab }, envelope('use.request', { codes: [] }), undefined, undefined, undefined, undefined, everyoneAttributed
    )
    expect(response).toMatchObject({ ok: false, code: 'denied' })
    expect(calls).toEqual([])
    expect(tab.listenerCount('did-navigate')).toBe(0)
  })

  it('does take the top frame\'s own call, and holds it to the document of its tab, so that the refusals above are the frame\'s and nothing else\'s', async () => {
    const calls: BrokerCall[] = []
    const { tab, event } = tabOf(APP, 'top')
    expect(tab.session).toBe(DEFAULT_SESSION)
    const response = await handleControlRequest(
      stubbed(calls), event, envelope('app.manifest', undefined), undefined, undefined, undefined, undefined, everyoneAttributed
    )
    expect(response).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
    expect(tab.listenerCount('did-navigate')).toBe(1)
  })
})
