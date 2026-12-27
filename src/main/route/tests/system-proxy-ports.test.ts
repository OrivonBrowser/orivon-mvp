import { hostname } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
import { createSystemProxyPorts, ORDINARY_URLS, PORTS_ASK_MS, PORTS_TTL_MS } from '../system-proxy-ports.js'

const portsFor = async (answer: string): Promise<number[]> => [...await createSystemProxyPorts(async () => answer)()]

// T20: a site that listens on the port of the person's own proxy while its program is down is sent what every program hands the proxy.
describe('the ports of this computer the system names its proxy on', () => {
  it('are none where the system names no proxy, or one on another computer', async () => {
    expect(await portsFor('DIRECT')).toEqual([])
    expect(await portsFor('PROXY corp.example:3128; SOCKS5 192.0.2.7:1080')).toEqual([])
  })

  it('are read in every spelling of this computer, every proxy of the list among them', async () => {
    for (const host of ['127.0.0.1', '127.8.8.8', 'localhost', 'LOCALHOST', 'proxy.localhost', '[::1]', '0.0.0.0', '[::]', hostname()]) expect(await portsFor(`PROXY ${host}:27890`), host).toEqual([27_890])
    expect(await portsFor('PROXY corp.example:3128; SOCKS5 127.0.0.1:9050; HTTPS localhost; DIRECT')).toEqual([9050, 443])
  })

  it('are read for each kind of address, since the settings may name a proxy for each', async () => {
    const answers: Record<string, string> = { 'https://example.com/': 'PROXY 127.0.0.1:1111', 'http://example.com/': 'PROXY 127.0.0.1:2222', 'wss://example.com/': 'SOCKS5 127.0.0.1:3333' }
    expect([...await createSystemProxyPorts(async (url) => answers[url] ?? 'DIRECT')()].sort()).toEqual([1111, 2222, 3333])
  })

  it('are asked for once in a while, side by side callers sharing the question, and follow a proxy that moved', async () => {
    let clock = 0
    let answer = 'PROXY 127.0.0.1:1111'
    const ask = vi.fn(async () => answer)
    const ports = createSystemProxyPorts(ask, () => clock)
    await Promise.all([ports(), ports(), ports()])
    expect(ask).toHaveBeenCalledTimes(ORDINARY_URLS.length)
    answer = 'PROXY 127.0.0.1:2222'
    clock = PORTS_TTL_MS - 1
    expect([...await ports()]).toEqual([1111])
    clock = PORTS_TTL_MS
    expect([...await ports()]).toEqual([2222])
    answer = 'DIRECT'
    clock = 2 * PORTS_TTL_MS
    expect([...await ports()]).toEqual([])
  })

  it('are freed for the kinds of address the system answers for, whatever becomes of another', async () => {
    let clock = 0
    let answer = 'PROXY 127.0.0.1:1111'
    const ports = createSystemProxyPorts(async (url) => { if (url.startsWith('wss:')) throw new Error('not asked about'); return answer }, () => clock)
    expect([...await ports()]).toEqual([1111])
    answer = 'DIRECT'
    clock = PORTS_TTL_MS
    expect([...await ports()]).toEqual([])
  })

  it('stay held while a question gets no answer, whether it fails or never ends, and none are held before the first one', async () => {
    vi.useFakeTimers()
    try {
      let clock = 0
      let ask = async (): Promise<string> => { throw new Error('no session yet') }
      const ports = createSystemProxyPorts(async () => await ask(), () => clock)
      expect([...await ports()]).toEqual([])
      ask = async () => 'PROXY 127.0.0.1:1111'
      clock = PORTS_TTL_MS
      expect([...await ports()]).toEqual([1111])
      ask = async () => await new Promise<string>(() => {})
      clock = 2 * PORTS_TTL_MS
      const waiting = ports()
      await vi.advanceTimersByTimeAsync(PORTS_ASK_MS)
      expect([...await waiting]).toEqual([1111])
    } finally {
      vi.useRealTimers()
    }
  })
})
