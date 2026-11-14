import { describe, expect, it, vi } from 'vitest'
import { CONFINED_BYPASS, createAppRequests } from '../app-requests.js'

type Config = Parameters<NonNullable<Parameters<typeof createAppRequests>[0]['setAppProxy']>>[0]
const COMPOSED: Config = { mode: 'pac_script', pacScript: 'data:application/x-ns-proxy-autoconfig;base64,AAAA' }

const BRIDGE: Config = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7100', proxyBypassRules: '<-loopback>' }

function setup (options: { composed?: () => Config | undefined, bridge?: () => Config | undefined, base?: Config, failing?: number, noSetter?: boolean } = {}) {
  const sets: Config[] = []
  let failing = options.failing ?? 0
  const requests = createAppRequests({
    ...(options.noSetter === true ? {} : { setAppProxy: async (config: Config) => { sets.push(config); if (failing > 0) { failing -= 1; throw new Error('no') } } }),
    frontPort: async () => 7000,
    routedBypass: '<-loopback>;localhost',
    unreachable: () => 'http://127.0.0.1:9',
    ...(options.composed === undefined ? {} : { composed: options.composed }),
    ...(options.bridge === undefined ? {} : { bridge: options.bridge }),
    ...(options.base === undefined ? {} : { base: options.base }),
    callMs: 1000
  })
  return { requests, sets }
}

describe('where the requests made with no session go', () => {
  it('to the system\'s proxy while the browser is not on a tunnel and no script is composed', async () => {
    const { requests, sets } = setup()
    await requests.point(false)
    expect(sets).toEqual([{ mode: 'system' }])
  })

  it('to the composed script while the mirror holds one, and back to the system\'s when it lets go', async () => {
    let composed: Config | undefined = COMPOSED
    const { requests, sets } = setup({ composed: () => composed })
    await requests.point(false)
    composed = undefined
    await requests.point(false)
    expect(sets).toEqual([COMPOSED, { mode: 'system' }])
  })

  it('to the proxy the start names, not the system\'s, while no script is composed, and to the composed script while one is held', async () => {
    const START: Config = { mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' }
    let composed: Config | undefined
    const { requests, sets } = setup({ composed: () => composed, base: START })
    await requests.point(false)
    composed = COMPOSED
    await requests.point(false)
    composed = undefined
    await requests.point(false)
    expect(sets).toEqual([START, COMPOSED, START])
    expect(sets.some((config) => config.mode === 'system')).toBe(false)
  })

  it('to the bridge while the sessions that follow the computer are on it, ahead of the proxy the start names and of the system\'s, and back when the bridge lets go', async () => {
    const START: Config = { mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' }
    let bridge: Config | undefined = BRIDGE
    const { requests, sets } = setup({ bridge: () => bridge, base: START })
    await requests.point(false)
    bridge = undefined
    await requests.point(false)
    expect(sets).toEqual([BRIDGE, START])
    const plain = setup({ bridge: () => BRIDGE })
    await plain.requests.point(false)
    expect(plain.sets).toEqual([BRIDGE])
    expect(plain.sets.some((config) => config.mode === 'system')).toBe(false)
  })

  it('to the shared front, not the bridge, while the whole browser is on a tunnel', async () => {
    const { requests, sets } = setup({ bridge: () => BRIDGE })
    await requests.point(true)
    expect(sets).toEqual([{ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7000', proxyBypassRules: '<-loopback>;localhost' }])
  })

  it('to the shared front while the start names a proxy and the whole browser is on a tunnel', async () => {
    const { requests, sets } = setup({ base: { mode: 'fixed_servers', proxyRules: '127.0.0.1:8080' } })
    await requests.point(true)
    expect(sets).toEqual([{ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7000', proxyBypassRules: '<-loopback>;localhost' }])
  })

  it('to the shared front while the whole browser is on a tunnel, whatever script is composed', async () => {
    const { requests, sets } = setup({ composed: () => COMPOSED })
    await requests.point(true)
    expect(sets).toEqual([{ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:7000', proxyBypassRules: '<-loopback>;localhost' }])
  })

  it('sets them again to what they were last set to, and to nothing when they never were', async () => {
    const { requests, sets } = setup({ composed: () => COMPOSED })
    await requests.resend()
    expect(sets).toEqual([])
    await requests.point(false)
    await requests.resend()
    expect(sets).toEqual([COMPOSED, COMPOSED])
    requests.stop()
    await requests.resend()
    expect(sets.at(-1)).toEqual({ mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:9', proxyBypassRules: CONFINED_BYPASS })
  })

  it('sets them again to the config issued last, while its set has not ended and when it ended late', async () => {
    const issued: Config[] = []
    const ends: Array<() => void> = []
    const requests = createAppRequests({
      setAppProxy: async (config: Config) => { issued.push(config); await new Promise<void>((resolve) => { ends.push(resolve) }) },
      frontPort: async () => 7000,
      routedBypass: '<-loopback>;localhost',
      unreachable: () => 'http://127.0.0.1:9',
      composed: () => COMPOSED,
      callMs: 1000
    })
    const pointing = requests.point(false)
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    const resending = requests.resend()
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    expect(issued).toEqual([COMPOSED, COMPOSED])
    ends.forEach((end) => { end() })
    await Promise.all([pointing, resending])
  })

  it('nowhere when the runtime offers no way to point them', async () => {
    const { requests } = setup({ noSetter: true })
    await requests.stop()
    await requests.point(false)
    await requests.point(true)
  })

  it('stop first, point after: a request fails until the point and none goes direct', async () => {
    const { requests, sets } = setup()
    requests.stop()
    await requests.point(true)
    expect(sets.map((config) => config.proxyRules)).toEqual(['http://127.0.0.1:9', 'http://127.0.0.1:7000'])
    expect(sets[0]?.proxyBypassRules).toBe(CONFINED_BYPASS)
  })

  it('stopped when the front cannot be had for a tunnel, and left where it was for the system\'s proxy', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { requests, sets } = setup({ failing: 1 })
    await requests.point(true)
    expect(sets.map((config) => config.proxyRules)).toEqual(['http://127.0.0.1:7000', 'http://127.0.0.1:9'])
    const again = setup({ failing: 1 })
    await again.requests.point(false)
    expect(again.sets).toEqual([{ mode: 'system' }])
    vi.restoreAllMocks()
  })
})
