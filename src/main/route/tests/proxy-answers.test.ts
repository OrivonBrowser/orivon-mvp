import { describe, expect, it, vi } from 'vitest'
import { configRunsSystemCode, createProxyAnswers, lastProxyConfig, PROXY_ASK_DRAIN_MS, PROXY_ASK_TIMEOUT_MS, PROXY_SETTLE_MS, proxyAnswerFor, proxyEpoch, proxyMayRunSystemCode, proxySetInFlight, proxySetOverran, proxySettled, onProxySetEnd, trackProxySet } from '../proxy-answers.js'

describe('a session that does not answer', () => {
  it('is given up on after the time allowed, long enough for automatic detection, and asked again by the next request', async () => {
    expect(PROXY_ASK_TIMEOUT_MS).toBeGreaterThanOrEqual(10_000)
    vi.useFakeTimers()
    try {
      const resolve = vi.fn(async () => await new Promise<string>(() => {}))
      const ask = createProxyAnswers({ resolve, epoch: () => 0 })
      const first = ask('https://a.eth/')
      const outcome = expect(first).rejects.toThrow('did not say which proxy')
      await vi.advanceTimersByTimeAsync(PROXY_ASK_TIMEOUT_MS - 1)
      expect(resolve).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      await outcome
      const second = ask('https://a.eth/')
      const again = expect(second).rejects.toThrow('did not say which proxy')
      await vi.advanceTimersByTimeAsync(PROXY_ASK_TIMEOUT_MS)
      await again
      expect(resolve).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is waited for through a first answer that takes longer than two seconds', async () => {
    vi.useFakeTimers()
    try {
      const resolve = vi.fn(async () => await new Promise<string>((done) => { setTimeout(() => { done('DIRECT') }, 9_000) }))
      const ask = createProxyAnswers({ resolve, epoch: () => 0 })
      const answer = ask('https://slow.eth/')
      await vi.advanceTimersByTimeAsync(9_000)
      expect(await answer).toBe('DIRECT')
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('createProxyAnswers', () => {
  it('asks for the origin of the URL', async () => {
    const resolve = vi.fn(async () => 'DIRECT')
    const ask = createProxyAnswers({ resolve, epoch: () => 0 })
    expect(await ask('https://name.eth/index.html?x=1')).toBe('DIRECT')
    expect(resolve).toHaveBeenCalledExactlyOnceWith('https://name.eth/')
  })

  it('keeps nothing once an answer has come: the next request asks again', async () => {
    const resolve = vi.fn<(url: string) => Promise<string>>().mockResolvedValueOnce('DIRECT').mockResolvedValue('PROXY p:1')
    const ask = createProxyAnswers({ resolve, epoch: () => 0 })
    expect(await ask('https://a.eth/')).toBe('DIRECT')
    expect(await ask('https://a.eth/')).toBe('PROXY p:1')
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('keeps host, port and scheme apart', async () => {
    const released: Array<(answer: string) => void> = []
    const resolve = vi.fn(async (_url: string) => await new Promise<string>((done) => { released.push(done) }))
    const ask = createProxyAnswers({ resolve, epoch: () => 0 })
    const all = Promise.all([ask('https://a.eth/'), ask('https://b.eth/'), ask('http://a.eth/'), ask('https://a.eth:8443/')])
    expect(resolve.mock.calls.map((call) => call[0])).toEqual(['https://a.eth/', 'https://b.eth/', 'http://a.eth/', 'https://a.eth:8443/'])
    for (const release of released) release('DIRECT')
    await all
  })

  it('shares one question between asks that overlap', async () => {
    let release: (answer: string) => void = () => {}
    const resolve = vi.fn(async () => await new Promise<string>((done) => { release = done }))
    const ask = createProxyAnswers({ resolve, epoch: () => 0 })
    const both = Promise.all([ask('https://a.eth/x'), ask('https://a.eth/y')])
    release('PROXY p:1')
    expect(await both).toEqual(['PROXY p:1', 'PROXY p:1'])
    expect(resolve).toHaveBeenCalledTimes(1)
  })

  it('does not share a question that was on its way when the proxy was set with an ask made after', async () => {
    let epoch = 0
    const released: Array<(answer: string) => void> = []
    const resolve = vi.fn(async () => await new Promise<string>((done) => { released.push(done) }))
    const ask = createProxyAnswers({ resolve, epoch: () => epoch })
    const first = ask('https://a.eth/')
    epoch += 1
    const second = ask('https://a.eth/')
    released[0]?.('PROXY old:1')
    released[1]?.('DIRECT')
    expect(await first).toBe('PROXY old:1')
    expect(await second).toBe('DIRECT')
    expect(resolve).toHaveBeenCalledTimes(2)
  })

  it('does not keep a failure', async () => {
    const resolve = vi.fn<(url: string) => Promise<string>>().mockRejectedValueOnce(new Error('no network context')).mockResolvedValue('DIRECT')
    const ask = createProxyAnswers({ resolve, epoch: () => 0 })
    await expect(ask('https://a.eth/')).rejects.toThrow('no network context')
    expect(await ask('https://a.eth/')).toBe('DIRECT')
  })

  it('forgets a question when it ends, so a page asking for many hosts cannot grow it', async () => {
    const resolve = vi.fn(async () => 'DIRECT')
    const ask = createProxyAnswers({ resolve, epoch: () => 0 })
    for (let index = 0; index < 300; index += 1) await ask(`https://h${String(index)}.eth/`)
    await ask('https://h299.eth/')
    expect(resolve).toHaveBeenCalledTimes(301)
  })
})

describe('proxyAnswerFor', () => {
  it('asks the session each time, and tells the answers of one session from another\'s', async () => {
    const direct = { resolveProxy: vi.fn(async () => 'DIRECT') }
    const proxied = { resolveProxy: vi.fn(async () => 'PROXY p:1') }
    expect(await proxyAnswerFor(direct, 'https://a.eth/')).toBe('DIRECT')
    expect(await proxyAnswerFor(proxied, 'https://a.eth/')).toBe('PROXY p:1')
    await proxyAnswerFor(direct, 'https://a.eth/')
    expect(direct.resolveProxy).toHaveBeenCalledTimes(2)
  })
})

describe('a change of a session\'s proxy', () => {
  it('moves the epoch on either side of it, and is under way until the call ends, however it ends', async () => {
    const session = {}
    expect(proxySetInFlight(session)).toBe(false)
    let end: () => void = () => {}
    const change = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) })
    expect(proxySetInFlight(session)).toBe(true)
    expect(proxyEpoch(session) % 2, 'odd while it is being set').toBe(1)
    end()
    await change
    expect(proxySetInFlight(session)).toBe(false)
    expect(proxyEpoch(session) % 2).toBe(0)

    await expect(trackProxySet(session, async () => { throw new Error('refused') })).rejects.toThrow('refused')
    expect(proxySetInFlight(session)).toBe(false)
  })

  it('stays under way when whoever waited for it gave up: the call has not ended', async () => {
    vi.useFakeTimers()
    try {
      const session = {}
      let end: () => void = () => {}
      const change = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) }, 1_000)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(proxySetInFlight(session)).toBe(true)
      end()
      await change
      expect(proxySetInFlight(session)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts several at once, and is over when the last one is', async () => {
    const session = {}
    const ends: Array<() => void> = []
    const changes = [1, 2].map(async () => { await trackProxySet(session, async () => { await new Promise<void>((done) => { ends.push(done) }) }) })
    ends[0]?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(proxySetInFlight(session)).toBe(true)
    ends[1]?.()
    await Promise.all(changes)
    expect(proxySetInFlight(session)).toBe(false)
  })

  it('is waited for by proxySettled, which gives up after the time allowed', async () => {
    vi.useFakeTimers()
    try {
      const session = {}
      await expect(proxySettled(session)).resolves.toBeUndefined()
      let end: () => void = () => {}
      const change = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) })
      const waited = proxySettled(session)
      const settled = vi.fn()
      void waited.then(settled, () => {})
      await vi.advanceTimersByTimeAsync(PROXY_SETTLE_MS - 1)
      expect(settled).not.toHaveBeenCalled()
      end()
      await change
      await waited
      expect(settled).toHaveBeenCalledTimes(1)

      let stuck: () => void = () => {}
      const hung = trackProxySet(session, async () => { await new Promise<void>((done) => { stuck = done }) })
      const late = expect(proxySettled(session)).rejects.toThrow('still being set')
      await vi.advanceTimersByTimeAsync(PROXY_SETTLE_MS)
      await late
      stuck()
      await hung
    } finally {
      vi.useRealTimers()
    }
  })

  it('leaves the session marked as overrun when the call outlasts the wait for it, until a later one is quick', async () => {
    vi.useFakeTimers()
    try {
      const session = {}
      await trackProxySet(session, async () => {}, 1_000)
      expect(proxySetOverran(session)).toBe(false)

      const slow = trackProxySet(session, async () => { await new Promise<void>((done) => { setTimeout(done, 5_000) }) }, 1_000)
      await vi.advanceTimersByTimeAsync(1_001)
      expect(proxySetOverran(session)).toBe(true)
      await vi.advanceTimersByTimeAsync(5_000)
      await slow
      expect(proxySetInFlight(session)).toBe(false)
      expect(proxySetOverran(session), 'the call ended, but not in the time it was waited for').toBe(true)

      await trackProxySet(session, async () => {}, 1_000)
      expect(proxySetOverran(session)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('a change of a session\'s proxy to the system\'s config while a question is under way', () => {
  const COPY = { mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128' }
  const SYSTEM = { mode: 'system' }

  /** A session whose questions are answered when `answer(n)` is called for the nth one asked. */
  function slowSession (): { session: { resolveProxy: (url: string) => Promise<string> }, answer: (nth?: number) => void } {
    const answers: Array<() => void> = []
    const session = { resolveProxy: async () => await new Promise<string>((done) => { answers.push(() => { done('DIRECT') }) }) }
    return { session, answer: (nth = 0) => { answers[nth]?.() } }
  }

  it('waits for the question, which may be queued behind the change and be answered under the system\'s config, before it begins', async () => {
    const { session, answer } = slowSession()
    await trackProxySet(session, async () => {}, 1_000, COPY)
    expect(proxyMayRunSystemCode(session)).toBe(false)
    const asked = proxyAnswerFor(session, 'https://a.eth/')
    const work = vi.fn(async () => {})
    const change = trackProxySet(session, work, 1_000, SYSTEM)
    await new Promise<void>((done) => { setTimeout(done, 20) })
    expect(work, 'the question is still being answered').not.toHaveBeenCalled()
    expect(proxyMayRunSystemCode(session), 'and the session already counts as on its way to the system\'s code').toBe(true)
    answer()
    await asked
    await change
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('does not wait when it moves the session to a config of Orivon\'s own, which no question can hand to the system\'s code', async () => {
    const { session } = slowSession()
    void proxyAnswerFor(session, 'https://a.eth/')
    const work = vi.fn(async () => {})
    await trackProxySet(session, work, 1_000, COPY)
    expect(work).toHaveBeenCalledTimes(1)
  })

  it('gives up on a question that does not end, after the time allowed, and then goes on', async () => {
    vi.useFakeTimers()
    try {
      const { session } = slowSession()
      void proxyAnswerFor(session, 'https://a.eth/').catch(() => {})
      const work = vi.fn(async () => {})
      const change = trackProxySet(session, work, 60_000, SYSTEM)
      await vi.advanceTimersByTimeAsync(PROXY_ASK_DRAIN_MS - 1)
      expect(work).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(2)
      await change
      expect(work).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts every question of the session, not only the one that is shared', async () => {
    const { session, answer } = slowSession()
    const first = proxyAnswerFor(session, 'https://a.eth/')
    const second = proxyAnswerFor(session, 'https://b.eth/')
    const work = vi.fn(async () => {})
    const change = trackProxySet(session, work, 1_000, SYSTEM)
    answer(0)
    await first
    await new Promise<void>((done) => { setTimeout(done, 20) })
    expect(work, 'one question is still not answered').not.toHaveBeenCalled()
    answer(1)
    await second
    await change
    expect(work).toHaveBeenCalledTimes(1)
  })
})

describe('which configs hand a name to the system\'s own code', () => {
  it('are the system\'s and automatic detection, which look for a script; a fixed server, a script of Orivon\'s own and direct do not', () => {
    expect(configRunsSystemCode({ mode: 'system' })).toBe(true)
    expect(configRunsSystemCode({ mode: 'auto_detect' })).toBe(true)
    for (const mode of ['direct', 'fixed_servers', 'pac_script']) expect(configRunsSystemCode({ mode }), mode).toBe(false)
    expect(configRunsSystemCode({}), 'no mode: Electron takes rules or a script from the other fields').toBe(false)
  })

  it('include a script at an address that is not Orivon\'s own, such as the one the start names, which runs with the name it is asked about', () => {
    expect(configRunsSystemCode({ mode: 'pac_script', pacScript: 'http://127.0.0.1:9/proxy.pac' })).toBe(true)
    expect(configRunsSystemCode({ mode: 'pac_script', pacScript: 'file:///etc/proxy.pac' })).toBe(true)
    expect(configRunsSystemCode({ mode: 'pac_script', pacScript: 'data:text/plain;base64,AAAA' }), 'a data address that is not the one Orivon makes').toBe(true)
    expect(configRunsSystemCode({ mode: 'pac_script', pacScript: 'data:application/x-ns-proxy-autoconfig;base64,AAAA' }), 'Orivon\'s own').toBe(false)
  })
})

describe('whether a session may hand a name to the system\'s own code', () => {
  const COPY = { mode: 'fixed_servers', proxyRules: 'http=proxy.test:3128' }
  const ANOTHER_COPY = { mode: 'fixed_servers', proxyRules: 'http=other.test:1' }
  const SYSTEM = { mode: 'system' }

  it('may before anything set its proxy: a session starts on the system\'s', () => {
    expect(proxyMayRunSystemCode({})).toBe(true)
  })

  it('may not once it was set to a config of Orivon\'s own, and may again once it is set to the system\'s', async () => {
    const session = {}
    await trackProxySet(session, async () => {}, PROXY_SETTLE_MS, COPY)
    expect(proxyMayRunSystemCode(session)).toBe(false)
    await trackProxySet(session, async () => {}, PROXY_SETTLE_MS, SYSTEM)
    expect(proxyMayRunSystemCode(session)).toBe(true)
  })

  it('may while it is being set to the system\'s or away from it, and may not while one copy replaces another', async () => {
    const session = {}
    await trackProxySet(session, async () => {}, PROXY_SETTLE_MS, COPY)
    let end: () => void = () => {}
    const replaced = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) }, PROXY_SETTLE_MS, ANOTHER_COPY)
    expect(proxyMayRunSystemCode(session), 'one copy for another').toBe(false)
    end()
    await replaced

    const leaving = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) }, PROXY_SETTLE_MS, SYSTEM)
    expect(proxyMayRunSystemCode(session), 'going to the system\'s').toBe(true)
    end()
    await leaving
    const entering = trackProxySet(session, async () => { await new Promise<void>((done) => { end = done }) }, PROXY_SETTLE_MS, COPY)
    expect(proxyMayRunSystemCode(session), 'still on the system\'s until the copy is taken').toBe(true)
    end()
    await entering
    expect(proxyMayRunSystemCode(session)).toBe(false)
  })

  it('may after a change that failed unless the session was on a copy and was not meant to leave it', async () => {
    const session = {}
    await trackProxySet(session, async () => {}, PROXY_SETTLE_MS, COPY)
    await expect(trackProxySet(session, async () => { throw new Error('refused') }, PROXY_SETTLE_MS, COPY)).rejects.toThrow('refused')
    expect(proxyMayRunSystemCode(session), 'a copy that failed to replace a copy').toBe(false)
    await expect(trackProxySet(session, async () => { throw new Error('refused') }, PROXY_SETTLE_MS, SYSTEM)).rejects.toThrow('refused')
    expect(proxyMayRunSystemCode(session), 'a call to the system\'s that failed may have gone through').toBe(true)

    const other = {}
    await expect(trackProxySet(other, async () => { throw new Error('refused') }, PROXY_SETTLE_MS, COPY)).rejects.toThrow('refused')
    expect(proxyMayRunSystemCode(other), 'a copy that failed to be taken').toBe(true)
  })

  it('may when the config of a change is not said, since nothing then tells what it left the session on', async () => {
    const session = {}
    await trackProxySet(session, async () => {}, PROXY_SETTLE_MS, COPY)
    await trackProxySet(session, async () => {})
    expect(proxyMayRunSystemCode(session)).toBe(true)
  })

  it('may when a change outlasted the wait for it, until a later one is quick', async () => {
    vi.useFakeTimers()
    try {
      const session = {}
      await trackProxySet(session, async () => {}, 1_000, COPY)
      const slow = trackProxySet(session, async () => { await new Promise<void>((done) => { setTimeout(done, 5_000) }) }, 1_000, COPY)
      await vi.advanceTimersByTimeAsync(1_001)
      expect(proxyMayRunSystemCode(session)).toBe(true)
      await vi.advanceTimersByTimeAsync(5_000)
      await slow
      expect(proxyMayRunSystemCode(session), 'ended, but later than it was waited for').toBe(true)
      await trackProxySet(session, async () => {}, 1_000, COPY)
      expect(proxyMayRunSystemCode(session)).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('whoever listens for the end of a change of a session\'s proxy', () => {
  it('hears of every change that ends, with the session and whether the call went through', async () => {
    const heard: Array<[object, boolean]> = []
    const listener = (target: object, ok: boolean): void => { heard.push([target, ok]) }
    const stop = onProxySetEnd(listener)
    try {
      const good = {}
      const bad = {}
      await trackProxySet(good, async () => {})
      await expect(trackProxySet(bad, async () => { throw new Error('refused') })).rejects.toThrow('refused')
      expect(heard).toEqual([[good, true], [bad, false]])
    } finally {
      stop()
    }
  })

  it('hears of a change when the call itself ends, not when whoever applied it gave up waiting', async () => {
    vi.useFakeTimers()
    const heard: boolean[] = []
    const stop = onProxySetEnd((_target, ok) => { heard.push(ok) })
    try {
      let end: () => void = () => {}
      const slow = trackProxySet({}, async () => { await new Promise<void>((done) => { end = done }) }, 1_000)
      await vi.advanceTimersByTimeAsync(5_000)
      expect(heard, 'still under way').toEqual([])
      end()
      await slow
      expect(heard).toEqual([true])
    } finally {
      stop()
      vi.useRealTimers()
    }
  })

  it('hears it after the session counts as settled, so what it then asks of the session sees the new setting', async () => {
    const session = {}
    let inFlight: boolean | undefined
    const stop = onProxySetEnd((target) => { inFlight = proxySetInFlight(target) })
    try {
      await trackProxySet(session, async () => {})
      await Promise.resolve()
      expect(inFlight).toBe(false)
    } finally {
      stop()
    }
  })

  it('stops hearing when it is told to, and one that throws does not stop the others or the change', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const heard: boolean[] = []
    const stopThrowing = onProxySetEnd(() => { throw new Error('a listener failed') })
    const stopHearing = onProxySetEnd((_target, ok) => { heard.push(ok) })
    try {
      await trackProxySet({}, async () => 'done')
      expect(heard).toEqual([true])
      expect(error).toHaveBeenCalledTimes(1)
      stopHearing()
      await trackProxySet({}, async () => {})
      expect(heard).toEqual([true])
    } finally {
      stopThrowing()
      stopHearing()
      error.mockRestore()
    }
  })
})

describe('the config a session was last set to', () => {
  it('is the one a change that went through gave, and stays when a later one fails', async () => {
    const session = {}
    expect(lastProxyConfig(session)).toBeUndefined()
    const first = { mode: 'fixed_servers', proxyRules: 'http://127.0.0.1:1' }
    await trackProxySet(session, async () => {}, undefined, first)
    expect(lastProxyConfig(session)).toBe(first)
    await expect(trackProxySet(session, async () => { throw new Error('no') }, undefined, { mode: 'direct' })).rejects.toThrow('no')
    expect(lastProxyConfig(session)).toBe(first)
  })

  it('is not kept for a change that names no config', async () => {
    const session = {}
    await trackProxySet(session, async () => {})
    expect(lastProxyConfig(session)).toBeUndefined()
  })
})
