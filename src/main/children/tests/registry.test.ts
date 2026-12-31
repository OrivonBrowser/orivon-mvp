import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { ControlEvent } from '../../../broker/transport/relay/port-transport.js'
import type { ChildHost, ChildHostPool } from '../child-host.js'
import { createPageTracker, type PageTracker } from '../page-tracker.js'

/** registry.ts's own `new MessageChannelMain()` -- a fake pair distinguishable by identity, so a
 * test can assert exactly which port went where. */
class FakeMessageChannelMain {
  readonly port1 = { name: 'port1' }
  readonly port2 = { name: 'port2' }
}

vi.mock('electron', () => ({ MessageChannelMain: FakeMessageChannelMain }))

const { createChildHostRegistry } = await import('../registry.js')
const { CHILD_HOST_PORT_CHANNEL } = await import('../../channels.js')

const APP_ORIGIN = 'https://app.example'

function fakeBroker (registered: ReadonlySet<string>): Broker {
  return { app: { isRegisteredSync: (origin: string) => registered.has(origin) } } as unknown as Broker
}

interface FakeFrame { origin: string | undefined, url: string, postMessage: ReturnType<typeof vi.fn> }

function fakeFrame (origin: string | null): FakeFrame {
  return { origin: origin ?? undefined, url: origin === null ? '' : `${origin}/page`, postMessage: vi.fn() }
}

function event (frame: FakeFrame | null): ControlEvent {
  const sender = { mainFrame: frame, session: {}, reload: () => {}, isDestroyed: () => false }
  return { senderFrame: frame as unknown as ControlEvent['senderFrame'], sender: sender as unknown as ControlEvent['sender'] }
}

interface FakeHost { origin: string, postPagePort: ReturnType<typeof vi.fn> }

function fakePool (host: FakeHost): ChildHostPool & { getOrCreate: ReturnType<typeof vi.fn> } {
  return {
    getOrCreate: vi.fn(async () => host as unknown as ChildHost),
    close: vi.fn(async () => {}),
    closeAll: vi.fn(async () => {})
  } as unknown as ChildHostPool & { getOrCreate: ReturnType<typeof vi.fn> }
}

function fakeTracker (): PageTracker & { onceEmpty: ReturnType<typeof vi.fn> } {
  return {
    countAt: () => 1,
    recordPageOpened: vi.fn(),
    recordPageClosed: vi.fn(),
    onceEmpty: vi.fn(() => () => {})
  } as unknown as PageTracker & { onceEmpty: ReturnType<typeof vi.fn> }
}

describe('createChildHostRegistry.connect', () => {
  let host: FakeHost

  beforeEach(() => {
    host = { origin: APP_ORIGIN, postPagePort: vi.fn() }
  })

  it('refuses a frame with no derivable origin -- never reaches the pool', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())

    await registry.connect(event(null))

    expect(pool.getOrCreate).not.toHaveBeenCalled()
  })

  it('refuses a document that committed its origin outside the session it belongs in, as the broker does', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker(), () => () => false)
    const frame = fakeFrame(APP_ORIGIN)

    await registry.connect(event(frame))

    expect(pool.getOrCreate).not.toHaveBeenCalled()
    // Answered with no port, so the page's start fails instead of waiting for ever.
    expect(frame.postMessage).toHaveBeenCalledWith(CHILD_HOST_PORT_CHANNEL, null)
  })

  it('connects a document attributed to its origin\'s session', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker(), () => () => true)

    await registry.connect(event(fakeFrame(APP_ORIGIN)))

    expect(pool.getOrCreate).toHaveBeenCalledWith(APP_ORIGIN, 'own')
  })

  it('refuses a frame whose origin is not a registered app', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set()), pool, fakeTracker())
    const frame = fakeFrame(APP_ORIGIN)

    await registry.connect(event(frame))

    expect(pool.getOrCreate).not.toHaveBeenCalled()
    expect(host.postPagePort).not.toHaveBeenCalled()
    expect(frame.postMessage).toHaveBeenCalledWith(CHILD_HOST_PORT_CHANNEL, null)
  })

  it('connects a registered app: the host gets one port, the frame the other', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())
    const frame = fakeFrame(APP_ORIGIN)

    await registry.connect(event(frame))

    expect(host.postPagePort).toHaveBeenCalledWith({ name: 'port1' })
    expect(frame.postMessage).toHaveBeenCalledWith(CHILD_HOST_PORT_CHANNEL, null, [{ name: 'port2' }])
  })

  it('re-derives the origin before delivering the port, and abandons the whole connection if the frame navigated away meanwhile', async () => {
    const frame = fakeFrame(APP_ORIGIN)
    const pool = {
      getOrCreate: vi.fn(async (origin: string) => {
        // The frame changes origin while the host is still being built.
        frame.origin = 'https://elsewhere.example'
        frame.url = 'https://elsewhere.example/page'
        return { origin, postPagePort: host.postPagePort } as unknown as ChildHost
      }),
      close: vi.fn(async () => {}),
      closeAll: vi.fn(async () => {})
    } as unknown as ChildHostPool
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())

    await registry.connect(event(frame))

    // Neither end is created: a port the host holds with nobody ever able to
    // reach the other end is exactly the dangling state to avoid.
    expect(host.postPagePort).not.toHaveBeenCalled()
    expect(frame.postMessage).not.toHaveBeenCalled()
  })

  it('subscribes the tracker at most once per origin across concurrent connects', async () => {
    const pool = fakePool(host)
    const tracker = fakeTracker()
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, tracker)

    await Promise.all([
      registry.connect(event(fakeFrame(APP_ORIGIN))),
      registry.connect(event(fakeFrame(APP_ORIGIN)))
    ])

    expect(tracker.onceEmpty).toHaveBeenCalledOnce()
  })

  it('still watches a key whose pages were not counted yet at its first connect', async () => {
    const pool = fakePool(host)
    const tracker = createPageTracker()
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, tracker)

    await registry.connect(event(fakeFrame(APP_ORIGIN)))
    tracker.recordPageOpened(APP_ORIGIN)
    await registry.connect(event(fakeFrame(APP_ORIGIN)))
    tracker.recordPageClosed(APP_ORIGIN)

    expect(pool.close).toHaveBeenCalledWith(APP_ORIGIN, 'own')
  })

  it('closeAll closes every open host', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())

    await registry.closeAll()

    expect(pool.closeAll).toHaveBeenCalledOnce()
  })

  it('F6: a second concurrent connect from the SAME frame while one is already in flight never reaches the pool a second time', async () => {
    let resolveBuild: (() => void) | undefined
    const pool = {
      getOrCreate: vi.fn(async () => {
        await new Promise<void>((resolve) => { resolveBuild = resolve })
        return host as unknown as ChildHost
      }),
      close: vi.fn(async () => {}),
      closeAll: vi.fn(async () => {})
    } as unknown as ChildHostPool
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())
    const frame = fakeFrame(APP_ORIGIN)

    const first = registry.connect(event(frame))
    const second = registry.connect(event(frame)) // same frame object, still in flight
    resolveBuild?.()
    await Promise.all([first, second])

    expect(pool.getOrCreate).toHaveBeenCalledOnce()
    expect(frame.postMessage).toHaveBeenCalledOnce()
  })

  it('says of a frame whether its connect is still to be answered', async () => {
    let built!: (host: ChildHost) => void
    const pool = fakePool(host)
    pool.getOrCreate.mockImplementation(async () => await new Promise((resolve) => { built = resolve }))
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())
    const [asks, other] = [event(fakeFrame(APP_ORIGIN)), event(fakeFrame(APP_ORIGIN))]
    const connected = registry.connect(asks)
    expect([registry.answers(asks), registry.answers(other)]).toEqual([true, false])
    built(host as unknown as ChildHost)
    await connected
    expect(registry.answers(asks)).toBe(false)
  })

  it('F6: a LATER connect from the same frame, once the first has settled, is not permanently refused (F5\'s own reconnect-after-crash needs this)', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())
    const frame = fakeFrame(APP_ORIGIN)

    await registry.connect(event(frame))
    await registry.connect(event(frame))

    expect(pool.getOrCreate).toHaveBeenCalledTimes(2)
    expect(frame.postMessage).toHaveBeenCalledTimes(2)
  })

  it('F2/F5: an origin no longer registered has its host closed rather than left running unreachable', async () => {
    const pool = fakePool(host)
    const registry = createChildHostRegistry(() => fakeBroker(new Set()), pool, fakeTracker())

    await registry.connect(event(fakeFrame(APP_ORIGIN)))

    expect(pool.close).toHaveBeenCalledWith(APP_ORIGIN)
  })

  it('F5: a connect that fails is logged upstream, never left to become an uncaught rejection -- and does not permanently block the frame', async () => {
    const pool = {
      getOrCreate: vi.fn(async () => { throw new Error('host build failed') }),
      close: vi.fn(async () => {}),
      closeAll: vi.fn(async () => {})
    } as unknown as ChildHostPool
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker())
    const frame = fakeFrame(APP_ORIGIN)

    await expect(registry.connect(event(frame))).rejects.toThrow('host build failed')
    expect(frame.postMessage).toHaveBeenCalledWith(CHILD_HOST_PORT_CHANNEL, null)
    // The failure did not strand the frame: a retry is not refused as a
    // duplicate in-flight connect.
    await expect(registry.connect(event(frame))).rejects.toThrow('host build failed')
    expect(pool.getOrCreate).toHaveBeenCalledTimes(2)
  })

  it('asks for the host of the way its page leaves by, and ends it with the last page that leaves that way', async () => {
    const pool = fakePool(host)
    const tracker = fakeTracker()
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, tracker, () => undefined, () => 'nym')

    await registry.connect(event(fakeFrame(APP_ORIGIN)))

    expect(pool.getOrCreate).toHaveBeenCalledWith(APP_ORIGIN, 'nym')
    const [pages, empty] = tracker.onceEmpty.mock.calls[0] as [string, () => void]
    expect(pages).toBe(`nym ${APP_ORIGIN}`)
    empty()
    expect(pool.close).toHaveBeenCalledWith(APP_ORIGIN, 'nym')
  })

  it('gives a page whose way cannot be told no host, and answers it', async () => {
    const pool = fakePool(host)
    const frame = fakeFrame(APP_ORIGIN)
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), pool, fakeTracker(), () => undefined, () => 'unknown')

    await registry.connect(event(frame))

    expect(pool.getOrCreate).not.toHaveBeenCalled()
    expect(frame.postMessage).toHaveBeenCalledWith(CHILD_HOST_PORT_CHANNEL, null)
  })
})

describe('the way a page is counted under', () => {
  it('is set to the way its children leave before their end is watched', async () => {
    const order: string[] = []
    const tracker = fakeTracker()
    tracker.onceEmpty.mockImplementation((key: string) => { order.push(`watch ${key}`); return () => {} })
    const registry = createChildHostRegistry(() => fakeBroker(new Set([APP_ORIGIN])), fakePool({ origin: APP_ORIGIN, postPagePort: vi.fn() }), tracker, () => undefined, () => 'nym', (_sender, origin, way) => { order.push(`count ${origin} ${way}`) })

    await registry.connect(event(fakeFrame(APP_ORIGIN)))

    expect(order).toEqual([`count ${APP_ORIGIN} nym`, `watch nym ${APP_ORIGIN}`])
  })
})
