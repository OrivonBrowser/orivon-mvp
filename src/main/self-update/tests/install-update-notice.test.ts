import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RETRY_MS } from '../../os/install-default-browser-ask.js'
import { installUpdateNotice } from '../install-update-notice.js'
import type { UpdateNotice, UpdateOffer } from '../update-notice.js'

const PENDING: UpdateOffer = { current: '0.0.11', latest: 'v0.0.12', url: 'https://example.invalid/', pending: true }

function fakeAuto () {
  return { view: () => ({ state: 'idle' }), onChange: () => () => {}, tryAsk: vi.fn(async () => {}), switchedOff: vi.fn(async () => {}), stop: () => {}, run: vi.fn(async () => {}) }
}

function installed (over: { tryAsk: () => Promise<void>, kiosk?: boolean }) {
  let offer: UpdateOffer | null = PENDING
  let listener: (offer: UpdateOffer | null) => void = () => {}
  const tryAsk = vi.fn(over.tryAsk)
  const notice = {
    offer: () => offer,
    tryAsk,
    runScheduled: vi.fn(async () => {}),
    onChange: (next: (offer: UpdateOffer | null) => void) => { listener = next; return () => {} },
    auto: fakeAuto()
  } as unknown as UpdateNotice
  const services = { browserUpdate: notice, kiosk: over.kiosk === true, settings: { get: () => true, onChange: () => () => {} } }
  installUpdateNotice.install({ once: () => {} } as never, services as never, {} as never, { isPrivate: false } as never)
  return {
    tryAsk,
    changeTo: (next: UpdateOffer | null) => { offer = next; listener(next) }
  }
}

describe('the update notice installer', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('retries the question while a release waits, and a retry that rejects is logged instead of ending the browser', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const r = installed({ tryAsk: async () => { throw new Error('Object has been destroyed') } })
    r.changeTo(PENDING)
    await vi.advanceTimersByTimeAsync(2 * RETRY_MS)
    expect(r.tryAsk).toHaveBeenCalledTimes(2)
    expect(logged).toHaveBeenCalledWith('[self-update] the question failed:', expect.any(Error))
  })

  it('stops retrying once the release is told, and never retries in a kiosk', async () => {
    const r = installed({ tryAsk: async () => {} })
    r.changeTo(PENDING)
    await vi.advanceTimersByTimeAsync(RETRY_MS)
    expect(r.tryAsk).toHaveBeenCalledTimes(1)
    r.changeTo({ ...PENDING, pending: false })
    await vi.advanceTimersByTimeAsync(3 * RETRY_MS)
    expect(r.tryAsk).toHaveBeenCalledTimes(1)

    const kiosk = installed({ tryAsk: async () => {}, kiosk: true })
    kiosk.changeTo(PENDING)
    await vi.advanceTimersByTimeAsync(3 * RETRY_MS)
    expect(kiosk.tryAsk).not.toHaveBeenCalled()
  })
})

describe('the automatic update\'s wiring', () => {
  const settings = (values: Record<string, boolean>) => {
    const listeners: Array<(change: { key: string }) => void> = []
    return {
      get: (key: string) => values[key] ?? true,
      onChange: (next: (change: { key: string }) => void) => { listeners.push(next); return () => {} },
      set: (key: string, value: boolean) => { values[key] = value; for (const listener of listeners) listener({ key }) }
    }
  }

  const wire = (values: Record<string, boolean> = {}) => {
    const auto = fakeAuto()
    const store = settings(values)
    const notice = { offer: () => null, tryAsk: async () => {}, runScheduled: async () => {}, onChange: () => () => {}, auto }
    const services = { browserUpdate: notice as unknown as UpdateNotice, kiosk: false, settings: store }
    const context = [{ once: () => {} } as never, services as never, {} as never, { isPrivate: false } as never] as const
    installUpdateNotice.install(...context)
    installUpdateNotice.afterStart?.(...context)
    return { auto, store }
  }

  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })

  it('runs once the browser is up, then hourly and when a setting is switched on', async () => {
    vi.stubEnv('ORIVON_UPDATE_CHECK', '')
    const { auto, store } = wire({ 'updates.install': false })
    expect(auto.run).not.toHaveBeenCalled()
    store.set('updates.install', true)
    await vi.advanceTimersByTimeAsync(0)
    expect(auto.run).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(60 * 60_000)
    expect(auto.run).toHaveBeenCalledTimes(2)
  })

  it('forgets what it made ready when either setting is switched off', () => {
    const first = wire()
    first.store.set('updates.install', false)
    expect(first.auto.switchedOff).toHaveBeenCalledTimes(1)
    const second = wire()
    second.store.set('updates.check', false)
    expect(second.auto.switchedOff).toHaveBeenCalledTimes(1)
  })

  it('never runs in a launch that forced the checks off', async () => {
    vi.stubEnv('ORIVON_UPDATE_CHECK', 'off')
    const { auto } = wire()
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000)
    expect(auto.run).not.toHaveBeenCalled()
  })
})
