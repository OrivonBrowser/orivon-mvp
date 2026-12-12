import { describe, expect, it, vi } from 'vitest'
import type { RouterMapping } from '../../../contracts/index.js'
import type { PortMapper } from '../port-mapper.js'
import { createHostRouter, MAX_PORTS } from '../router-ports.js'

/** A mapper that answers what it is told and records the ports it was asked for and let go of. */
function fakeMapper (answer: RouterMapping | 'never', log: string[]): PortMapper {
  let current: RouterMapping = { state: 'off' }
  return {
    open: async (port) => {
      log.push(`open ${String(port)}`)
      current = { state: 'searching' }
      if (answer === 'never') return await new Promise<RouterMapping>(() => {})
      current = answer.state === 'mapped' ? { state: 'mapped', port } : answer
      return current
    },
    close: async () => { log.push('close'); current = { state: 'off' } },
    state: () => current,
    onChange: () => () => {}
  }
}

function rig (options: { answer?: RouterMapping | 'never', patterns?: readonly string[] | undefined, runs?: boolean, answerMs?: number } = {}) {
  const log: string[] = []
  const state = { patterns: 'patterns' in options ? options.patterns : ['49152-65151'] as readonly string[] | undefined, runs: options.runs ?? true }
  const router = createHostRouter({
    patterns: async () => state.patterns,
    makeMapper: () => fakeMapper(options.answer ?? { state: 'mapped', port: 0 }, log),
    runs: () => state.runs,
    ...(options.answerMs === undefined ? {} : { answerMs: options.answerMs })
  })
  return { router, log, state }
}

describe('a host asks its router for a port', () => {
  it('opens a port a held pattern covers and answers the router\'s word', async () => {
    const { router, log } = rig()
    await expect(router.open(50_000)).resolves.toEqual({ state: 'mapped', port: 50_000 })
    expect(log).toEqual(['open 50000'])
    expect(router.held()).toEqual([50_000])
  })

  it('refuses with denied what no held pattern covers, whatever the reason, and asks no router', async () => {
    const none = rig({ patterns: undefined })
    await expect(none.router.open(50_000)).rejects.toMatchObject({ code: 'denied' })
    const outside = rig({ patterns: ['49152-49200'] })
    await expect(outside.router.open(50_000)).rejects.toMatchObject({ code: 'denied' })
    const off = rig({ runs: false })
    await expect(off.router.open(50_000)).rejects.toMatchObject({ code: 'denied' })
    const privileged = rig({ patterns: ['80'] })
    await expect(privileged.router.open(80)).rejects.toMatchObject({ code: 'invalid' })
    for (const each of [none, outside, off, privileged]) expect(each.log).toEqual([])
  })

  it('refuses a port that is no whole number from 1024 to 65535 as invalid', async () => {
    const { router, log } = rig()
    for (const port of [0, 1023, 65_536, 1.5, NaN, '50000' as unknown as number]) await expect(router.open(port)).rejects.toMatchObject({ code: 'invalid' })
    expect(log).toEqual([])
  })

  it('answers a port already open with the present answer and asks again for nothing', async () => {
    const { router, log } = rig()
    await router.open(50_000)
    await expect(router.open(50_000)).resolves.toEqual({ state: 'mapped', port: 50_000 })
    expect(log).toEqual(['open 50000'])
  })

  it('asks again after a router that did not map, since it holds nothing', async () => {
    const { router, log } = rig({ answer: { state: 'none' } })
    await expect(router.open(50_000)).resolves.toEqual({ state: 'none' })
    expect(router.held()).toEqual([])
    await router.open(50_000)
    expect(log.filter((line) => line.startsWith('open'))).toHaveLength(2)
  })

  it('holds several ports at once, each with its own mapper, up to a limit', async () => {
    const { router } = rig()
    for (let port = 50_000; port < 50_000 + MAX_PORTS; port++) await router.open(port)
    expect(router.held()).toHaveLength(MAX_PORTS)
    await expect(router.open(51_000)).rejects.toMatchObject({ code: 'limit' })
  })

  it('answers searching when the router has not said within the time it is given', async () => {
    vi.useFakeTimers()
    try {
      const { router } = rig({ answer: 'never', answerMs: 15_000 })
      const asked = router.open(50_000)
      await vi.advanceTimersByTimeAsync(15_000)
      await expect(asked).resolves.toEqual({ state: 'searching' })
      expect(router.held()).toEqual([50_000])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a router port is let go', () => {
  it('on close, and closing a port that is not open resolves', async () => {
    const { router, log } = rig()
    await router.open(50_000)
    await router.close(50_000)
    await router.close(50_001)
    expect(router.held()).toEqual([])
    expect(log).toEqual(['open 50000', 'close'])
  })

  it('when the grant no longer covers it, and only then', async () => {
    const { router, state } = rig({ patterns: ['49152-65151'] })
    await router.open(50_000)
    await router.open(60_000)
    state.patterns = ['50000']
    await router.recheck()
    expect(router.held()).toEqual([50_000])
    state.patterns = undefined
    await router.recheck()
    expect(router.held()).toEqual([])
  })

  it('when the integration is switched off', async () => {
    const { router, state } = rig()
    await router.open(50_000)
    state.runs = false
    await router.recheck()
    expect(router.held()).toEqual([])
  })

  it('when the host ends, which refuses every later ask', async () => {
    const { router, log } = rig()
    await router.open(50_000)
    await router.open(50_001)
    await router.closeAll()
    expect(router.held()).toEqual([])
    expect(log.filter((line) => line === 'close')).toHaveLength(2)
    await expect(router.open(50_000)).rejects.toMatchObject({ code: 'denied' })
  })

  it('and a router asked while the host ends is told to let go of what it mapped', async () => {
    const log: string[] = []
    let finish: (state: RouterMapping) => void = () => {}
    const router = createHostRouter({
      patterns: async () => ['49152-65151'],
      makeMapper: () => ({
        open: async () => await new Promise<RouterMapping>((resolve) => { finish = resolve }),
        close: async () => { log.push('close') },
        state: () => ({ state: 'searching' }),
        onChange: () => () => {}
      }),
      runs: () => true
    })
    const asked = router.open(50_000)
    await vi.waitFor(() => { expect(router.held()).toEqual([50_000]) })
    await router.closeAll()
    finish({ state: 'mapped', port: 50_000 })
    await expect(asked).resolves.toEqual({ state: 'off' })
    expect(log.length).toBeGreaterThanOrEqual(1)
    expect(router.held()).toEqual([])
  })
})

// A host that asks while the router searches can lose the right to the port before the router answers: the answer then belongs to a port the host no longer holds.
describe('a router that answers after the host lost the port', () => {
  /** A router whose search ends when the test says, and says what it is told. */
  function slowRig (patterns: { current: readonly string[] | undefined }) {
    const log: string[] = []
    let finish: (state: RouterMapping) => void = () => {}
    const router = createHostRouter({
      patterns: async () => patterns.current,
      makeMapper: () => ({
        open: async (port) => { log.push(`open ${String(port)}`); return await new Promise<RouterMapping>((resolve) => { finish = resolve }) },
        close: async () => { log.push('close') },
        state: () => ({ state: 'searching' }),
        onChange: () => () => {}
      }),
      runs: () => true
    })
    return { router, log, answer: (state: RouterMapping) => { finish(state) } }
  }

  it.each<[string, RouterMapping]>([['mapped', { state: 'mapped', port: 50_000 }], ['none', { state: 'none' }], ['not-public', { state: 'not-public' }]])(
    'answers off, and holds no port, when the grant was withdrawn while the router was asked and the router said %s', async (_word, said) => {
      const patterns = { current: ['49152-65151'] as readonly string[] | undefined }
      const { router, log, answer } = slowRig(patterns)
      const asked = router.open(50_000)
      await vi.waitFor(() => { expect(router.held()).toEqual([50_000]) })

      patterns.current = undefined
      await router.recheck()
      answer(said)

      await expect(asked).resolves.toEqual({ state: 'off' })
      expect(router.held()).toEqual([])
      expect(log[0]).toBe('open 50000')
      expect(log.slice(1)).toContain('close')
    })

  it('answers off when the integration closed the port while the router was asked', async () => {
    const { router, log, answer } = slowRig({ current: ['49152-65151'] })
    const asked = router.open(50_000)
    await vi.waitFor(() => { expect(router.held()).toEqual([50_000]) })

    await router.close(50_000)
    answer({ state: 'mapped', port: 50_000 })

    await expect(asked).resolves.toEqual({ state: 'off' })
    expect(router.held()).toEqual([])
    expect(log[0]).toBe('open 50000')
    expect(log.slice(1)).toContain('close')
  })

  it('still answers what the router said when the grant held the whole time', async () => {
    const { router, answer } = slowRig({ current: ['49152-65151'] })
    const asked = router.open(50_000)
    await vi.waitFor(() => { expect(router.held()).toEqual([50_000]) })

    answer({ state: 'mapped', port: 50_000 })

    await expect(asked).resolves.toEqual({ state: 'mapped', port: 50_000 })
    expect(router.held()).toEqual([50_000])
  })
})
