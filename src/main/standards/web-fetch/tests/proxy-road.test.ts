import { describe, expect, it } from 'vitest'
import { foundFor } from '../../../../protocols/found-domains.js'
import type { FoundDomain } from '../../../../protocols/found-domains.js'
import { parseProxyAnswer, readRoadOf, roadOf, type ProxyResolver } from '../proxy-road.js'

const PUBLIC = '93.184.216.34'

/** A resolver that answers `names` and a public address for any other name, writing down each name it was asked. */
function resolver (names: Record<string, readonly string[] | Error> = {}): { resolveHost: ProxyResolver, asked: string[] } {
  const asked: string[] = []
  return {
    asked,
    resolveHost: async (name) => {
      asked.push(name)
      const answer = names[name] ?? [PUBLIC]
      if (answer instanceof Error) throw answer
      return answer
    }
  }
}

describe('how a proxy answer is read', () => {
  it('reads a list of entries separated by semicolons, in the forms the browser reports', () => {
    expect(parseProxyAnswer('DIRECT')).toEqual([{ direct: true }])
    expect(parseProxyAnswer('PROXY proxy.example:8080; DIRECT')).toEqual([{ direct: false, host: 'proxy.example' }, { direct: true }])
    expect(parseProxyAnswer('  https proxy.example:443 ;socks5 [2001:db8::1]:1080;SOCKS4 10.0.0.1:9;HTTP proxy.example;QUIC quic.example:443')).toEqual([
      { direct: false, host: 'proxy.example' }, { direct: false, host: '2001:db8::1' }, { direct: false, host: '10.0.0.1' }, { direct: false, host: 'proxy.example' }, { direct: false, host: 'quic.example' }
    ])
  })

  it('reads an entry it does not know as a proxy with no host, never as a direct road', () => {
    for (const text of ['TUNNEL proxy.example:443', 'PROXY', 'PROXY proxy.example:99999x', 'PROXY exa mple:80', 'PROXY proxy.example/path:80', 'PROXY [::1:80', 'WHAT 1.2.3.4:80', 'DIRECT now']) {
      expect(parseProxyAnswer(text), text).toEqual([{ direct: false, host: undefined }])
    }
  })

  it('reads nothing from an empty answer', () => {
    expect(parseProxyAnswer('')).toEqual([])
    expect(parseProxyAnswer(' ; ')).toEqual([])
  })
})

describe('the road a read leaves by, from the proxy the session has for its address', () => {
  it('is the server\'s own for DIRECT, for a list that starts with it, and for an answer that is missing or empty', async () => {
    const { resolveHost, asked } = resolver()
    for (const answer of ['DIRECT', ' DIRECT ', 'DIRECT; PROXY proxy.example:8080', undefined, '']) {
      expect(await roadOf(answer, resolveHost), String(answer)).toBe('server')
    }
    expect(asked, 'the proxy of a list that starts with DIRECT is judged all the same').toContain('proxy.example')
  })

  it('refuses a proxy on this computer, in every spelling of its address', async () => {
    const { resolveHost, asked } = resolver()
    for (const answer of [
      'PROXY 127.0.0.1:8080', 'PROXY localhost:8080', 'PROXY [::1]:8080', 'SOCKS5 127.0.0.1:1080', 'HTTPS 127.1.2.3:443', 'PROXY 0.0.0.0:80', 'PROXY [::ffff:127.0.0.1]:80',
      'PROXY 2130706433:80', 'PROXY 0x7f.1:80', 'PROXY printer.localhost:80'
    ]) {
      expect(await roadOf(answer, resolveHost), answer).toBe('inside-proxy')
    }
    expect(asked, 'no name is looked up for an address that is written out').toEqual([])
  })

  it('refuses a proxy on a local network, a link-local or a reserved address', async () => {
    const { resolveHost } = resolver()
    for (const answer of ['PROXY 192.168.1.5:3128', 'PROXY 10.0.0.2:8080', 'PROXY 172.16.4.4:80', 'HTTP 169.254.169.254:80', 'PROXY 100.64.0.1:80', 'SOCKS [fd00::1]:1080', 'PROXY [fe80::1]:80']) {
      expect(await roadOf(answer, resolveHost), answer).toBe('inside-proxy')
    }
  })

  it('refuses a proxy whose name resolves inside, to any one of several answers, to none, or not at all', async () => {
    const { resolveHost, asked } = resolver({
      'lan.proxy.example': ['192.168.1.5'], 'mixed.proxy.example': [PUBLIC, '10.0.0.1'], 'empty.proxy.example': [], 'gone.proxy.example': new Error('ENOTFOUND'), proxy: ['10.1.1.1']
    })
    for (const name of ['lan.proxy.example', 'mixed.proxy.example', 'empty.proxy.example', 'gone.proxy.example', 'proxy']) {
      expect(await roadOf(`PROXY ${name}:8080`, resolveHost), name).toBe('inside-proxy')
    }
    expect(asked).toEqual(['lan.proxy.example', 'mixed.proxy.example', 'empty.proxy.example', 'gone.proxy.example', 'proxy'])
  })

  it('refuses a proxy whose host is under a domain found for a proxy, without asking any resolver for it', async () => {
    // Chromium's launch rules refuse such a lookup only for a domain found before the browser started, so the proxy's host is judged by the record, which is live.
    const { resolveHost, asked } = resolver()
    const list: FoundDomain[] = [{ domain: '.tunnelled', carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on' }]
    const found = (host: string): boolean => foundFor(list, host) !== undefined
    for (const answer of ['PROXY hop.tunnelled:8080', 'SOCKS5 a.b.tunnelled:1080', 'HTTPS HOP.Tunnelled:443', 'DIRECT; PROXY hop.tunnelled:8080', 'PROXY proxy.example.net:8080; PROXY hop.tunnelled:8080']) {
      expect(await roadOf(answer, resolveHost, false, found), answer).toBe('inside-proxy')
    }
    expect(asked, 'the name is not looked up here, by Chromium or by anything else').not.toContain('hop.tunnelled')
    expect(await roadOf('PROXY proxy.example.net:8080', resolveHost, false, found), 'a proxy that is under no found domain is judged as before').toBe('proxied')
  })

  it('lets a proxy on a public host through, by name or by address, and names the road as the proxy\'s', async () => {
    const { resolveHost } = resolver()
    for (const answer of ['PROXY proxy.example.net:8080', 'HTTPS 93.184.216.34:443', 'SOCKS5 [2606:2800:220:1:248:1893:25c8:1946]:1080', 'PROXY proxy.example.net:8080; DIRECT']) {
      expect(await roadOf(answer, resolveHost), answer).toBe('proxied')
    }
  })

  it('judges the proxy of a script that answers a list, and refuses it when its first entry is inside', async () => {
    const { resolveHost } = resolver()
    expect(await roadOf('PROXY 10.0.0.2:3128; PROXY proxy.example.net:8080; DIRECT', resolveHost)).toBe('inside-proxy')
    expect(await roadOf('PROXY 127.0.0.1:8080; DIRECT', resolveHost)).toBe('inside-proxy')
  })

  it('refuses a list when a later entry is inside, since the session moves to the next entry when one does not answer', async () => {
    const { resolveHost } = resolver()
    expect(await roadOf('PROXY proxy.example.net:8080; PROXY 192.168.1.5:3128', resolveHost)).toBe('inside-proxy')
    expect(await roadOf('PROXY proxy.example.net:8080; DIRECT; SOCKS5 127.0.0.1:1080', resolveHost)).toBe('inside-proxy')
    expect(await roadOf('DIRECT; PROXY 10.0.0.2:3128', resolveHost)).toBe('inside-proxy')
  })

  it('refuses an entry it cannot read, since it cannot be judged', async () => {
    const { resolveHost } = resolver()
    for (const answer of ['TUNNEL proxy.example:443', 'PROXY', 'PROXY proxy.example.net:8080; WHAT 1.2.3.4:80', 'PROXY [fe80::1%eth0]:80', 'PROXY exa mple:80']) {
      expect(await roadOf(answer, resolveHost), answer).toBe('inside-proxy')
    }
  })

  it('judges the first entry the same whether it is written in lower case or upper case', async () => {
    const { resolveHost } = resolver()
    expect(await roadOf('proxy 127.0.0.1:8080', resolveHost)).toBe('inside-proxy')
    expect(await roadOf('proxy proxy.example.net:8080', resolveHost)).toBe('proxied')
  })

  it('judges every proxy of the list in order and stops at the first one that is inside', async () => {
    const { resolveHost, asked } = resolver({ 'b.example': ['10.0.0.1'] })
    expect(await roadOf('PROXY a.example:80; PROXY b.example:80; PROXY c.example:80', resolveHost)).toBe('inside-proxy')
    expect(asked).toEqual(['a.example', 'b.example'])
  })

  it('lets the open road through, judged by nothing, only when a test build opens it', async () => {
    const { resolveHost, asked } = resolver()
    expect(await roadOf('PROXY 127.0.0.1:8080', resolveHost), 'closed unless a test opens it').toBe('inside-proxy')
    expect(await roadOf('PROXY 127.0.0.1:8080', resolveHost, true)).toBe('unjudged')
    expect(await roadOf('PROXY proxy.example.net:8080', resolveHost, true)).toBe('unjudged')
    expect(await roadOf('DIRECT', resolveHost, true), 'a read with no proxy is judged by its connection whatever is open').toBe('server')
    expect(asked, 'with the road open the proxy is not looked at').toEqual([])
  })
})

describe('the road of a read, chosen in one place', () => {
  const answerOf = (text: string | undefined): { answer: () => Promise<string | undefined>, asked: () => number } => {
    let times = 0
    return { answer: async () => { times += 1; return text }, asked: () => times }
  }

  it('is the pinned road while the name relay runs and the request does not leave by a tunnel, whatever proxy the session names, and asks the session and the resolver nothing', async () => {
    for (const route of ['ordinary', 'direct'] as const) {
      for (const text of ['PROXY 127.0.0.1:8080', 'PROXY 192.168.1.5:3128', 'PROXY proxy.example.net:8080', 'DIRECT', undefined]) {
        const { answer, asked } = answerOf(text)
        const { resolveHost, asked: resolved } = resolver()
        expect(await readRoadOf({ route, relayRuns: true }, answer, resolveHost), `${route} ${String(text)}`).toBe('pinned')
        expect(asked(), 'the proxy of the session is nothing to a read whose address is pinned').toBe(0)
        expect(resolved).toEqual([])
      }
    }
  })

  it('is a tunnel\'s unjudged road through a tunnel, relay or not, and asks nothing', async () => {
    for (const relayRuns of [true, false]) {
      const { answer, asked } = answerOf('PROXY 127.0.0.1:8080')
      const { resolveHost, asked: resolved } = resolver()
      expect(await readRoadOf({ route: 'tunnel', relayRuns }, answer, resolveHost, true), String(relayRuns)).toBe('unjudged')
      expect(asked()).toBe(0)
      expect(resolved).toEqual([])
    }
  })

  it('is the road of the proxy the session names while the relay does not run, and a proxy on this computer or a local network is refused as it always was', async () => {
    const { resolveHost } = resolver()
    for (const route of ['ordinary', 'direct'] as const) {
      expect(await readRoadOf({ route, relayRuns: false }, async () => 'PROXY 127.0.0.1:8080', resolveHost), route).toBe('inside-proxy')
      expect(await readRoadOf({ route, relayRuns: false }, async () => 'PROXY 192.168.1.5:3128', resolveHost), route).toBe('inside-proxy')
      expect(await readRoadOf({ route, relayRuns: false }, async () => 'PROXY proxy.example.net:8080', resolveHost), route).toBe('proxied')
      expect(await readRoadOf({ route, relayRuns: false }, async () => 'DIRECT', resolveHost), route).toBe('server')
      expect(await readRoadOf({ route, relayRuns: false }, async () => undefined, resolveHost), 'a session that cannot say').toBe('server')
    }
  })

  it('keeps the open road of a test build for the proxy of the session, and never for the pinned road, which has no proxy to open', async () => {
    const { resolveHost } = resolver()
    expect(await readRoadOf({ route: 'ordinary', relayRuns: false }, async () => 'PROXY 127.0.0.1:8080', resolveHost, true)).toBe('unjudged')
    expect(await readRoadOf({ route: 'ordinary', relayRuns: true }, async () => 'PROXY 127.0.0.1:8080', resolveHost, true)).toBe('pinned')
  })
})
