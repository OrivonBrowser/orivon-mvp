import { afterEach, describe, expect, it, vi } from 'vitest'

const call = vi.fn(async (..._args: unknown[]) => true as unknown)
vi.mock('../control-call.js', () => ({ call, TIMEOUT_MS: { metadata: 1, grant: 2 } }))

const { appOpenDevTools, appSetBadge, newestOnly } = await import('../tab-marks.js')
const { installAppBadge } = await import('../../expose-app-badge.js')

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); call.mockClear() })

describe('newestOnly', () => {
  it('sends at once, then only the newest value, and settles every caller', async () => {
    vi.useFakeTimers()
    const sent: number[] = []
    const send = newestOnly<number>(async (value) => { sent.push(value) }, 250)
    const first = send(1)
    await vi.advanceTimersByTimeAsync(0)
    const rest = [send(2), send(3), send(4)]
    await vi.advanceTimersByTimeAsync(249)
    expect(sent).toEqual([1])
    await vi.advanceTimersByTimeAsync(1)
    await Promise.all([first, ...rest])
    expect(sent).toEqual([1, 4])
  })
})

describe('the calls', () => {
  it('open developer tools only while the page has a user activation', async () => {
    vi.stubGlobal('navigator', { userActivation: { isActive: false } })
    expect(await appOpenDevTools()).toBe(false)
    expect(call).not.toHaveBeenCalled()
    vi.stubGlobal('navigator', { userActivation: { isActive: true } })
    expect(await appOpenDevTools()).toBe(true)
    expect(call).toHaveBeenCalledWith('app.openDevTools', undefined, 2)
  })

  it('resolve a refused badge, which the page is never told of', async () => {
    call.mockRejectedValueOnce(new Error('denied'))
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(appSetBadge(2)).resolves.toBeUndefined()
    log.mockRestore()
  })
})

describe('the page\'s badge functions', () => {
  function installed (): { sent: unknown[], navigator: { setAppBadge: (contents?: unknown) => Promise<void>, clearAppBadge: () => Promise<void> } } {
    class Navigator {}
    vi.stubGlobal('Navigator', Navigator)
    const sent: unknown[] = []
    installAppBadge(async (value) => { sent.push(value) })
    return { sent, navigator: new Navigator() as never }
  }

  it('follow the standard: no argument is a dot, zero clears, a fraction is cut', async () => {
    const { sent, navigator } = installed()
    await navigator.setAppBadge()
    await navigator.setAppBadge(undefined)
    await navigator.setAppBadge(0)
    await navigator.setAppBadge(4.9)
    await navigator.setAppBadge('7')
    await navigator.clearAppBadge()
    expect(sent).toEqual(['dot', 'dot', null, 4, 7, null])
  })

  it('reject what `[EnforceRange] unsigned long long` refuses with a TypeError', async () => {
    const { sent, navigator } = installed()
    for (const bad of [-1, NaN, Infinity, 2 ** 53, 'x', 1n, Symbol('s')]) await expect(navigator.setAppBadge(bad)).rejects.toThrow(TypeError)
    expect(sent).toEqual([])
  })
})
