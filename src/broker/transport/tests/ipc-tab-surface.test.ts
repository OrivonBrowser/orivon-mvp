// The control channel's calls on the caller's own tab: the payload checks, and that only a registered app's own top
// frame reaches the shell's host. What the host does is src/main/tab-marks/tests/.
import { describe, expect, it, vi } from 'vitest'
import { handleControlRequest } from '../ipc.js'
import type { TabSurfaceHost } from '../tab-surface.js'
import { APP, envelope, frameFor, stubBroker, subframeFor } from './ipc.test-helpers.js'

const REGISTERED = { isRegisteredSync: () => true }

function setUp (): { tabSurface: TabSurfaceHost, ctx: { requestGrant: undefined, tabSurface: TabSurfaceHost } } {
  const tabSurface = { setProgress: vi.fn(), setBadge: vi.fn(), openDevTools: vi.fn(async () => true) }
  return { tabSurface, ctx: { requestGrant: undefined, tabSurface } }
}

const call = async (method: string, payload: unknown, ctx: unknown, event = frameFor(APP), app: object = REGISTERED): Promise<unknown> =>
  await handleControlRequest(stubBroker([], app), event, envelope(method, payload), undefined, undefined, ctx as never)

const CALLS: ReadonlyArray<[string, unknown]> = [['app.setProgress', { value: 0.5 }], ['app.setBadge', { value: 3 }], ['app.openDevTools', undefined]]

describe('the tab surface calls', () => {
  it('reach the host with the sending tab and the sender frame\'s origin', async () => {
    const { tabSurface, ctx } = setUp()
    for (const [method, payload] of CALLS) expect(await call(method, payload, ctx)).toMatchObject({ ok: true })
    expect(tabSurface.setProgress).toHaveBeenCalledWith(expect.anything(), APP, 0.5)
    expect(tabSurface.setBadge).toHaveBeenCalledWith(expect.anything(), APP, 3)
    expect(tabSurface.openDevTools).toHaveBeenCalledTimes(1)
  })

  it('are refused for an origin that is no registered app', async () => {
    const { tabSurface, ctx } = setUp()
    for (const [method, payload] of CALLS) expect(await call(method, payload, ctx, frameFor(APP), { isRegisteredSync: () => false })).toMatchObject({ ok: false, code: 'denied' })
    for (const spy of Object.values(tabSurface)) expect(spy).not.toHaveBeenCalled()
  })

  it('are refused for a frame that is not the tab\'s top document', async () => {
    const { tabSurface, ctx } = setUp()
    for (const [method, payload] of CALLS) expect(await call(method, payload, ctx, subframeFor(APP))).toMatchObject({ ok: false, code: 'denied' })
    for (const spy of Object.values(tabSurface)) expect(spy).not.toHaveBeenCalled()
  })

  it('refuse a value of the wrong shape as invalid', async () => {
    const { tabSurface, ctx } = setUp()
    for (const value of [undefined, -0.1, 1.1, NaN, Infinity, '0.5', 'idle', {}]) expect(await call('app.setProgress', { value }, ctx)).toMatchObject({ ok: false, code: 'invalid' })
    for (const value of [undefined, 0, -1, 1.5, NaN, 2 ** 53, '3', 'busy']) expect(await call('app.setBadge', { value }, ctx)).toMatchObject({ ok: false, code: 'invalid' })
    for (const payload of [undefined, null, 7]) expect(await call('app.setProgress', payload, ctx)).toMatchObject({ ok: false, code: 'invalid' })
    expect(tabSurface.setProgress).not.toHaveBeenCalled()
    expect(tabSurface.setBadge).not.toHaveBeenCalled()
  })

  it('fail internal when the shell never wired the host', async () => {
    expect(await call('app.setProgress', { value: null }, { requestGrant: undefined })).toMatchObject({ ok: false, code: 'internal' })
  })
})
