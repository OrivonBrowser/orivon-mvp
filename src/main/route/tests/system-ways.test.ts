import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MirrorStatus } from '../proxy-mirror/mirror-status.js'
import { setMirrorStatusSource } from '../proxy-mirror/mirror-status.js'
import { forgetSystemProxy, noteSystemPass, onSystemProxyMoved, systemProxyKnown, systemUsesProxy, systemWayTo } from '../system-ways.js'

const status = (mode: MirrorStatus['mode']): MirrorStatus => ({ source: 'gnome', mode, state: 'system', reason: 'no-proxy' })
const DIRECT = ['DIRECT', 'DIRECT']
const PROXY = ['PROXY proxy.test:3128', 'PROXY proxy.test:3128']

beforeEach(() => { setMirrorStatusSource(() => status('none')) })
afterEach(() => {
  forgetSystemProxy()
  setMirrorStatusSource(undefined)
})

/** A system that answers `answers` by URL, `otherwise` for the rest, and remembers what it was asked. */
function system (answers: Readonly<Record<string, string>>, otherwise = 'DIRECT'): { ask: (url: string) => Promise<string>, asked: string[] } {
  const asked: string[] = []
  return { asked, ask: async (url) => { asked.push(url); return answers[url] ?? otherwise } }
}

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

  it('has the node sign in with a name of its own at a Tor on this computer', async () => {
    const { ask } = system({}, 'SOCKS5 127.0.0.1:9050')
    expect(await systemWayTo('8.8.8.8', 443, ask)).toMatchObject({ kind: 'proxies', isolate: true })
  })

  it.each(['vitalik.eth', 'VITALIK.ETH', 'vitalik.eth.', 'a.b.eth', 'example.onion', 'not a host', 'a'.repeat(254), '1.2.3.4/x', ''])('refuses %j without asking the system about it', async (host) => {
    const { ask, asked } = system({})
    expect(await systemWayTo(host, 443, ask)).toEqual({ kind: 'refused' })
    expect(asked).toEqual([])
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

  it('counts as one while nobody has read the settings yet, whatever ordinary addresses do', async () => {
    setMirrorStatusSource(undefined)
    const { ask, asked } = system({})
    expect(await systemUsesProxy(ask)).toBe(true)
    expect(asked).toEqual([])
    expect(systemProxyKnown()).toBe(false)
  })

  it('counts as one when it cannot be told, and says nothing of what is known', async () => {
    expect(await systemUsesProxy(async () => { throw new Error('no session') })).toBe(true)
    expect(systemProxyKnown()).toBe(false)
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
    noteSystemPass({ status: status('none'), answers: DIRECT })
    expect(moves.count()).toBe(0)
    noteSystemPass({ status: status('manual'), answers: PROXY })
    noteSystemPass({ status: status('manual'), answers: PROXY })
    expect(moves.count()).toBe(1)
    noteSystemPass({ status: status('manual'), answers: ['PROXY other.test:3128', 'PROXY other.test:3128'] })
    expect(moves.count()).toBe(2)
    noteSystemPass({ status: status('none'), answers: DIRECT })
    expect(moves.count()).toBe(3)
    moves.stop()
    noteSystemPass({ status: status('manual'), answers: PROXY })
    expect(moves.count()).toBe(3)
  })

  it('is heard when a node\'s own question is the first to find it', async () => {
    const moves = heard()
    noteSystemPass({ status: status('none'), answers: DIRECT })
    await systemUsesProxy(system({}, 'PROXY proxy.test:3128').ask)
    expect(moves.count()).toBe(1)
    moves.stop()
  })

  it('is not said for a question that got no answer, a failed read of a script, or a script that answers otherwise each time', () => {
    const moves = heard()
    noteSystemPass({ status: status('script'), answers: PROXY })
    expect(moves.count()).toBe(1)
    noteSystemPass({ status: status('script'), answers: ['unanswered', 'DIRECT'] })
    noteSystemPass({ status: status('unreadable'), answers: PROXY })
    noteSystemPass({ status: status('script'), answers: DIRECT })
    expect(moves.count()).toBe(1)
    moves.stop()
  })
})
