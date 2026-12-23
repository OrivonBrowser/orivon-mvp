import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WebRequestFilter } from 'electron'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import { foundFor, foundRowId } from '../../../protocols/found-domains.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { composeWebRequest } from '../../sessions/web-request-compose.js'
import type { OrderedHandler } from '../../sessions/web-request-compose.js'
import type { BeforeRequestHandler, WebRequestHandlerHandle } from '../../sessions/web-request-owner.js'
import { createFoundDomainFence, createFoundDomainJudge, FENCE_FILTER_URLS, FENCE_ORDER, foundRefusal } from '../found-domain-fence.js'
import type { SessionRoute } from '../found-domain-fence.js'
import { loadRefusals } from '../load-refusals.js'
import { HOLD_GUARD_ORDER } from '../name-hold-guard.js'
import { namesVerifierHost, VERIFIER_NAME_GUARD_ORDER, verifierNameGuard } from '../verifier-name-guard.js'

const PROXY = '127.0.0.1:9050'
const PRINCIPAL = 'integration:https://tunnel.example/'
/** The tunnel key `nym` is an installed integration's like any other: a session on it is supplied by that integration, never by another tunnel's. */
const NYM_PRINCIPAL = 'integration:https://mixnet.example#mixnet'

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

  it.each<[string, SessionRoute]>([['the proxy', 'socks5'], ['another tunnel', 'nym'], ['no tunnel', undefined], ['a stopped session', 'held']])('refuses a domain found for a tunnel integration in a session on %s', (_name, via) => {
    expect(foundRefusal(viaTunnel, via, via === 'nym' ? NYM_PRINCIPAL : PRINCIPAL)).toBe('found-tunnel')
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

interface World {
  list: FoundDomain[]
  via: Map<object, SessionRoute>
  principal: string | undefined
  lines: string[]
  reads: number
  /** The sessions whose proxy is being changed, or was changed by a call that outlasted the wait for it. */
  changing: Set<object>
  /** Resolves when the change of the session's proxy ends, or rejects when it outlasts the wait. */
  settled: (target: object) => Promise<void>
}

function fenceWith (world: World, present = true) {
  const rec = recorder()
  const fence = createFoundDomainFence<object>({
    found: () => present ? { list: () => { world.reads += 1; return world.list }, foundFor: (host) => foundFor(world.list, host) } : undefined,
    viaOf: (target) => world.via.get(target),
    principal: (via) => via === 'nym' ? NYM_PRINCIPAL : world.principal,
    changing: (target) => world.changing.has(target),
    settled: async (target) => { await world.settled(target) },
    ownerOf: rec.ownerOf,
    log: (line) => { world.lines.push(line) }
  })
  return { fence, rec }
}

const worldOf = (...list: FoundDomain[]): World => ({ list, via: new Map(), principal: PRINCIPAL, lines: [], reads: 0, changing: new Set(), settled: async () => {} })

describe('the guard on a session', () => {
  it('registers one handler, between the hold on a session not yet pointed and the guard for names the verifier serves, for every page scheme and any host', () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const session = {}
    fence.attach(session)
    expect(rec.registered).toHaveLength(1)
    // The hold on a session not yet pointed (-1) and the main-frame guard (-2) run before it; the guard for names the verifier serves, and the hold on a name on the integration path after it.
    expect(rec.registered[0]?.order).toBe(FENCE_ORDER)
    expect(FENCE_ORDER).toBeGreaterThan(-1)
    expect(FENCE_ORDER).toBeLessThan(VERIFIER_NAME_GUARD_ORDER)
    expect(FENCE_ORDER).toBeLessThan(HOLD_GUARD_ORDER)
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

describe('beside the guard for names the verifier serves, in a session that follows the system', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  /** What the sheet over the tab is told when `url` is asked for in a session that follows the computer's proxy, through the handlers in the order each registered at runs them. */
  async function sheetFor (world: World, url: string, webContentsId: number): Promise<string | undefined> {
    const { fence, rec } = fenceWith(world)
    fence.attach({})
    const fenced = rec.registered[0] as Registered
    const verifier = verifierNameGuard({ followsSystem: () => true, ask: async () => 'DIRECT', note: () => {} })
    // Listed the other way round from the order they run in, so that only the orders decide.
    const handlers: Array<OrderedHandler<Parameters<BeforeRequestHandler>[0], Awaited<ReturnType<BeforeRequestHandler>>>> = [
      { order: VERIFIER_NAME_GUARD_ORDER, matches: namesVerifierHost, run: verifier as BeforeRequestHandler },
      { order: fenced.order, matches: fenced.matches, run: fenced.run }
    ]
    const result = await composeWebRequest(handlers, details(url, 'mainFrame', webContentsId), url, {}, (outcome) => outcome.cancel === true, () => {})
    expect(result, url).toEqual({ cancel: true })
    return loadRefusals.claims(webContentsId, url)
  }

  it.each(['http://shop.tunnelled/', 'https://shop.tunnelled/'])('says a domain switched off is switched off for %s, never that the name opens only over https or that the proxy could not be told', async (url) => {
    // A domain switched off is put on the integration path with no row asked, which is a name the verifier serves.
    NAME_ROUTER.setGroups([{ key: '.tunnelled', rows: [{ kind: 'engine', id: foundRowId('.tunnelled'), state: 'off' }] }])
    expect(namesVerifierHost(url)).toBe(true)
    expect(await sheetFor(worldOf(found('.tunnelled', { kind: 'socks5', address: PROXY }, 'off')), url, 90)).toBe('found-off')
  })
})

describe('a session whose proxy is being changed', () => {
  /** A session the controller last recorded as `recorded`, whose change of proxy ends when the returned function is called, the controller then recording `afterwards`. */
  function changingSession (world: World, recorded: SessionRoute, afterwards: SessionRoute): { session: object, end: () => void, pending: () => boolean } {
    const session = {}
    world.via.set(session, recorded)
    world.changing.add(session)
    let end = (): void => {}
    world.settled = async () => { await new Promise<void>((resolve) => { end = resolve }) }
    return { session, end: () => { if (afterwards === undefined) world.via.delete(session); else world.via.set(session, afterwards); world.changing.delete(session); end() }, pending: () => world.changing.has(session) }
  }
  const tick = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }

  it('is not passed a name because the controller still records it as on the proxy: it waits for the change, and a session that left the proxy has the name cancelled', async () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const change = changingSession(world, 'socks5', undefined)
    fence.attach(change.session)
    const guard = rec.registered[0]
    expect(guard?.matches('https://shop.tunnelled/'), 'the recorded route is not trusted while the session changes').toBe(true)
    const outcome = guard?.run(details('https://shop.tunnelled/', 'mainFrame', 91), PASSED)
    let decided = false
    void Promise.resolve(outcome).then(() => { decided = true })
    await tick()
    expect(decided, 'nothing is decided while the change is under way').toBe(false)
    change.end()
    expect(await outcome).toEqual({ cancel: true })
    expect(loadRefusals.claims(91, 'https://shop.tunnelled/')).toBe('found-proxy')
  })

  it('passes a name once a change that brought the session onto the proxy ends', async () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const change = changingSession(world, undefined, 'socks5')
    fence.attach(change.session)
    const guard = rec.registered[0]
    expect(guard?.matches('https://shop.tunnelled/')).toBe(true)
    const outcome = guard?.run(details('https://shop.tunnelled/'), PASSED)
    await tick()
    change.end()
    expect(await outcome).toBe(PASSED)
    expect(guard?.matches('https://shop.tunnelled/'), 'the session is settled and on the proxy').toBe(false)
  })

  it('does the same for a tunnel integration, which the session leaves for another route or comes up through', async () => {
    const world = worldOf(viaTunnel)
    const { fence, rec } = fenceWith(world)
    const leaving = changingSession(world, 'integration', 'nym')
    fence.attach(leaving.session)
    const outcome = rec.registered[0]?.run(details('https://shop.hidden/', 'mainFrame', 92), PASSED)
    await tick()
    leaving.end()
    expect(await outcome).toEqual({ cancel: true })
    expect(loadRefusals.claims(92, 'https://shop.hidden/')).toBe('found-tunnel')
  })

  it('cancels the name when the change outlasts the wait for it, however the session was recorded', async () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const session = {}
    world.via.set(session, 'socks5')
    world.changing.add(session)
    world.settled = async () => { throw new Error('the session\'s proxy was still being set') }
    fence.attach(session)
    expect(await rec.registered[0]?.run(details('https://shop.tunnelled/', 'mainFrame', 93), PASSED)).toEqual({ cancel: true })
    expect(loadRefusals.claims(93, 'https://shop.tunnelled/')).toBe('found-proxy')
  })

  it('cancels the name when the last change of the session ran longer than anyone waited for it, which leaves what was recorded unknown', async () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const session = {}
    world.via.set(session, 'socks5')
    // No change is under way, so there is nothing to wait for, and the session still counts as changing.
    world.changing.add(session)
    fence.attach(session)
    expect(await rec.registered[0]?.run(details('https://shop.tunnelled/', 'mainFrame', 94), PASSED)).toEqual({ cancel: true })
    expect(loadRefusals.claims(94, 'https://shop.tunnelled/')).toBe('found-proxy')
  })

  it('cancels a domain switched off without waiting for a change that says nothing about it', async () => {
    const world = worldOf(found('.tunnelled', { kind: 'socks5', address: PROXY }, 'off'))
    const { fence, rec } = fenceWith(world)
    const change = changingSession(world, 'socks5', 'socks5')
    let waited = false
    const settled = world.settled
    world.settled = async (target) => { waited = true; await settled(target) }
    fence.attach(change.session)
    expect(rec.registered[0]?.run(details('https://shop.tunnelled/', 'mainFrame', 95), PASSED)).toEqual({ cancel: true })
    expect(waited).toBe(false)
    expect(loadRefusals.claims(95, 'https://shop.tunnelled/')).toBe('found-off')
  })

  it('leaves a name under no found domain alone while the session changes', () => {
    const world = worldOf(viaProxy)
    const { fence, rec } = fenceWith(world)
    const change = changingSession(world, 'socks5', undefined)
    fence.attach(change.session)
    expect(rec.registered[0]?.matches('https://example.com/')).toBe(false)
  })
})

// A session that sets its own request listener, as the embedded-page session does, asks the judge itself: the same decision the fence takes from the web-request owner.
describe('the judge, asked by a session that sets its own listener', () => {
  function judgeWith (world: World) {
    return createFoundDomainJudge<object>({
      found: () => ({ list: () => world.list, foundFor: (host) => foundFor(world.list, host) }),
      viaOf: (target) => world.via.get(target),
      principal: (via) => via === 'nym' ? NYM_PRINCIPAL : world.principal,
      changing: (target) => world.changing.has(target),
      settled: async (target) => { await world.settled(target) },
      log: (line) => { world.lines.push(line) }
    })
  }
  const tick = async (): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, 0) }) }
  const request = (url: string, resourceType = 'mainFrame', webContentsId: number | undefined = 5): { url: string, resourceType: string, webContentsId: number | undefined } => ({ url, resourceType, webContentsId })

  it('refuses a name under a found domain in a session that is on no tunnel, and any subresource of it', () => {
    const judge = judgeWith(worldOf(viaProxy))
    const session = {}
    expect(judge.refuses(session, request('https://shop.tunnelled/'))).toBe(true)
    expect(judge.refuses(session, request('https://shop.tunnelled/a.js', 'script'))).toBe(true)
    expect(judge.refuses(session, request('wss://a.b.tunnelled:8443/s', 'webSocket'))).toBe(true)
  })

  it('lets a session through the proxy carry a name under the domain found for it, and no other session', () => {
    const world = worldOf(viaProxy)
    const judge = judgeWith(world)
    const proxied = {}
    world.via.set(proxied, 'socks5')
    expect(judge.refuses(proxied, request('https://shop.tunnelled/'))).toBe(false)
    for (const via of ['nym', 'integration', 'held'] as const) {
      const other = {}
      world.via.set(other, via)
      expect(judge.refuses(other, request('https://shop.tunnelled/')), via).toBe(true)
    }
  })

  it('refuses a name under a domain switched off in the session that goes through its proxy', () => {
    const world = worldOf(found('.tunnelled', { kind: 'socks5', address: PROXY }, 'off'))
    const judge = judgeWith(world)
    const proxied = {}
    world.via.set(proxied, 'socks5')
    expect(judge.refuses(proxied, request('https://shop.tunnelled/'))).toBe(true)
  })

  it('has nothing to say about a name under no found domain, an address, or a scheme a page does not reach a host over', () => {
    const judge = judgeWith(worldOf(viaProxy))
    for (const url of ['https://example.com/', 'https://tunnelled.example/', 'http://127.0.0.1:3000/', 'ftp://shop.tunnelled/', 'file:///shop.tunnelled', 'not a url']) expect(judge.refuses({}, request(url)), url).toBe(false)
  })

  it('refuses nothing while no domain is found or the record is not there', () => {
    const world = worldOf()
    const judge = judgeWith(world)
    expect(judge.refuses({}, request('https://shop.tunnelled/'))).toBe(false)
    const absent = createFoundDomainJudge<object>({ found: () => undefined, viaOf: () => undefined, principal: () => undefined })
    expect(absent.refuses({}, request('https://shop.tunnelled/'))).toBe(false)
  })

  it('judges a session whose proxy is being changed once the change ends, and refuses when it cannot be told', async () => {
    const world = worldOf(viaProxy)
    const judge = judgeWith(world)
    const session = {}
    world.via.set(session, 'socks5')
    world.changing.add(session)
    let end = (): void => {}
    world.settled = async () => { await new Promise<void>((resolve) => { end = resolve }) }
    const left = judge.refuses(session, request('https://shop.tunnelled/', 'mainFrame', 61))
    let decided = false
    void Promise.resolve(left).then(() => { decided = true })
    await tick()
    expect(decided, 'nothing is decided while the change is under way').toBe(false)
    world.via.delete(session)
    world.changing.delete(session)
    end()
    expect(await left, 'the session left the proxy').toBe(true)
    expect(loadRefusals.claims(61, 'https://shop.tunnelled/')).toBe('found-proxy')

    const joining = {}
    world.via.set(joining, undefined)
    world.changing.add(joining)
    world.settled = async () => { world.via.set(joining, 'socks5'); world.changing.delete(joining) }
    expect(await judge.refuses(joining, request('https://shop.tunnelled/')), 'the session came onto the proxy').toBe(false)

    const outlasted = {}
    world.via.set(outlasted, 'socks5')
    world.changing.add(outlasted)
    world.settled = async () => { throw new Error('the session\'s proxy was still being set') }
    expect(await judge.refuses(outlasted, request('https://shop.tunnelled/')), 'the change outlasted the wait').toBe(true)
  })

  it('names the domain and the reason in the log for a cancelled main-frame load, and no host, and remembers it for the sheet', () => {
    const world = worldOf(viaProxy)
    const judge = judgeWith(world)
    expect(judge.refuses({}, request('https://shop.tunnelled/', 'mainFrame', 62))).toBe(true)
    expect(judge.refuses({}, request('https://shop.tunnelled/a.js', 'script', 63))).toBe(true)
    expect(world.lines).toHaveLength(1)
    expect(world.lines[0]).toContain('.tunnelled')
    expect(world.lines[0]).not.toContain('shop')
    expect(loadRefusals.claims(62, 'https://shop.tunnelled/')).toBe('found-proxy')
    expect(loadRefusals.claims(63, 'https://shop.tunnelled/a.js')).toBeUndefined()
  })

  it('says whether a request may be refused from the route recorded now, for the owner\'s test of which requests to judge', () => {
    const world = worldOf(viaProxy)
    const judge = judgeWith(world)
    const proxied = {}
    world.via.set(proxied, 'socks5')
    expect(judge.mayRefuse({}, 'https://shop.tunnelled/')).toBe(true)
    expect(judge.mayRefuse(proxied, 'https://shop.tunnelled/')).toBe(false)
    world.changing.add(proxied)
    expect(judge.mayRefuse(proxied, 'https://shop.tunnelled/'), 'the recorded route is not trusted while the session changes').toBe(true)
    expect(judge.mayRefuse({}, 'https://example.com/')).toBe(false)
  })
})

describe('a request the guard cannot judge', () => {
  const url = 'https://shop.tunnelled/'

  it('is cancelled when reading the session\'s route throws, and said', () => {
    const world = worldOf(viaProxy)
    world.via = new class extends Map<object, SessionRoute> { override get (): never { throw new Error('route unread') } }()
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fence, rec } = fenceWith(world)
    fence.attach({})
    expect(rec.registered[0]?.run(details(url, 'script'), PASSED)).toEqual({ cancel: true })
    expect(said).toHaveBeenCalledTimes(1)
    said.mockRestore()
  })

  it('is cancelled when the wait for a change of the session\'s proxy fails', async () => {
    const world = worldOf(viaProxy)
    world.settled = async () => { throw new Error('the change outlasted the wait') }
    const session = {}
    world.changing.add(session)
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fence, rec } = fenceWith(world)
    fence.attach(session)
    await expect(rec.registered[0]?.run(details(url, 'script'), PASSED)).resolves.toEqual({ cancel: true })
    said.mockRestore()
  })
})
