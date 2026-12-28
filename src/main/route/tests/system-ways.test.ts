import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { setNameOutcomeAsker } from '../../verifier/name-outcome-asker.js'
import type { MirrorStatus } from '../proxy-mirror/mirror-status.js'
import { setMirrorStatusSource } from '../proxy-mirror/mirror-status.js'
import type { MirrorPass } from '../proxy-mirror/proxy-mirror.js'
import { forgetSystemProxy, noteSystemPass, onSystemProxyMoved, setSystemLook, setSystemRefresh, systemProxyKnown, systemUsesProxy, systemWayTo } from '../system-ways.js'

const status = (mode: MirrorStatus['mode']): MirrorStatus => ({ source: 'gnome', mode, state: 'system', reason: 'no-proxy' })
const pass = (mode: MirrorStatus['mode'], answers: readonly string[], revision = 1): MirrorPass => ({ status: status(mode), answers, revision })
const DIRECT = ['DIRECT', 'DIRECT']
const PROXY = ['PROXY proxy.test:3128', 'PROXY proxy.test:3128']

const found = vi.hoisted(() => ({ name: 'found.carried' }))
vi.mock('../found-names.js', () => ({ isFoundName: (host: string) => host.toLowerCase() === found.name }))

beforeEach(() => {
  setMirrorStatusSource(() => status('none'))
  routeDomains('.eth', '.shop')
})
afterEach(() => {
  forgetSystemProxy()
  setMirrorStatusSource(undefined)
  routeNothing()
})

/** A system that answers `answers` by URL, `otherwise` for the rest, and remembers what it was asked. */
function system (answers: Readonly<Record<string, string>>, otherwise = 'DIRECT'): { ask: (url: string) => Promise<string>, asked: string[] } {
  const asked: string[] = []
  return { asked, ask: async (url) => { asked.push(url); return answers[url] ?? otherwise } }
}

describe('an internet name a resolver above the engine answers', () => {
  const everyName = (): void => { NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }]) }
  afterEach(() => { setNameOutcomeAsker(undefined) })

  it('is put to the system where the chain leaves it to the engine', async () => {
    everyName()
    setNameOutcomeAsker(async () => ({ kind: 'engine' }))
    const { ask, asked } = system({})
    expect(await systemWayTo('api.example.com', 443, ask)).toEqual({ kind: 'direct' })
    expect(asked).toEqual(['https://api.example.com/'])
  })

  it('goes direct to an address the chain gave only where the system sends that address direct, and the system never hears the name', async () => {
    everyName()
    setNameOutcomeAsker(async () => ({ kind: 'address', addresses: ['93.184.216.34'] }))
    const direct = system({})
    expect(await systemWayTo('api.example.com', 443, direct.ask)).toEqual({ kind: 'direct' })
    expect(direct.asked).toEqual(['https://93.184.216.34/'])
    expect(await systemWayTo('api.example.com', 443, system({}, 'PROXY proxy.test:3128').ask)).toEqual({ kind: 'refused' })
  })

  it('is the engine\'s for the resolver itself, whose own question would otherwise wait for its answer, and for no other integration', async () => {
    const engine = (state: 'on' | 'off'): void => { NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'https://names.example#dns', state: 'on' }, { kind: 'engine', id: 'engine', state }] }]) }
    let asked = 0
    setNameOutcomeAsker(async () => { asked += 1; return { kind: 'stop', reason: 'stopped' } })
    engine('on')
    expect(await systemWayTo('dns.example.com', 443, system({}).ask, 'integration:https://names.example#dns')).toEqual({ kind: 'direct' })
    expect(asked).toBe(0)
    expect(await systemWayTo('dns.example.com', 443, system({}).ask, 'integration:https://other.example#dns')).toEqual({ kind: 'refused' })
    expect(await systemWayTo('dns.example.com', 443, system({}).ask, 'https://names.example')).toEqual({ kind: 'refused' })
    engine('off')
    expect(await systemWayTo('dns.example.com', 443, system({}).ask, 'integration:https://names.example#dns')).toEqual({ kind: 'refused' })
    expect(asked).toBe(3)
  })

  it('is refused where the chain answers anything else', async () => {
    everyName()
    setNameOutcomeAsker(async () => ({ kind: 'stop', reason: 'stopped' }))
    const { ask, asked } = system({})
    expect(await systemWayTo('api.example.com', 443, ask)).toEqual({ kind: 'refused' })
    expect(asked).toEqual([])
  })
})

describe('which way the system sends one connection', () => {
  it('is outside any proxy only when every address the connection may be for goes direct', async () => {
    const { ask, asked } = system({})
    expect(await systemWayTo('8.8.8.8', 4001, ask)).toEqual({ kind: 'direct' })
    expect(asked).toEqual(['https://8.8.8.8:4001/', 'http://8.8.8.8:4001/'])
    const split = system({ 'http://8.8.8.8:4001/': 'PROXY proxy.test:3128' })
    expect(await systemWayTo('8.8.8.8', 4001, split.ask)).toEqual({ kind: 'proxies', proxies: [{ scheme: 'http', host: 'proxy.test', port: 3128 }] })
  })

  it('asks about port 443 as the web does, and writes an IPv6 address in brackets', async () => {
    const { ask, asked } = system({}, 'SOCKS5 127.0.0.1:1080')
    expect(await systemWayTo('2001:4860:4860::8888', 443, ask)).toEqual({ kind: 'proxies', proxies: [{ scheme: 'socks5', host: '127.0.0.1', port: 1080 }] })
    expect(asked).toEqual(['https://[2001:4860:4860::8888]/'])
  })

  it('gives the proxies in the system\'s order, and never the DIRECT behind them', async () => {
    const { ask } = system({}, 'PROXY one.test:80; HTTPS two.test:443; DIRECT')
    expect(await systemWayTo('8.8.8.8', 443, ask)).toEqual({ kind: 'proxies', proxies: [{ scheme: 'http', host: 'one.test', port: 80 }, { scheme: 'https', host: 'two.test', port: 443 }] })
  })

  it('has an integration sign in with a name of its own at a Tor on this computer', async () => {
    const { ask } = system({}, 'SOCKS5 127.0.0.1:9050')
    expect(await systemWayTo('8.8.8.8', 443, ask)).toMatchObject({ kind: 'proxies', isolate: true })
  })

  it.each(['vitalik.eth', 'VITALIK.ETH', 'vitalik.eth.', 'a.b.eth', 'a.shop', 'found.carried', 'not a host', 'a'.repeat(254), '1.2.3.4/x', ''])('refuses %j without asking the system about it', async (host) => {
    const { ask, asked } = system({})
    expect(await systemWayTo(host, 443, ask)).toEqual({ kind: 'refused' })
    expect(asked).toEqual([])
  })

  it('is refused for every name, and for no address, while nobody has said which names Orivon serves', async () => {
    const { ask, asked } = system({})
    const table = vi.spyOn(NAME_ROUTER, 'hasTable').mockReturnValue(false)
    expect(await systemWayTo('ordinary.test', 443, ask)).toEqual({ kind: 'refused' })
    expect(asked).toEqual([])
    expect(await systemWayTo('8.8.8.8', 443, ask)).toEqual({ kind: 'direct' })
    table.mockRestore()
    expect(await systemWayTo('ordinary.test', 443, ask)).toEqual({ kind: 'direct' })
  })

  it('is refused when the system gives no answer, or one that cannot be followed', async () => {
    expect(await systemWayTo('8.8.8.8', 443, async () => { throw new Error('no session') })).toEqual({ kind: 'refused' })
    expect(await systemWayTo('8.8.8.8', 443, async () => 'nonsense')).toEqual({ kind: 'refused' })
    expect(await systemWayTo('8.8.8.8', 443, async () => 'QUIC proxy.test:443')).toEqual({ kind: 'refused' })
    vi.useFakeTimers()
    try {
      const silent = systemWayTo('8.8.8.8', 443, async () => await new Promise(() => {}))
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await silent).toEqual({ kind: 'refused' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('whether the system has a proxy', () => {
  it('has none when ordinary addresses go direct and no setting sends one address another way than the next', async () => {
    setMirrorStatusSource(() => status('detect'))
    expect(await systemUsesProxy(system({}).ask)).toBe(false)
    expect(systemProxyKnown()).toBe(false)
  })

  it('has one when an ordinary address goes through it', async () => {
    expect(await systemUsesProxy(system({ 'http://example.com/': 'PROXY proxy.test:3128' }).ask)).toBe(true)
    expect(systemProxyKnown()).toBe(true)
  })

  it.each(['script', 'manual', 'unsupported'] as const)('counts as one under a %s setting that sends ordinary addresses direct: another address may go elsewhere', async (mode) => {
    setMirrorStatusSource(() => status(mode))
    expect(await systemUsesProxy(system({}).ask)).toBe(true)
  })

  it.each([['nobody has read the settings yet', undefined], ['the read of them failed', status('unreadable')]])('counts as one while %s, whatever ordinary addresses do', async (_why, read) => {
    setMirrorStatusSource(read === undefined ? undefined : () => read)
    const { ask, asked } = system({})
    expect(await systemUsesProxy(ask)).toBe(true)
    expect(asked).toEqual([])
    expect(systemProxyKnown()).toBe(false)
  })

  it('has the settings read again before what runs without one goes on, and is told when that finds a script', async () => {
    let moves = 0
    const stop = onSystemProxyMoved(() => { moves += 1 })
    setSystemRefresh(async () => { noteSystemPass(pass('script', DIRECT)) })
    expect(await systemUsesProxy(system({}).ask)).toBe(false)
    expect(moves).toBe(1)
    stop()
  })

  it('counts as one when it cannot be told, and says nothing of what is known', async () => {
    expect(await systemUsesProxy(async () => { throw new Error('no session') })).toBe(true)
    expect(systemProxyKnown()).toBe(false)
  })
})

describe('a window held to a tunnel, whose mirror keeps no reading', () => {
  const held: MirrorStatus = { source: 'gnome', mode: 'unknown', state: 'system', reason: 'held' }
  beforeEach(() => { setMirrorStatusSource(() => held) })
  const read = (mode: MirrorStatus['mode']): void => { setSystemLook(async () => ({ ...held, mode })) }

  it('has no proxy where the settings read for the question name none, and applies nothing', async () => {
    let refreshed = 0
    setSystemRefresh(async () => { refreshed += 1 })
    read('none')
    expect(await systemUsesProxy(system({}).ask)).toBe(false)
    expect(refreshed).toBe(0)
  })

  it.each(['manual', 'script', 'unreadable'] as const)('counts as one under a %s setting', async (mode) => {
    read(mode)
    expect(await systemUsesProxy(system({}).ask)).toBe(true)
  })

  it('counts as one while nothing can read them', async () => {
    expect(await systemUsesProxy(system({}).ask)).toBe(true)
    setSystemLook(async () => { throw new Error('no settings') })
    expect(await systemUsesProxy(system({}).ask)).toBe(true)
  })
})

describe('a proxy that comes, goes or moves', () => {
  function heard (): { count: () => number, stop: () => void } {
    let moves = 0
    const stop = onSystemProxyMoved(() => { moves += 1 })
    return { count: () => moves, stop }
  }

  it('is said once for each change and never for a pass that saw the same', () => {
    const moves = heard()
    noteSystemPass(pass('none', DIRECT))
    expect(moves.count()).toBe(0)
    noteSystemPass(pass('manual', PROXY))
    noteSystemPass(pass('manual', PROXY))
    expect(moves.count()).toBe(1)
    noteSystemPass(pass('manual', ['PROXY other.test:3128', 'PROXY other.test:3128']))
    expect(moves.count()).toBe(2)
    noteSystemPass(pass('none', DIRECT))
    expect(moves.count()).toBe(3)
    moves.stop()
    noteSystemPass(pass('manual', PROXY))
    expect(moves.count()).toBe(3)
  })

  it('is heard when an integration\'s own question is the first to find it', async () => {
    const moves = heard()
    noteSystemPass(pass('none', DIRECT))
    await systemUsesProxy(system({}, 'PROXY proxy.test:3128').ask)
    expect(moves.count()).toBe(1)
    moves.stop()
  })

  it('is not said for a question that got no answer, a failed read of a script, or a script that answers otherwise each time', () => {
    const moves = heard()
    noteSystemPass(pass('script', PROXY))
    expect(moves.count()).toBe(1)
    noteSystemPass(pass('script', ['unanswered', 'DIRECT']))
    noteSystemPass(pass('unreadable', PROXY))
    noteSystemPass(pass('script', DIRECT))
    expect(moves.count()).toBe(1)
    moves.stop()
  })

  it('is said when the exceptions of a proxy, or the text or address of a script, changed and ordinary addresses go as before', () => {
    for (const mode of ['manual', 'script'] as const) {
      forgetSystemProxy()
      const moves = heard()
      noteSystemPass(pass(mode, PROXY, 1))
      noteSystemPass(pass(mode, PROXY, 1))
      noteSystemPass(pass(mode, PROXY, 2))
      expect(moves.count()).toBe(2)
      moves.stop()
    }
  })

  it('is said for a script although the ordinary addresses got no answer', () => {
    const moves = heard()
    noteSystemPass(pass('script', ['unanswered', 'unanswered']))
    expect(moves.count()).toBe(1)
    moves.stop()
  })
})

describe('a move told before the settings are read', () => {
  it('is told again when the read says what they are, as the same proxy only while ordinary addresses go the same way', () => {
    const told: boolean[] = []
    const stop = onSystemProxyMoved((settled) => { told.push(settled) })
    const OTHER = ['PROXY other.test:3128', 'PROXY other.test:3128']
    noteSystemPass(pass('unknown', PROXY, 1))
    noteSystemPass(pass('manual', PROXY, 2))
    noteSystemPass(pass('manual', PROXY, 3))
    noteSystemPass(pass('unknown', OTHER, 3))
    noteSystemPass(pass('manual', PROXY, 4))
    expect(told).toEqual([false, true, false, false, false])
    stop()
  })
})

describe('one read that failed, of settings that send ordinary addresses as before', () => {
  it.each(['manual', 'unsupported'] as const)('is no move of a proxy that is %s', (mode) => {
    let moves = 0
    noteSystemPass(pass(mode, PROXY, 3))
    const stop = onSystemProxyMoved(() => { moves += 1 })
    noteSystemPass(pass('unreadable', PROXY, 3))
    noteSystemPass(pass(mode, PROXY, 3))
    stop()
    expect(moves).toBe(0)
  })
})
