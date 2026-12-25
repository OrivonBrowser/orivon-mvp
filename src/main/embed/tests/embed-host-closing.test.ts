// The host closes a shown page that should no longer be there: one that committed past the gate, and a local page whose listener is gone.
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', async () => (await import('./embed-host.test-helpers.js')).electronMock())
vi.mock('../../shell/page-dialogs.js', () => ({ watchPageDialogs: vi.fn() }))

const { installEmbedHost } = await import('../embed-host.js')
const { embedPartitionFor } = await import('../embed-guard.js')
const { fakeApp, fakeBroker, fakeEmbedder, fakeGuest, ORIGIN_A, ORIGIN_B, sessionsByPartition } = await import('./embed-host.test-helpers.js')
type FakeSession = import('./embed-host.test-helpers.js').FakeSession

describe('installEmbedHost -- what a shown page committed is judged too', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  it('closes a guest that committed a served document the grant does not show, and leaves the rest', () => {
    installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn(() => ({ release: vi.fn() })), ['https://site.example']), '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const guest = fakeGuest(5, sessionsByPartition.get(embedPartitionFor(ORIGIN_A)) as FakeSession)
    embedder.emit('did-attach-webview', {}, guest)
    const committed = guest.on.mock.calls.find(([name]) => name === 'did-frame-navigate')?.[1] as (event: unknown, url: string, code: number) => void

    committed({}, 'https://site.example/page', 200)
    committed({}, 'chrome-error://chromewebdata/', -1)
    committed({}, 'about:blank', -1)
    expect(guest.close).not.toHaveBeenCalled()
    committed({}, 'https://other.example/', 200)
    expect(guest.close).toHaveBeenCalledTimes(1)
  })
})

// ADR-0047: the listener check gates loads, so a page already showing would
// keep same-origin access to whatever binds the port after the app's
// listener is gone. The host closes it, the way a revoked grant does.
describe('installEmbedHost -- a shown local page does not outlive the app\'s listener', () => {
  const PATTERNS = ['*', 'http://*.localhost:8123']

  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  function setup (): { closed: (origin: string, port: number) => void, attachGuest: (id: number, origin: string, frames: ReadonlyArray<string | { url: string, origin: string }>) => ReturnType<typeof fakeGuest> } {
    let closed: (origin: string, port: number) => void = () => {}
    const broker = fakeBroker(new Set([ORIGIN_A, ORIGIN_B]), vi.fn(() => ({ release: vi.fn() })), PATTERNS, () => true, (listener) => { closed = listener; return () => {} })
    installEmbedHost(broker, '/preload/embed.js')
    return {
      closed: (origin, port) => { closed(origin, port) },
      attachGuest: (id, origin, frames) => {
        const embedder = fakeEmbedder(`${origin}/tab`)
        fakeApp.emit('web-contents-created', {}, embedder)
        embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
        const session = sessionsByPartition.get(embedPartitionFor(origin))
        if (session === undefined) throw new Error('no session was configured')
        const guest = fakeGuest(id, session, frames)
        embedder.emit('did-attach-webview', {}, guest)
        return guest
      }
    }
  }

  it('closes a guest showing a page under the pattern on that port, and only that guest', () => {
    const { closed, attachGuest } = setup()
    const local = attachGuest(1, ORIGIN_A, ['http://a.localhost:8123/'])
    const ordinary = attachGuest(2, ORIGIN_A, ['https://example.com/'])
    const otherPort = attachGuest(3, ORIGIN_A, ['http://a.localhost:8124/'])
    closed(ORIGIN_A, 8123)
    expect(local.close).toHaveBeenCalledTimes(1)
    expect(ordinary.close).not.toHaveBeenCalled()
    expect(otherPort.close).not.toHaveBeenCalled()
  })

  it('closes a guest that shows the local page only in a frame inside its top page', () => {
    const { closed, attachGuest } = setup()
    const guest = attachGuest(1, ORIGIN_A, ['https://example.com/', 'http://b.localhost:8123/frame'])
    closed(ORIGIN_A, 8123)
    expect(guest.close).toHaveBeenCalledTimes(1)
  })

  it('closes a guest whose page moved to an address of no site but still has the local page\'s origin', () => {
    const { closed, attachGuest } = setup()
    const blank = attachGuest(1, ORIGIN_A, [{ url: 'about:blank', origin: 'http://a.localhost:8123' }])
    const opaque = attachGuest(2, ORIGIN_A, [{ url: 'about:blank', origin: 'null' }])
    closed(ORIGIN_A, 8123)
    expect(blank.close).toHaveBeenCalledTimes(1)
    expect(opaque.close).not.toHaveBeenCalled()
  })

  it('leaves another app\'s guests alone, whatever they show', () => {
    const { closed, attachGuest } = setup()
    const theirs = attachGuest(1, ORIGIN_B, ['http://a.localhost:8123/'])
    closed(ORIGIN_A, 8123)
    expect(theirs.close).not.toHaveBeenCalled()
  })

  it('skips a guest already destroyed, and a guest whose frames cannot be read', () => {
    const { closed, attachGuest } = setup()
    const destroyed = attachGuest(1, ORIGIN_A, ['http://a.localhost:8123/'])
    destroyed.isDestroyed = () => true
    const unreadable = attachGuest(2, ORIGIN_A, [])
    Object.defineProperty(unreadable, 'mainFrame', { get: () => { throw new Error('Render frame was disposed') } })
    expect(() => { closed(ORIGIN_A, 8123) }).not.toThrow()
    expect(destroyed.close).not.toHaveBeenCalled()
  })
})
