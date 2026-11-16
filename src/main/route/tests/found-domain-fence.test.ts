import { describe, expect, it } from 'vitest'
import type { WebRequestFilter } from 'electron'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import { foundFor } from '../../../protocols/found-domains.js'
import type { BeforeRequestHandler, WebRequestHandlerHandle } from '../../sessions/web-request-owner.js'
import { createFoundDomainFence, FENCE_FILTER_URLS, foundRefusal } from '../found-domain-fence.js'
import type { SessionRoute } from '../found-domain-fence.js'
import { loadRefusals } from '../load-refusals.js'

const PROXY = '127.0.0.1:9050'
const PRINCIPAL = 'integration:https://tunnel.example/'

const found = (domain: string, carrier: FoundDomain['carrier'], state: FoundDomain['state'] = 'on'): FoundDomain => ({ domain, carrier, foundAt: 1, state })
const viaProxy = found('.tunnelled', { kind: 'socks5', address: PROXY })
const viaTunnel = found('.hidden', { kind: 'integration', principal: PRINCIPAL })

describe('which sessions a found domain is fenced to', () => {
  it('lets a session on the proxy open a name under a domain found for the proxy', () => {
    expect(foundRefusal(viaProxy, 'socks5', undefined)).toBeUndefined()
    expect(foundRefusal(viaProxy, 'socks5', PRINCIPAL)).toBeUndefined()
  })

  it.each<[string, SessionRoute]>([['Nym', 'nym'], ['a tunnel integration', 'integration'], ['no tunnel', undefined], ['a stopped session', 'held']])('refuses it in a session on %s, naming the proxy', (_name, via) => {
    expect(foundRefusal(viaProxy, via, PRINCIPAL)).toBe('found-proxy')
  })

  it('lets a session on the tunnel integration the domain was found for open it, and no other', () => {
    expect(foundRefusal(viaTunnel, 'integration', PRINCIPAL)).toBeUndefined()
    expect(foundRefusal(viaTunnel, 'integration', 'integration:https://other.example/'), 'another integration is active').toBe('found-tunnel')
    expect(foundRefusal(viaTunnel, 'integration', undefined), 'none is active').toBe('found-tunnel')
  })

  it.each<[string, SessionRoute]>([['the proxy', 'socks5'], ['Nym', 'nym'], ['no tunnel', undefined], ['a stopped session', 'held']])('refuses a domain found for a tunnel integration in a session on %s', (_name, via) => {
    expect(foundRefusal(viaTunnel, via, PRINCIPAL)).toBe('found-tunnel')
  })

  it('refuses a domain that is switched off on every route, the carrier\'s included', () => {
    const off = found('.tunnelled', { kind: 'socks5', address: PROXY }, 'off')
    for (const via of ['socks5', 'nym', 'integration', 'held', undefined] as const) expect(foundRefusal(off, via, PRINCIPAL), String(via)).toBe('found-off')
    expect(foundRefusal(found('.hidden', { kind: 'integration', principal: PRINCIPAL }, 'off'), 'integration', PRINCIPAL)).toBe('found-off')
  })

  it('has nothing to say about a host under no found domain', () => {
    expect(foundRefusal(undefined, 'nym', PRINCIPAL)).toBeUndefined()
  })
})

describe('which hosts fall under a found domain', () => {
  const list = [viaProxy, viaTunnel]

  it.each(['shop.tunnelled', 'a.b.tunnelled', 'SHOP.TUNNELLED', 'shop.tunnelled.', 'shop.tunnelled..', 'shop。tunnelled', 'tunnelled'])('reads %s as under .tunnelled', (host) => {
    // `tunnelled` alone is one label: no name, no domain.
    expect(foundFor(list, host)?.domain, host).toBe(host === 'tunnelled' ? undefined : '.tunnelled')
  })

  it.each(['example.com', 'tunnelled.example', 'tunnelled-shop.example', 'shop.tunnelled.example', '127.0.0.1', '[::1]', 'localhost'])('does not read %s as under a found domain', (host) => {
    expect(foundFor(list, host), host).toBeUndefined()
  })
})

interface Registered { readonly target: object, readonly filter: WebRequestFilter, readonly order: number, readonly matches: (url: string) => boolean, readonly run: BeforeRequestHandler }

/** An owner per target that only records what is added, in order. */
function recorder (): { registered: Registered[], ownerOf: (target: object) => { onBeforeRequest: (order: number, filter: WebRequestFilter, matches: (url: string) => boolean, run: BeforeRequestHandler) => WebRequestHandlerHandle } } {
  const registered: Registered[] = []
  return {
    registered,
    ownerOf: (target) => ({
      onBeforeRequest: (order, filter, matches, run) => {
        registered.push({ target, filter, order, matches, run })
        return { remove: () => {} }
      }
    })
  }
}

const details = (url: string, resourceType = 'mainFrame', webContentsId: number | undefined = 5): Parameters<BeforeRequestHandler>[0] => ({ url, resourceType, webContentsId }) as unknown as Parameters<BeforeRequestHandler>[0]
const PASSED = { passed: true } as never

interface World { list: FoundDomain[], via: Map<object, SessionRoute>, principal: string | undefined, lines: string[], reads: number }

function fenceWith (world: World, present = true) {
  const rec = recorder()
  const fence = createFoundDomainFence<object>({
    found: () => present ? { list: () => { world.reads += 1; return world.list }, foundFor: (host) => foundFor(world.list, host) } : undefined,
    viaOf: (target) => world.via.get(target),
    principal: () => world.principal,
    ownerOf: rec.ownerOf,
    log: (line) => { world.lines.push(line) }
  })
  return { fence, rec }
}

const worldOf = (...list: FoundDomain[]): World => ({ list, via: new Map(), principal: PRINCIPAL, lines: [], reads: 0 })

describe('the guard on a session', () => {
  it('registers one handler, ahead of the hold on a name on the integration path, for every page scheme and any host', () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const session = {}
    fence.attach(session)
    expect(rec.registered).toHaveLength(1)
    expect(rec.registered[0]?.order).toBe(0)
    expect(rec.registered[0]?.filter.urls).toEqual(['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'])
    expect(rec.registered[0]?.filter.urls).toEqual([...FENCE_FILTER_URLS])
  })

  it('takes a session once', () => {
    const { fence, rec } = fenceWith(worldOf(viaProxy))
    const session = {}
    fence.attach(session)
    fence.attach(session)
    expect(rec.registered).toHaveLength(1)
  })

  it('cancels a name under a found domain in a session that is not on its proxy, for any scheme and resource type, and passes it on the proxy', () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const direct = {}
    const proxied = {}
    world.via.set(proxied, 'socks5')
    fence.attach(direct)
    fence.attach(proxied)
    const [onDirect, onProxy] = rec.registered
    for (const url of ['http://shop.tunnelled/', 'https://shop.tunnelled./a', 'ws://SHOP.TUNNELLED/s', 'wss://a.b.tunnelled:8443/s']) {
      expect(onDirect?.matches(url), url).toBe(true)
      expect(onDirect?.run(details(url, 'script'), PASSED), url).toEqual({ cancel: true })
      expect(onProxy?.matches(url), url).toBe(false)
      expect(onProxy?.run(details(url), PASSED), url).toBe(PASSED)
    }
  })

  it('has no opinion about a host under no found domain, an address or a scheme the filter does not name', () => {
    const { fence, rec } = fenceWith(worldOf(viaProxy))
    fence.attach({})
    for (const url of ['https://example.com/', 'https://tunnelled.example/', 'http://127.0.0.1:3000/', 'http://[::1]/', 'ftp://shop.tunnelled/', 'file:///shop.tunnelled', 'not a url']) expect(rec.registered[0]?.matches(url), url).toBe(false)
  })

  it('follows the record as it stands at each request, and the active tunnel integration as well', () => {
    const world = worldOf()
    const { fence, rec } = fenceWith(world)
    const session = {}
    world.via.set(session, 'integration')
    fence.attach(session)
    const guard = rec.registered[0]
    expect(guard?.matches('https://shop.hidden/')).toBe(false)
    world.list = [viaTunnel]
    expect(guard?.matches('https://shop.hidden/'), 'found after the session was attached, and the integration is active').toBe(false)
    world.principal = 'integration:https://other.example/'
    expect(guard?.matches('https://shop.hidden/'), 'another integration took its place').toBe(true)
    world.principal = PRINCIPAL
    world.list = [found('.hidden', { kind: 'integration', principal: PRINCIPAL }, 'off')]
    expect(guard?.matches('https://shop.hidden/'), 'switched off').toBe(true)
    world.list = []
    expect(guard?.matches('https://shop.hidden/'), 'forgotten').toBe(false)
  })

  it('reads no host while no domain is found, and none while the record does not exist', () => {
    const world = worldOf()
    const { fence, rec } = fenceWith(world)
    fence.attach({})
    expect(rec.registered[0]?.matches('https://shop.tunnelled/')).toBe(false)
    const absent = fenceWith(worldOf(viaProxy), false)
    absent.fence.attach({})
    expect(absent.rec.registered[0]?.matches('https://shop.tunnelled/')).toBe(false)
  })

  it('remembers a cancelled main-frame load for the sheet, with the words of why, and a subresource not at all', () => {
    const world = worldOf(viaProxy, viaTunnel, found('.shut', { kind: 'socks5', address: PROXY }, 'off'))
    const { fence, rec } = fenceWith(world)
    fence.attach({})
    const guard = rec.registered[0]
    guard?.run(details('https://shop.tunnelled/', 'mainFrame', 71), PASSED)
    guard?.run(details('https://shop.hidden/', 'mainFrame', 72), PASSED)
    guard?.run(details('https://shop.shut/', 'mainFrame', 73), PASSED)
    guard?.run(details('https://shop.tunnelled/a.js', 'script', 74), PASSED)
    guard?.run(details('https://shop.tunnelled/', 'mainFrame', undefined), PASSED)
    expect(loadRefusals.claims(71, 'https://shop.tunnelled/')).toBe('found-proxy')
    expect(loadRefusals.claims(72, 'https://shop.hidden/')).toBe('found-tunnel')
    expect(loadRefusals.claims(73, 'https://shop.shut/')).toBe('found-off')
    expect(loadRefusals.claims(74, 'https://shop.tunnelled/a.js')).toBeUndefined()
  })

  it('writes one line for a cancelled main-frame load that names the domain and the reason and no host, and caps them in a minute', () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    fence.attach({})
    for (let i = 0; i < 30; i += 1) rec.registered[0]?.run(details(`https://shop${String(i)}.tunnelled/`, 'mainFrame', 80 + i), PASSED)
    expect(world.lines.length).toBeGreaterThan(0)
    expect(world.lines.length).toBeLessThan(30)
    expect(world.lines[0]).toContain('.tunnelled')
    expect(world.lines.join('\n')).not.toContain('shop')
  })
})
