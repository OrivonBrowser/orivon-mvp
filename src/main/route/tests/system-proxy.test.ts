import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cachingProxyProbe } from '../../../broker/transport/proxy-probe.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { foundDomainsSubsystem } from '../tunnel-domains-subsystem.js'
import { SNAPSHOT_ASK_TIMEOUT_MS, SNAPSHOT_TTL_MS, onSystemProxyAppliesChanged, setSystemProxyProbe, systemOnlySession, systemProxyAppliesNow, systemProxyChanged, systemProxyFor, systemProxyForApp, systemProxyForEngineName } from '../system-proxy.js'

afterEach(() => { setSystemProxyProbe(undefined) })

// T20 asks the system's proxy through this, never the default session, which is the tunnel's while the whole browser is on it.
describe('the question T20 asks', () => {
  it('is answered by the session that only follows the system, so a tunnel on the default session does not refuse every unrouted app', async () => {
    setSystemProxyProbe(async () => 'DIRECT')
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe('https://peer.example/')).toBe(false)
  })

  it('still says "a proxy applies" when the system has one', async () => {
    setSystemProxyProbe(async () => 'PROXY corp.example:3128')
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe('https://peer.example/')).toBe(true)
  })

  it('fails closed before the session exists: a question that cannot be asked counts as a proxy', async () => {
    const probe = cachingProxyProbe(async (url) => await systemProxyFor(url))
    expect(await probe('https://peer.example/')).toBe(true)
  })
})

// The table of top-level domains decides which names the chain answers, so it is the table that keeps a name from the system's script: a row that
// was revoked, a domain a resolver was just installed for and every other name once `*` has a chain are all on the integration path.
describe('the question about a name on the integration path', () => {
  const NAME = 'https://shop.foo:443/'

  beforeEach(() => { NAME_ROUTER.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'revoked' }] }]) })
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('is put to no session, however the name is spelt', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary)
    for (const url of [NAME, 'https://SHOP.FOO/', 'http://shop.foo./', 'https://shop.foo../', 'https://a..foo/', 'https://sub.sub.shop.foo:8443/', 'https://sub.name.ipfs.orivon:443/']) {
      await expect(systemProxyFor(url), url).rejects.toThrow('integration path')
    }
    expect(ordinary).not.toHaveBeenCalled()
  })

  it('is refused before the session exists as well, for every asker but an app\'s call, which is answered as for any host', async () => {
    await expect(systemProxyFor(NAME)).rejects.toThrow('integration path')
    await expect(systemProxyForApp(NAME)).rejects.toThrow('cannot be asked yet')
    await expect(systemProxyForApp('https://shop.nosuchtld/')).rejects.toThrow('cannot be asked yet')
  })

  it('follows the table while the browser runs: a domain a resolver was just installed for is refused at once, and asked again once it is below the engine', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary)
    const url = 'https://site.fixturens/'
    expect(await systemProxyFor(url)).toBe('DIRECT')
    NAME_ROUTER.setGroups([{ key: '.fixturens', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }])
    await expect(systemProxyFor(url)).rejects.toThrow('integration path')
    NAME_ROUTER.setGroups([{ key: '.fixturens', rows: [{ kind: 'engine', id: 'builtin:engine', state: 'on' }, { kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(await systemProxyFor(url)).toBe('DIRECT')
    expect(ordinary).toHaveBeenCalledTimes(2)
  })

  it('still asks about an address, and about every host the table leaves to the engine', async () => {
    const ordinary = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(ordinary)
    for (const url of ['https://93.184.216.34/', 'https://[2606:2800:220:1::1]:8443/', 'https://peer.example/', 'https://foo.example/']) expect(await systemProxyFor(url), url).toBe('DIRECT')
    expect(ordinary).toHaveBeenCalledTimes(4)
  })

  it('is asked of the session that follows the system when the chain released the name to the engine: the engine asks the computer\'s setting by name too', async () => {
    const ordinary = vi.fn(async () => 'PROXY corp.example:3128')
    setSystemProxyProbe(ordinary)
    expect(await systemProxyForEngineName(NAME)).toBe('PROXY corp.example:3128')
    expect(ordinary).toHaveBeenCalledExactlyOnceWith(NAME)
  })

  it('cannot be asked before the session exists', async () => {
    await expect(systemProxyForEngineName(NAME)).rejects.toThrow('cannot be asked yet')
  })
})

// An app that holds `tcp.connect` to every host tells a refusal from a miss. The probe is the first thing a call meets, so what it says for a name the
// integration path takes must be what it says for a name nobody has, or the app learns which top-level domains the person's integrations serve.
describe('the question for an app\'s own net call', () => {
  const TAKEN = 'https://shop.foo:443/'
  const NOBODYS = 'https://shop.nosuchtld:443/'
  const PLACEHOLDER = 'https://192.0.2.1/'

  beforeEach(() => { NAME_ROUTER.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }]) })
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('answers a name the integration path takes as it answers a name nobody has, on a computer with no proxy', async () => {
    setSystemProxyProbe(async () => 'DIRECT')
    const probe = cachingProxyProbe(async (url) => await systemProxyForApp(url))
    expect(await probe(NOBODYS)).toBe(false)
    expect(await probe(TAKEN)).toBe(false)
  })

  it('answers them alike on a computer with a proxy', async () => {
    setSystemProxyProbe(async () => 'PROXY corp.example:3128')
    const probe = cachingProxyProbe(async (url) => await systemProxyForApp(url))
    expect(await probe(NOBODYS)).toBe(true)
    expect(await probe(TAKEN)).toBe(true)
  })

  it('shows the system a TEST-NET address in place of the name, in any spelling of the name, and keeps the scheme and the port', async () => {
    const ordinary = vi.fn(async (_url: string) => 'DIRECT')
    setSystemProxyProbe(ordinary)
    for (const url of ['https://SHOP.FOO/', 'http://shop.foo./', 'https://a..foo/', 'https://sub.sub.shop.foo:8443/']) await systemProxyForApp(url)
    expect(ordinary.mock.calls.map(([url]) => url)).toEqual([PLACEHOLDER, 'http://192.0.2.1/', PLACEHOLDER, 'https://192.0.2.1:8443/'])
    for (const [url] of ordinary.mock.calls) expect(url).not.toMatch(/foo/)
  })

  it('asks about every other host by its name, as before', async () => {
    const ordinary = vi.fn(async (_url: string) => 'DIRECT')
    setSystemProxyProbe(ordinary)
    for (const url of [NOBODYS, 'https://93.184.216.34/', 'https://peer.example/']) await systemProxyForApp(url)
    expect(ordinary.mock.calls.map(([url]) => url)).toEqual([NOBODYS, 'https://93.184.216.34/', 'https://peer.example/'])
  })
})

// A domain found for a proxy or a tunnel integration is looked up by that carrier alone, and an app that asks this question is on no route, so a script of the system is never shown such a name either.
describe('the question about a name under a found domain', () => {
  afterEach(async () => { await foundDomainsSubsystem.beforeQuit?.() })

  async function open (...found: Array<{ domain: string, state: 'on' | 'off' }>): Promise<void> {
    const dir = mkdtempSync(join(tmpdir(), 'system-proxy-found-'))
    writeFileSync(join(dir, 'found-domains.json'), JSON.stringify({ version: 1, found: found.map((entry) => ({ ...entry, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1 })) }))
    await foundDomainsSubsystem.afterReady?.({ app: { getPath: () => dir }, privateSession: false, integrations: undefined } as never)
  }

  it('is asked of an app about a placeholder address in place of the name, in any spelling, a domain switched off included, and the scheme and the port stay', async () => {
    await open({ domain: '.tunnelled', state: 'on' }, { domain: '.hushed', state: 'off' })
    const ordinary = vi.fn(async (_url: string) => 'DIRECT')
    setSystemProxyProbe(ordinary)
    for (const url of ['https://shop.tunnelled/', 'https://SHOP.Tunnelled.:8443/', 'http://a.b.tunnelled/', 'https://x.hushed/']) await systemProxyForApp(url)
    expect(ordinary.mock.calls.map(([url]) => url).sort()).toEqual(['http://192.0.2.1/', 'https://192.0.2.1/', 'https://192.0.2.1/', 'https://192.0.2.1:8443/'])
  })

  it('leaves no session for a request of Orivon\'s own that names it, nor for a name on the integration path, and one for any other host', async () => {
    await open({ domain: '.tunnelled', state: 'on' }, { domain: '.hushed', state: 'off' })
    const only = { id: 'follows the system' } as never
    setSystemProxyProbe(async () => 'DIRECT', () => only)
    NAME_ROUTER.setGroups([{ key: '.foo', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    try {
      expect(['https://shop.tunnelled/', 'https://x.hushed/', 'https://name.foo/', 'https://name.foo./'].map(systemOnlySession)).toEqual([undefined, undefined, undefined, undefined])
      expect(systemOnlySession('https://shop.example/')).toBe(only)
    } finally {
      NAME_ROUTER.setGroups([])
    }
  })

  it('is asked about the name for every other host, and for any asker but an app\'s call', async () => {
    await open({ domain: '.tunnelled', state: 'on' })
    const ordinary = vi.fn(async (_url: string) => 'DIRECT')
    setSystemProxyProbe(ordinary)
    await systemProxyForApp('https://shop.example/')
    await systemProxyForApp('https://tunnelled.example/')
    await systemProxyFor('https://shop.tunnelled/')
    expect(ordinary.mock.calls.map(([url]) => url)).toEqual(['https://shop.example/', 'https://tunnelled.example/', 'https://shop.tunnelled/'])
  })

  it('is asked about the name while no domain is found, as before the record opens', async () => {
    const ordinary = vi.fn(async (_url: string) => 'DIRECT')
    setSystemProxyProbe(ordinary)
    await systemProxyForApp('https://shop.tunnelled/')
    expect(ordinary).toHaveBeenCalledExactlyOnceWith('https://shop.tunnelled/')
  })
})

// A reader that cannot wait (the route a network node's host leaves by, read on every connect) reads the last answer to the question T20 asks.
describe('the last answer to whether a proxy applies', () => {
  const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

  it('says a proxy applies until the first answer, as T20 does, then what the session said, asking once for an answer that is still fresh', async () => {
    let clock = 1_000
    const asked = vi.fn(async () => 'DIRECT')
    setSystemProxyProbe(asked)
    expect(systemProxyAppliesNow(() => clock)).toBe(true)
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(false)
    expect(systemProxyAppliesNow(() => clock)).toBe(false)
    expect(asked).toHaveBeenCalledTimes(1)
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(asked).toHaveBeenCalledTimes(2)
  })

  it('reads the old answer while an older one is asked again, then the new one: a proxy switched on is seen within the broker\'s own time', async () => {
    let clock = 1_000
    let answer = 'DIRECT'
    setSystemProxyProbe(async () => answer)
    systemProxyAppliesNow(() => clock)
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(false)
    answer = 'PROXY corp.example:3128'
    clock += 6_000
    expect(systemProxyAppliesNow(() => clock), 'the answer that is being replaced').toBe(false)
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(true)
  })

  it('says in the log, and ends nothing, when keeping an answer throws: the next question is asked as it would be', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const asked = vi.fn(async () => 'DIRECT')
      setSystemProxyProbe(asked)
      let reads = 0
      // The first read decides to ask; the second is the stamp the answer is kept under, which throws.
      const failing = (): number => { reads += 1; if (reads > 1) throw new Error('the clock failed'); return 1_000 }
      expect(systemProxyAppliesNow(failing)).toBe(true)
      await later()
      expect(quiet).toHaveBeenCalledWith('[route] the answer about a proxy of the system could not be kept:', 'the clock failed')
      // Nothing was kept, and the question is no longer on its way: the next call asks again.
      expect(systemProxyAppliesNow(() => 1_000)).toBe(true)
      await later()
      expect(asked).toHaveBeenCalledTimes(2)
      expect(systemProxyAppliesNow(() => 1_000)).toBe(false)
    } finally {
      quiet.mockRestore()
    }
  })

  it('fails closed: a question that fails, or cannot be asked yet, says a proxy applies', async () => {
    let clock = 1_000
    setSystemProxyProbe(async () => { throw new Error('the session is gone') })
    systemProxyAppliesNow(() => clock)
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(true)
    setSystemProxyProbe(undefined)
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(true)
  })
})

// Every route decided by that answer is decided again when it moves: the listeners hear of each change, the first answer after the unknown one included.
describe('a change of the last answer to whether a proxy applies', () => {
  const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
  const stops: Array<() => void> = []
  const listen = (listener: () => void): (() => void) => { const stop = onSystemProxyAppliesChanged(listener); stops.push(stop); return stop }
  afterEach(() => { for (const stop of stops.splice(0)) stop() })

  it('is told to the listeners, the first answer among them when it differs from the unknown one, and not an answer that says what the last one said', async () => {
    let clock = 1_000
    let answer = 'DIRECT'
    setSystemProxyProbe(async () => answer)
    const heard = vi.fn()
    const stop = listen(heard)
    systemProxyAppliesNow(() => clock)
    expect(heard, 'nothing moved before the first answer').not.toHaveBeenCalled()
    await later()
    expect(heard, 'the unknown answer said a proxy applies, the first says none does').toHaveBeenCalledTimes(1)
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard, 'the same answer again').toHaveBeenCalledTimes(1)
    answer = 'PROXY corp.example:3128'
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard).toHaveBeenCalledTimes(2)
    expect(systemProxyAppliesNow(() => clock)).toBe(true)
    stop()
    answer = 'DIRECT'
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard, 'a listener that was removed').toHaveBeenCalledTimes(2)
  })

  it('tells the first answer to a listener only while the route it decides is decided by the answer, and each later change whatever it says', async () => {
    let clock = 1_000
    let answer = 'DIRECT'
    let decides = false
    setSystemProxyProbe(async () => answer)
    const heard = vi.fn()
    const noDecision = vi.fn()
    stops.push(onSystemProxyAppliesChanged(heard, () => decides), onSystemProxyAppliesChanged(noDecision))
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard, 'the first answer decides nothing for this listener').not.toHaveBeenCalled()
    expect(noDecision, 'a listener that says nothing about what it decides is told').toHaveBeenCalledTimes(1)
    answer = 'PROXY corp.example:3128'
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard, 'a later change acts').toHaveBeenCalledTimes(1)

    decides = true
    setSystemProxyProbe(async () => 'DIRECT')
    heard.mockClear()
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard, 'the first answer after the next start decides the route now').toHaveBeenCalledTimes(1)
  })

  it('is told when the question starts failing and when it recovers, as a proxy that came and went', async () => {
    let clock = 1_000
    let failing = false
    setSystemProxyProbe(async () => { if (failing) throw new Error('the session is gone'); return 'DIRECT' })
    systemProxyAppliesNow(() => clock)
    await later()
    const heard = vi.fn()
    listen(heard)
    failing = true
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard).toHaveBeenCalledTimes(1)
    failing = false
    clock += 6_000
    systemProxyAppliesNow(() => clock)
    await later()
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('is told when the probe is replaced after an answer of "none", since the new one is unknown again, and keeps telling the others when a listener throws', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      setSystemProxyProbe(async () => 'DIRECT')
      systemProxyAppliesNow()
      await later()
      expect(systemProxyAppliesNow()).toBe(false)
      const broken = vi.fn(() => { throw new Error('boom') })
      const heard = vi.fn()
      listen(broken)
      listen(heard)
      setSystemProxyProbe(async () => 'DIRECT')
      expect(broken).toHaveBeenCalledTimes(1)
      expect(heard).toHaveBeenCalledTimes(1)
      expect(quiet).toHaveBeenCalledTimes(1)
    } finally {
      quiet.mockRestore()
    }
  })
})

// A question that never settles must not freeze the answer: the reader that cannot wait is told what T20 would be told, that a proxy applies.
describe('a question about the system\'s proxy that never settles', () => {
  const never = (): Promise<string> => new Promise<string>(() => {})

  it('answers that a proxy applies after the time it may take, says so once however long it goes on, and is asked again for each answer that is old', async () => {
    vi.useFakeTimers()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const asked = vi.fn(never)
      setSystemProxyProbe(asked)
      let clock = 0
      expect(systemProxyAppliesNow(() => clock)).toBe(true)
      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS - 1)
      expect(said, 'not before the time is up').not.toHaveBeenCalled()
      clock = SNAPSHOT_ASK_TIMEOUT_MS
      await vi.advanceTimersByTimeAsync(1)
      expect(said).toHaveBeenCalledTimes(1)
      expect(said.mock.calls[0]?.[0]).toMatch(/did not answer within 10 s: a proxy is taken to apply/)
      for (let again = 0; again < 3; again++) {
        clock += 6_000
        systemProxyAppliesNow(() => clock)
        await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS)
      }
      expect(asked, 'it is asked again, never left asking').toHaveBeenCalledTimes(4)
      expect(said, 'said once').toHaveBeenCalledTimes(1)
      expect(systemProxyAppliesNow(() => clock)).toBe(true)
    } finally {
      said.mockRestore()
      vi.useRealTimers()
    }
  })

  /** The last real answer is `DIRECT`, `heard` listens, and the next question hangs until `mode` says otherwise. */
  async function openThenHanging () {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    let mode: 'hang' | 'none' | 'proxy' = 'none'
    const asked = vi.fn(async () => mode === 'hang' ? await never() : mode === 'none' ? 'DIRECT' : 'PROXY corp.example:3128')
    setSystemProxyProbe(asked)
    let clock = 0
    const read = (): boolean => systemProxyAppliesNow(() => clock)
    read()
    await vi.advanceTimersByTimeAsync(0)
    expect(read()).toBe(false)
    const heard = vi.fn()
    const stop = onSystemProxyAppliesChanged(heard)
    mode = 'hang'
    clock += 6_000
    asked.mockClear()
    return { said, asked, heard, read, now: () => clock, answer: (next: 'none' | 'proxy') => { mode = next }, done: () => { stop(); said.mockRestore() } }
  }
  const limit = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS) }

  it('leaves what is open alone when one question runs into its limit after a real answer, asks again at once, and moves nothing when that one answers as before', async () => {
    vi.useFakeTimers()
    const { said, asked, heard, read, answer, done } = await openThenHanging()
    try {
      read()
      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS - 1)
      expect(asked).toHaveBeenCalledTimes(1)
      answer('none')
      await vi.advanceTimersByTimeAsync(1)
      expect(asked, 'the second question goes out right away, with no reader asking for it').toHaveBeenCalledTimes(2)
      expect(heard, 'a limit is no answer: nothing that is open is ended').not.toHaveBeenCalled()
      expect(read()).toBe(false)
      expect(said.mock.calls.map(([line]) => String(line))).toEqual([expect.stringMatching(/did not answer within 10 s: what is open stays/)])
    } finally {
      done()
      vi.useRealTimers()
    }
  })

  it('tells the listeners of a proxy that came while the question hung as soon as the second question says so', async () => {
    vi.useFakeTimers()
    const { heard, read, answer, done } = await openThenHanging()
    try {
      read()
      answer('proxy')
      await limit()
      expect(heard).toHaveBeenCalledTimes(1)
      expect(read()).toBe(true)
    } finally {
      done()
      vi.useRealTimers()
    }
  })

  it('closes an answer that was open when a second question in a row runs into its limit, and tells the listeners so once, as a proxy that appeared', async () => {
    vi.useFakeTimers()
    const { said, heard, read, done } = await openThenHanging()
    try {
      read()
      await limit()
      expect(heard).not.toHaveBeenCalled()
      await limit()
      expect(read()).toBe(true)
      expect(heard).toHaveBeenCalledTimes(1)
      await limit()
      expect(heard, 'closed already').toHaveBeenCalledTimes(1)
      expect(said.mock.calls.map(([line]) => String(line)), 'each step is said once').toEqual([expect.stringMatching(/what is open stays/), expect.stringMatching(/a proxy is taken to apply/)])
    } finally {
      done()
      vi.useRealTimers()
    }
  })

  it('still owes the one more question of a change the mirror saw when the question for it runs into its limit', async () => {
    vi.useFakeTimers()
    const { asked, heard, now, answer, done } = await openThenHanging()
    try {
      systemProxyChanged(now)
      answer('none')
      await limit()
      expect(asked).toHaveBeenCalledTimes(2)
      answer('proxy')
      await vi.advanceTimersByTimeAsync(SNAPSHOT_TTL_MS)
      expect(asked).toHaveBeenCalledTimes(3)
      expect(heard).toHaveBeenCalledTimes(1)
    } finally {
      done()
      vi.useRealTimers()
    }
  })

  it('says again when it has answered in between and then stops answering again, and takes a late answer of a question it gave up on for nothing', async () => {
    vi.useFakeTimers()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      let mode: 'hang' | 'answer' = 'hang'
      let release: ((answer: string) => void) | undefined
      setSystemProxyProbe(async () => mode === 'hang' ? await new Promise<string>((resolve) => { release = resolve }) : 'DIRECT')
      let clock = 0
      systemProxyAppliesNow(() => clock)
      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS)
      expect(said).toHaveBeenCalledTimes(1)
      release?.('DIRECT')
      await vi.advanceTimersByTimeAsync(0)
      expect(systemProxyAppliesNow(() => clock), 'the answer the abandoned question gave late changes nothing').toBe(true)
      mode = 'answer'
      clock += 6_000
      systemProxyAppliesNow(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      expect(systemProxyAppliesNow(() => clock)).toBe(false)
      mode = 'hang'
      clock += 6_000
      systemProxyAppliesNow(() => clock)
      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS)
      expect(said).toHaveBeenCalledTimes(2)
      // The question that follows at once ends too: none is left on its way for the next test.
      await vi.advanceTimersByTimeAsync(SNAPSHOT_ASK_TIMEOUT_MS)
      expect(said).toHaveBeenCalledTimes(3)
    } finally {
      said.mockRestore()
      vi.useRealTimers()
    }
  })
})

// The proxy mirror sees the computer's settings change before anything reads the answer: it asks again then, so a node host on steady sockets that opens nothing new is moved too.
describe('a change the proxy mirror saw in the system\'s settings', () => {
  const later = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
  const stops: Array<() => void> = []
  afterEach(() => { for (const stop of stops.splice(0)) stop() })

  it('asks the question again at once, whatever the age of the last answer, and tells the listeners when the new answer differs', async () => {
    const clock = 1_000
    let answer = 'DIRECT'
    const asked = vi.fn(async () => answer)
    setSystemProxyProbe(asked)
    systemProxyAppliesNow(() => clock)
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(false)
    const heard = vi.fn()
    stops.push(onSystemProxyAppliesChanged(heard))

    answer = 'PROXY corp.example:3128'
    systemProxyChanged(() => clock + 100)
    await later()

    expect(asked, 'the answer was 100 ms old, far younger than the time it is kept').toHaveBeenCalledTimes(2)
    expect(heard).toHaveBeenCalledTimes(1)
    expect(systemProxyAppliesNow(() => clock + 100)).toBe(true)
  })

  it('asks once more when the question that was on its way began before the change, so the answer it gives is not the last', async () => {
    let clock = 1_000
    let answer = 'DIRECT'
    const releases: Array<() => void> = []
    const asked = vi.fn(async () => await new Promise<string>((resolve) => { releases.push(() => { resolve(answer) }) }))
    setSystemProxyProbe(asked)
    systemProxyAppliesNow(() => clock)
    await later()
    releases[0]?.()
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(false)

    clock += 6_000
    systemProxyAppliesNow(() => clock)
    expect(asked).toHaveBeenCalledTimes(2)
    answer = 'PROXY corp.example:3128'
    systemProxyChanged(() => clock)
    expect(asked, 'one question is already being asked').toHaveBeenCalledTimes(2)
    releases[1]?.()
    await later()
    expect(asked, 'it is asked again once it has answered').toHaveBeenCalledTimes(3)
    releases[2]?.()
    await later()
    expect(systemProxyAppliesNow(() => clock)).toBe(true)
  })

  it('does not tell a listener when the new answer is the old one', async () => {
    setSystemProxyProbe(async () => 'DIRECT')
    systemProxyAppliesNow(() => 1_000)
    await later()
    const heard = vi.fn()
    stops.push(onSystemProxyAppliesChanged(heard))
    systemProxyChanged(() => 1_100)
    await later()
    expect(heard).not.toHaveBeenCalled()
  })

  // Chromium's own session answers from the settings it last read, which may be the ones before the change the mirror saw.
  describe('whose first answer is the old one', () => {
    /** The answer is `DIRECT` until `proxied` is called, as Chromium's session answers until it has read the change. */
    async function stale () {
      vi.useFakeTimers()
      const clock = 1_000
      let answer = 'DIRECT'
      const asked = vi.fn(async () => answer)
      setSystemProxyProbe(asked)
      systemProxyAppliesNow(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      expect(systemProxyAppliesNow(() => clock)).toBe(false)
      const heard = vi.fn()
      stops.push(onSystemProxyAppliesChanged(heard))
      return { clock, asked, heard, proxied: () => { answer = 'PROXY corp.example:3128' } }
    }
    afterEach(() => { vi.useRealTimers() })

    it('asks once more after the time an answer is kept, and a proxy set meanwhile is applied by the second answer', async () => {
      const { clock, asked, heard, proxied } = await stale()

      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      expect(asked, 'the question the mirror started').toHaveBeenCalledTimes(2)
      expect(heard, 'it said what the last one said').not.toHaveBeenCalled()
      expect(systemProxyAppliesNow(() => clock)).toBe(false)

      proxied()
      await vi.advanceTimersByTimeAsync(SNAPSHOT_TTL_MS - 1)
      expect(asked, 'not before the answer is that old').toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(1)

      expect(asked).toHaveBeenCalledTimes(3)
      expect(heard).toHaveBeenCalledTimes(1)
      expect(systemProxyAppliesNow(() => clock)).toBe(true)
    })

    it('asks no more than once for a change, whatever the answers say, and never loops', async () => {
      const { clock, asked, heard } = await stale()

      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(10 * SNAPSHOT_TTL_MS)

      expect(asked, 'the first question and the one more').toHaveBeenCalledTimes(3)
      expect(heard).not.toHaveBeenCalled()
    })

    it('asks once more when the first answer is new too, since it may be the answer to an earlier change, and no more than that', async () => {
      const { clock, asked, heard, proxied } = await stale()
      proxied()

      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(10 * SNAPSHOT_TTL_MS)

      expect(asked, 'the first question and the one more').toHaveBeenCalledTimes(3)
      expect(heard, 'the second answer says what the first did').toHaveBeenCalledTimes(1)
    })

    it('applies the proxy of a change that follows another within the time the session takes to read it: the first answer is the old one, the second the one before the last, and the one more is the last', async () => {
      vi.useFakeTimers()
      const clock = 1_000
      // The session reads one change late: it answers "a proxy" for the removal, "none" once it has read the removal, and "a proxy" once it has read the setting again.
      const replies = ['PROXY corp.example:3128', 'PROXY corp.example:3128', 'DIRECT', 'PROXY corp.example:3128']
      const asked = vi.fn(async () => replies.shift() ?? 'PROXY corp.example:3128')
      setSystemProxyProbe(asked)
      systemProxyAppliesNow(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      expect(systemProxyAppliesNow(() => clock)).toBe(true)

      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      expect(asked).toHaveBeenCalledTimes(3)
      expect(systemProxyAppliesNow(() => clock), 'the answer the session gave before it read the last change').toBe(false)

      await vi.advanceTimersByTimeAsync(SNAPSHOT_TTL_MS)

      expect(asked, 'one more for the last change, though the answer to it differed from the one before').toHaveBeenCalledTimes(4)
      expect(systemProxyAppliesNow(() => clock)).toBe(true)
    })

    it('owes the one more question for the last change only: a newer change takes back the one for the one before, and a new probe takes back every one', async () => {
      const { clock, asked } = await stale()

      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(SNAPSHOT_TTL_MS / 2)
      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      expect(asked, 'each change is asked at once').toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(SNAPSHOT_TTL_MS / 2)
      expect(asked, 'the one for the first change was taken back').toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(SNAPSHOT_TTL_MS / 2)
      expect(asked, 'the one for the last change came').toHaveBeenCalledTimes(4)

      systemProxyChanged(() => clock)
      await vi.advanceTimersByTimeAsync(0)
      setSystemProxyProbe(undefined)
      await vi.advanceTimersByTimeAsync(10 * SNAPSHOT_TTL_MS)
      expect(asked, 'a probe that is gone is asked nothing').toHaveBeenCalledTimes(5)
    })

    it('is owed for the question that follows one already on its way, when the change came while it was', async () => {
      vi.useFakeTimers()
      const clock = 1_000
      let answer = 'DIRECT'
      const releases: Array<() => void> = []
      const asked = vi.fn(async () => await new Promise<string>((resolve) => { releases.push(() => { resolve(answer) }) }))
      setSystemProxyProbe(asked)
      systemProxyAppliesNow(() => clock)
      systemProxyChanged(() => clock)
      expect(asked, 'one question is already being asked').toHaveBeenCalledTimes(1)

      releases[0]?.()
      await vi.advanceTimersByTimeAsync(0)
      expect(asked, 'the one that follows it').toHaveBeenCalledTimes(2)
      releases[1]?.()
      await vi.advanceTimersByTimeAsync(0)
      answer = 'PROXY corp.example:3128'
      await vi.advanceTimersByTimeAsync(SNAPSHOT_TTL_MS)
      expect(asked, 'and the one more, which says what the first answers did not').toHaveBeenCalledTimes(3)
      releases[2]?.()
      await vi.advanceTimersByTimeAsync(0)

      expect(systemProxyAppliesNow(() => clock)).toBe(true)
    })
  })
})
