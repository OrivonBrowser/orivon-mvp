// cachingProxyProbe -- T20's fail-closed check (security-model.md,
// docs/open-questions.md A263), tested here against a fake `resolveProxy`
// with no `electron` import: ./ipc.ts's own `afterReady` is the only place
// that wires the real `session.defaultSession.resolveProxy`.

import { describe, expect, it, vi } from 'vitest'
import { cachingProxyProbe } from '../proxy-probe.js'

const URL_A = 'https://api.example.com:443/'
const URL_B = 'https://other.example.com:443/'

describe('cachingProxyProbe', () => {
  it('answers false only for the exact literal DIRECT', async () => {
    const probe = cachingProxyProbe(async () => 'DIRECT')
    expect(await probe(URL_A)).toBe(false)
  })

  it('answers true for anything else a real resolveProxy can return', async () => {
    for (const answer of ['PROXY 127.0.0.1:8080', 'SOCKS5 127.0.0.1:9050', '', 'direct', 'PROXY 127.0.0.1:8080;DIRECT']) {
      const probe = cachingProxyProbe(async () => answer)
      expect(await probe(URL_A)).toBe(true)
    }
  })

  it('fails closed when resolveProxy rejects', async () => {
    const probe = cachingProxyProbe(async () => { throw new Error('no proxy service') })
    expect(await probe(URL_A)).toBe(true)
  })

  it('fails closed when resolveProxy never settles', async () => {
    vi.useFakeTimers()
    try {
      const probe = cachingProxyProbe(async () => await new Promise<string>(() => {}))
      const result = probe(URL_A)
      await vi.advanceTimersByTimeAsync(2_001)
      expect(await result).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('caches one URL\'s answer rather than asking resolveProxy again inside the TTL', async () => {
    const resolveProxy = vi.fn(async () => 'DIRECT')
    let clock = 0
    const probe = cachingProxyProbe(resolveProxy, () => clock)

    await probe(URL_A)
    await probe(URL_A)
    expect(resolveProxy).toHaveBeenCalledTimes(1)
  })

  it('asks again once the cached answer\'s TTL has passed', async () => {
    const resolveProxy = vi.fn(async () => 'DIRECT')
    let clock = 0
    const probe = cachingProxyProbe(resolveProxy, () => clock)

    await probe(URL_A)
    clock = 60_000
    await probe(URL_A)
    expect(resolveProxy).toHaveBeenCalledTimes(2)
  })

  it('caches each URL on its own, never sharing one answer across two different targets', async () => {
    const resolveProxy = vi.fn(async (url: string) => (url === URL_A ? 'DIRECT' : 'PROXY 127.0.0.1:8080'))
    const probe = cachingProxyProbe(resolveProxy)

    expect(await probe(URL_A)).toBe(false)
    expect(await probe(URL_B)).toBe(true)
    expect(resolveProxy).toHaveBeenCalledTimes(2)
  })

  it('caps the cache so a DHT app probing one new peer URL per packet cannot grow it without bound', async () => {
    const resolveProxy = vi.fn(async () => 'DIRECT')
    const probe = cachingProxyProbe(resolveProxy)

    for (let i = 0; i < 1024; i++) await probe(`https://10.0.0.1:${1000 + i}/`)
    expect(resolveProxy).toHaveBeenCalledTimes(1024)

    // One more distinct URL pushes the cache past its cap.
    await probe('https://10.0.0.1:9999/')
    expect(resolveProxy).toHaveBeenCalledTimes(1025)

    // The very first URL was the least recently used at that point, so it
    // is what the cap evicted -- asking again is a fresh miss, not a hit.
    await probe('https://10.0.0.1:1000/')
    expect(resolveProxy).toHaveBeenCalledTimes(1026)
  })

  it('touching a cached URL keeps it out of eviction, ahead of URLs asked more recently', async () => {
    const resolveProxy = vi.fn(async () => 'DIRECT')
    const probe = cachingProxyProbe(resolveProxy)

    for (let i = 0; i < 1024; i++) await probe(`https://10.0.0.1:${1000 + i}/`)
    await probe('https://10.0.0.1:1000/') // re-asked: now the most recently used, not the oldest

    // One more distinct URL pushes the cache past its cap -- the least
    // recently used entry is now :1001, since :1000 was just touched.
    await probe('https://10.0.0.1:9999/')
    expect(resolveProxy).toHaveBeenCalledTimes(1025)

    await probe('https://10.0.0.1:1000/')
    expect(resolveProxy).toHaveBeenCalledTimes(1025) // still cached

    await probe('https://10.0.0.1:1001/')
    expect(resolveProxy).toHaveBeenCalledTimes(1026) // evicted
  })

  it('answers fail-closed for an oversized URL without asking resolveProxy or remembering it', async () => {
    const resolveProxy = vi.fn(async () => 'DIRECT')
    const probe = cachingProxyProbe(resolveProxy)
    const huge = `https://${'a'.repeat(128 * 1024)}:443/`

    expect(await probe(huge)).toBe(true)
    expect(resolveProxy).not.toHaveBeenCalled()
    // Not cached: a later, ordinary URL is asked for itself.
    expect(await probe(URL_A)).toBe(false)
    expect(resolveProxy).toHaveBeenCalledTimes(1)
  })
})

describe('cachingProxyProbe when the system proxy changes', () => {
  it('asks again instead of reusing the answer of before the change, so a tunnel started again does not dial around a proxy just set', async () => {
    let answer = 'DIRECT'
    let change!: () => void
    const probe = cachingProxyProbe(async () => answer, undefined, (listener) => { change = listener })
    expect(await probe(URL_A)).toBe(false)

    answer = 'PROXY 127.0.0.1:8080'
    change()

    expect(await probe(URL_A)).toBe(true)
  })

  it('does not keep an answer asked before the change that arrives after it', async () => {
    let settle!: (answer: string) => void
    let change!: () => void
    const resolve = vi.fn(async () => await new Promise<string>((done) => { settle = done }))
    const probe = cachingProxyProbe(resolve, undefined, (listener) => { change = listener })
    const stale = probe(URL_A)

    change()
    settle('DIRECT')
    await stale
    void probe(URL_A)

    expect(resolve).toHaveBeenCalledTimes(2)
  })
})

describe('cachingProxyProbe -- what it knows already', () => {
  it('knows nothing it was not asked, then the answer, and nothing again once that is too old', async () => {
    let now = 0
    const probe = cachingProxyProbe(async (url) => url === URL_A ? 'DIRECT' : 'PROXY 127.0.0.1:8080', () => now)
    expect(probe.known?.(URL_A)).toBeUndefined()
    await probe(URL_A)
    await probe(URL_B)
    expect(probe.known?.(URL_A)).toBe(false)
    expect(probe.known?.(URL_B)).toBe(true)
    now = 5_000
    expect(probe.known?.(URL_A)).toBeUndefined()
  })
})
