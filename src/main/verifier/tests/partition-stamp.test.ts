import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

type Handler = (details: { id?: number, url: string, resourceType: string, webContentsId?: number, frame?: { top: { url: string } } }, current: { requestHeaders: Record<string, string> }) => Promise<{ requestHeaders: Record<string, string>, cancel?: boolean }>
interface Started { id?: number, resourceType: string, url: string, webContents?: object, fromCache?: boolean, responseHeaders?: Record<string, string[]>, initiatorOrigin?: string }
type Received = (details: Started, current: { responseHeaders: Record<string, string[]>, cancel?: boolean }) => { responseHeaders: Record<string, string[]>, cancel?: boolean }
const { captured } = vi.hoisted(() => ({ captured: { completed: undefined as ((details: { id: number }) => void) | undefined, errored: undefined as ((details: { id: number }) => void) | undefined, redirected: undefined as ((details: { id: number, redirectURL: string }) => void) | undefined, handler: undefined as Handler | undefined, started: undefined as ((details: Started) => void) | undefined, received: undefined as Received | undefined, receivedMatches: undefined as ((url: string) => boolean) | undefined, startedMatches: undefined as ((url: string) => boolean) | undefined } }))
vi.mock('electron', () => ({ webContents: { fromId: () => undefined } }))
vi.mock('../../sessions/web-request-owner.js', () => ({
  RUN_LAST: 0,
  webRequestOwnerFor: () => ({
    onBeforeSendHeaders: (_order: number, _filter: unknown, _matches: unknown, handler: Handler) => { captured.handler = handler },
    onHeadersReceived: (_order: number, _filter: unknown, matches: (url: string) => boolean, handler: Received) => { captured.received = handler; captured.receivedMatches = matches },
    onCompleted: (_filter: unknown, _matches: unknown, handler: (details: { id: number }) => void) => { captured.completed = handler },
    onErrorOccurred: (_filter: unknown, _matches: unknown, handler: (details: { id: number }) => void) => { captured.errored = handler },
    onBeforeRedirect: (_filter: unknown, _matches: unknown, handler: (details: { id: number, redirectURL: string }) => void) => { captured.redirected = handler },
    onResponseStarted: (_filter: unknown, matches: (url: string) => boolean, handler: (details: Started) => void) => { captured.started = handler; captured.startedMatches = matches }
  })
}))

const { registerAppOrigin, retireAppOrigin } = await import('../../../loader/electron/app-partitions.js')
const { installPartitionStamp, installShellAnswerWatch, installWorkerScriptGuard, setDecisionGate, targetsVerifiedHost, verifiedHostFilter } = await import('../partition-stamp.js')
const { createDecisionGate } = await import('../decision-gate.js')
const { loadsInFlight } = await import('../loads-in-flight.js')
const { NAME_ROUTER } = await import('../../../protocols/name-router.js')
const { guardWorkerScripts, releaseWorkerScripts } = await import('../../sessions/app-workers.js')
const { beginSettling, forgetSettling, settleServedOrigin } = await import('../../sessions/worker-settle.js')
const { takeMainFrameAnswer, forgetShellAnswered } = await import('../../sessions/shell-answered.js')
const { APP_PAGE_READ_HEADER, BACKGROUND_READ_HEADER, CONTENT_ROOT_HEADER, CONTENT_VERSION_HEADER, CROSS_CHECK_HEADER, EXPECT_LEAF_HEADER, FETCH_PARTITION_HEADER, FETCH_READ_HEADER, FETCH_SECRET, LOAD_FROM_HEADER, NAVIGATION_HEADER, NAVIGATION_SECRET, OWN_READ_HEADER, PARTITION_HEADER, PRIORITY_HEADER, SHELL_ANSWERED_HEADER } = await import('../../../loader/fetch/content-root.js')
/** The header a request once named its route with: nothing sets or reads it now. */
const ROUTE_HEADER = 'x-orivon-route'
const { ownReadToken } = await import('../../../loader/fetch/own-read.js')
const { HOLD_UNCHECKED_HEADER, SITE_DATA_HEADER } = await import('../../../protocols/verifier-host/protocol.js')
const { protocolScopes } = await import('../protocol-scopes-store.js')

const HOST_ORIGIN = 'https://stamped.eth'

function fakeSession (): Session {
  const handled = new Set<string>()
  return { protocol: { isProtocolHandled: (scheme: string) => handled.has(scheme), unhandle: (scheme: string) => { handled.delete(scheme) }, handle: (scheme: string) => { handled.add(scheme) } } } as unknown as Session
}

/** The session of a front that files its decisions on the host's own road. */
const OWN_ROAD = (): { readonly route: undefined } => ({ route: undefined })

/** The front of the host's own road decided the host `content` before any request on its connection reaches the stamp. */
const decidedContent = (url: string): void => { NAME_ROUTER.record(new URL(url).hostname, 'content', undefined) }

async function send (url: string, top: string | undefined, headers: Record<string, string>): Promise<Record<string, string>> {
  decidedContent(url)
  installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
  const answered = await captured.handler?.({ url, resourceType: top === undefined ? 'mainFrame' : 'script', ...(top === undefined ? {} : { frame: { top: { url: top } } }) }, { requestHeaders: headers })
  return answered?.requestHeaders ?? {}
}

afterEach(() => { retireAppOrigin(fakeSession(), HOST_ORIGIN) })

describe('the HTTP cache a request of a served app is kept out of', () => {
  it('is decided on the headers as stamped: a cross-site looking request the stamp names the host for is kept out, as the host hands it over', async () => {
    registerAppOrigin(fakeSession(), HOST_ORIGIN, async () => new Response('kept'))
    const sandboxedFrame = await send(`${HOST_ORIGIN}/app.js`, `${HOST_ORIGIN}/`, { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script' })
    expect(sandboxedFrame['If-Match']).toBe('*')
  })

  it('leaves a request another page makes in the cache, since the host does not hand it over', async () => {
    registerAppOrigin(fakeSession(), HOST_ORIGIN, async () => new Response('kept'))
    const embedder = await send(`${HOST_ORIGIN}/app.js`, 'https://evil.example/', { 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'script' })
    expect(embedder['If-Match']).toBeUndefined()
  })

  it('keeps a navigation to the app out of the cache whoever made it', async () => {
    registerAppOrigin(fakeSession(), HOST_ORIGIN, async () => new Response('kept'))
    const navigation = await send(`${HOST_ORIGIN}/`, undefined, { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' })
    expect(navigation['If-Match']).toBe('*')
  })

  it('leaves everything in the cache for an origin the shell does not serve', async () => {
    const request = await send(`${HOST_ORIGIN}/`, undefined, { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' })
    expect(request['If-Match']).toBeUndefined()
  })
})

describe('the hosts the stamp is for', () => {
  it('stamps a frame request to a served host with the origin of its top-level page, and names no address outside the served hosts, which a redirect of a row\'s answer leads to', async () => {
    const page = 'https://hello.fixproto.orivon/'
    expect((await send(`${page}offsite`, page, {}))[PARTITION_HEADER]).toBe('https://hello.fixproto.orivon')
    expect(['https://outside.test/seen', 'https://127.0.0.1/', 'https://outside.test/x.orivon', 'http://hello.fixproto.orivon/'].map(targetsVerifiedHost)).toEqual([false, false, false, false])
    expect(targetsVerifiedHost(`${page}offsite`)).toBe(true)
  })
})

describe('the loads main has in flight', () => {
  const page = 'https://inflight.fixproto.orivon/'
  const stampedRequest = async (id: number, url: string, top: string): Promise<void> => {
    decidedContent(url)
    await captured.handler?.({ id, url, resourceType: 'script', frame: { top: { url: top } } }, { requestHeaders: {} })
  }

  it('notes a stamped request for the origin of its page until it completes, and again until one fails, on the route of its session', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    await stampedRequest(41, `${page}a.js`, page)
    expect(loadsInFlight.has('https://inflight.fixproto.orivon', 'direct')).toBe(true)
    expect(loadsInFlight.has('https://inflight.fixproto.orivon', 'nym')).toBe(false)
    expect(loadsInFlight.has('https://other.fixproto.orivon', 'direct')).toBe(false)
    await stampedRequest(42, `${page}b.js`, page)
    captured.completed?.({ id: 41 })
    expect(loadsInFlight.has('https://inflight.fixproto.orivon', 'direct')).toBe(true)
    captured.errored?.({ id: 42 })
    expect(loadsInFlight.has('https://inflight.fixproto.orivon', 'direct')).toBe(false)
  })

  it('ends a request that is redirected, whether off the integration path (whose completion no handler of the integration path sees) or to another host of it', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    await stampedRequest(51, `${page}a.js`, page)
    captured.redirected?.({ id: 51, redirectURL: 'https://elsewhere.example/a.js' })
    expect(loadsInFlight.has('https://inflight.fixproto.orivon', 'direct')).toBe(false)
    await stampedRequest(52, `${page}b.js`, page)
    captured.redirected?.({ id: 52, redirectURL: 'http://inflight.fixproto.orivon/b.js' })
    expect(loadsInFlight.has('https://inflight.fixproto.orivon', 'direct')).toBe(false)
  })

  it('holds a page load that is redirected from one page of the integration path to another under the page it reached, and never under the one it left', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    const first = 'https://endpoint.fixproto.orivon/'
    const second = 'https://named.endpoint.fixproto.orivon/'
    const mainFrame = async (url: string): Promise<void> => {
      decidedContent(url)
      await captured.handler?.({ id: 61, url, resourceType: 'mainFrame' }, { requestHeaders: {} })
    }
    await mainFrame(first)
    expect(loadsInFlight.has('https://endpoint.fixproto.orivon', 'direct')).toBe(true)
    captured.redirected?.({ id: 61, redirectURL: second })
    await mainFrame(second)
    expect(loadsInFlight.has('https://named.endpoint.fixproto.orivon', 'direct')).toBe(true)
    expect(loadsInFlight.has('https://endpoint.fixproto.orivon', 'direct')).toBe(false)
    captured.completed?.({ id: 61 })
    expect(loadsInFlight.has('https://named.endpoint.fixproto.orivon', 'direct')).toBe(false)
  })

  it('notes nothing for a request that is not stamped, which no mount can be for', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    await captured.handler?.({ id: 43, url: 'https://undecided.fixproto.orivon/x.js', resourceType: 'script', frame: { top: { url: 'https://undecided.fixproto.orivon/' } } }, { requestHeaders: {} })
    expect(loadsInFlight.has('https://undecided.fixproto.orivon', 'direct')).toBe(false)
  })
})

describe('a file of a live-served app, read by the shell because a page of the app asked for it', () => {
  const app = 'https://served-live.fixproto.orivon'
  const ownRead = { [OWN_READ_HEADER]: ownReadToken(), [APP_PAGE_READ_HEADER]: '1' }
  const read = async (headers: Record<string, string>, id = 72): Promise<Record<string, string>> => {
    decidedContent(app)
    return (await captured.handler?.({ id, url: `${app}/a.js`, resourceType: 'other' }, { requestHeaders: headers }))?.requestHeaders ?? {}
  }
  const page = async (): Promise<void> => {
    decidedContent(app)
    await captured.handler?.({ id: 71, url: `${app}/a.js`, resourceType: 'script', frame: { top: { url: `${app}/` } } }, { requestHeaders: {} })
  }
  afterEach(() => { for (const id of [71, 72]) captured.completed?.({ id }) })

  it('is stamped with the partition of the page while a load of that site is in flight, and the mark is taken off', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    await page()
    const stamped = await read(ownRead)
    expect(stamped[PARTITION_HEADER]).toBe(app)
    expect(stamped).toMatchObject({ [OWN_READ_HEADER]: ownReadToken() })
    expect(stamped).not.toHaveProperty(APP_PAGE_READ_HEADER)
    expect(stamped).not.toHaveProperty(FETCH_READ_HEADER)
  })

  it('carries the choice the person made for the site, as the page\'s own request does', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false, holdUnchecked: ['https'] }), OWN_ROAD)
    await page()
    expect((await read(ownRead))[HOLD_UNCHECKED_HEADER]).toBe('https')
  })

  it('names no partition when no page of the site is loading, or the one that was has its answer', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    expect(await read(ownRead)).toEqual({ [OWN_READ_HEADER]: ownReadToken() })
    captured.completed?.({ id: 72 })
    await page()
    captured.completed?.({ id: 71 })
    expect(await read(ownRead)).not.toHaveProperty(PARTITION_HEADER)
  })

  it('names no partition for a load in flight on another route than the read leaves by', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    loadsInFlight.begin('on-a-tunnel', app, 'nym')
    expect(await read(ownRead)).not.toHaveProperty(PARTITION_HEADER)
    loadsInFlight.end('on-a-tunnel')
  })

  it('is a load in flight itself until it ends, so the mount it starts is one of that page', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    await page()
    await read(ownRead)
    captured.completed?.({ id: 71 })
    expect(loadsInFlight.has(app, 'direct')).toBe(true)
    captured.completed?.({ id: 72 })
    expect(loadsInFlight.has(app, 'direct')).toBe(false)
  })

  it('is not taken for one without the run\'s secret, or without the mark, so no worker names a partition and no read of the shell\'s own is filed under a page', async () => {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    await page()
    for (const headers of [{ [APP_PAGE_READ_HEADER]: '1' }, { [APP_PAGE_READ_HEADER]: '1', [OWN_READ_HEADER]: 'a-guess' }, { [OWN_READ_HEADER]: ownReadToken() }]) {
      const stamped = await read(headers)
      expect(stamped).not.toHaveProperty(PARTITION_HEADER)
      expect(stamped).not.toHaveProperty(APP_PAGE_READ_HEADER)
    }
  })
})

describe('the scope of a scheme a site serves for the pages it opens', () => {
  const SCOPE = 'x-orivon-protocol-scope'
  const site = { origin: 'https://fixa.eth', declarationId: 'fix', name: 'Fixture protocol', scheme: 'fixproto', followsNames: false, site: 'fixa.eth' }
  const stamp = async (url: string, top: string | undefined, headers: Record<string, string>, webContentsId: number | undefined): Promise<Record<string, string>> => {
    decidedContent(url)
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), OWN_ROAD)
    const answered = await captured.handler?.({ url, resourceType: top === undefined ? 'mainFrame' : 'script', ...(webContentsId === undefined ? {} : { webContentsId }), ...(top === undefined ? {} : { frame: { top: { url: top } } }) }, { requestHeaders: headers })
    return answered?.requestHeaders ?? {}
  }
  afterEach(() => { protocolScopes.endAll() })

  it('stamps the token on the requests of a tab in the scope to the hosts of its scheme, and no other', async () => {
    const scope = protocolScopes.open(site, 41)
    const page = 'https://hello.fixproto.orivon/'
    expect((await stamp('https://fixproto.orivon/hello', undefined, {}, 41))[SCOPE]).toBe(scope?.token)
    expect((await stamp(`${page}logo.png`, page, {}, 41))[SCOPE]).toBe(scope?.token)
    expect((await stamp(`${page}logo.png`, page, {}, 42))[SCOPE]).toBeUndefined()
    expect((await stamp('https://hello.otherproto.orivon/', undefined, {}, 41))[SCOPE]).toBeUndefined()
    expect((await stamp('https://fixa.eth/', undefined, {}, 41))[SCOPE]).toBeUndefined()
    expect((await stamp(`${page}logo.png`, 'https://fixa.eth/', {}, 41))[SCOPE]).toBeUndefined()
  })

  it('strips the header from every request that is not stamped, whatever the page put there, and from a request with no tab', async () => {
    const scope = protocolScopes.open(site, 41)
    const forged = { [SCOPE]: scope?.token ?? '' }
    expect((await stamp('https://hello.fixproto.orivon/', undefined, forged, 42))[SCOPE]).toBeUndefined()
    expect((await stamp('https://hello.fixproto.orivon/x', 'https://evil.example/', forged, 41))[SCOPE]).toBeUndefined()
    expect((await stamp('https://hello.fixproto.orivon/', undefined, forged, undefined))[SCOPE]).toBeUndefined()
    expect((await stamp('https://other.eth/', undefined, { 'X-Orivon-Protocol-Scope': 'guess' }, 41))[SCOPE]).toBeUndefined()
  })

  it('puts a different value on a request of the scope than the one the page set, and never keeps both', async () => {
    const scope = protocolScopes.open(site, 41)
    const headers = await stamp('https://hello.fixproto.orivon/', undefined, { 'X-Orivon-Protocol-Scope': 'guess' }, 41)
    expect(Object.entries(headers).filter(([name]) => name.toLowerCase() === SCOPE)).toEqual([[SCOPE, scope?.token]])
  })

  it('stamps nothing once the scope has ended', async () => {
    protocolScopes.open(site, 41)
    protocolScopes.endSite('https://fixa.eth')
    expect((await stamp('https://hello.fixproto.orivon/', undefined, {}, 41))[SCOPE]).toBeUndefined()
  })
})

describe('which document the shell answered', () => {
  const contents = {}
  let requestId = 0
  /** A response as the session sees it: its headers reach the hooks as the network gave them (`received`), then as the listeners left them (`started`). */
  const watch = (): ((details: Started, received?: Record<string, string[]>) => void) => {
    installShellAnswerWatch({} as Session, OWN_ROAD)
    const started = captured.started
    const received = captured.received
    if (started === undefined || received === undefined) throw new Error('nothing was registered for responses')
    return (details, original) => {
      requestId += 1
      const headers = original ?? details.responseHeaders ?? {}
      received({ ...details, id: requestId, responseHeaders: headers } as Started, { responseHeaders: headers })
      started({ ...details, id: requestId })
    }
  }
  const main = (url: string, headers: Record<string, string[]> | undefined, more: Partial<Started> = {}): Started => ({ resourceType: 'mainFrame', url, webContents: contents, fromCache: false, ...(headers === undefined ? {} : { responseHeaders: headers }), ...more })
  afterEach(() => { forgetShellAnswered(contents) })

  it('records a main-frame response that carries the mark, for the commit of that address to take once', () => {
    watch()(main(`${HOST_ORIGIN}/`, { [SHELL_ANSWERED_HEADER]: ['1'], 'content-type': ['text/html'] }))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('shell')
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('none')
  })

  it('reads the mark whatever case the header name comes in', () => {
    watch()(main(`${HOST_ORIGIN}/`, { 'X-Orivon-Shell-Answered': ['1'] }))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('shell')
  })

  it('records nothing for a response without the mark, and it replaces an earlier mark: the last response is the document', () => {
    const on = watch()
    on(main(`${HOST_ORIGIN}/`, { [SHELL_ANSWERED_HEADER]: ['1'] }))
    on(main(`${HOST_ORIGIN}/`, { 'content-type': ['text/html'] }))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('other')
    on(main(`${HOST_ORIGIN}/`, undefined))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('other')
  })

  it('does not count a mark on any value but 1, or on a response read from the HTTP cache', () => {
    const on = watch()
    on(main(`${HOST_ORIGIN}/`, { [SHELL_ANSWERED_HEADER]: ['yes'] }))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('other')
    on(main(`${HOST_ORIGIN}/`, { [SHELL_ANSWERED_HEADER]: ['1'] }, { fromCache: true }))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('other')
  })

  it('ignores a response that is not a main frame\'s, and a commit of another address', () => {
    const on = watch()
    on(main(`${HOST_ORIGIN}/app.js`, { [SHELL_ANSWERED_HEADER]: ['1'] }, { resourceType: 'script' }))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/app.js`)).toBe('none')
    on(main(`${HOST_ORIGIN}/`, { [SHELL_ANSWERED_HEADER]: ['1'] }))
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/other.html`)).toBe('other')
  })

  it('ignores a response with no page behind it', () => {
    const { webContents: _none, ...bare } = main(`${HOST_ORIGIN}/`, { [SHELL_ANSWERED_HEADER]: ['1'] })
    expect(() => { watch()(bare) }).not.toThrow()
  })

  it('does not count a mark a listener added after the network answered: an extension cannot make a page the shell\'s', () => {
    watch()(main(`${HOST_ORIGIN}/`, { [SHELL_ANSWERED_HEADER]: ['1'] }), { 'content-type': ['text/html'] })
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('other')
  })

  it('counts the mark the network gave even when a listener took it away, since the host answered', () => {
    watch()(main(`${HOST_ORIGIN}/`, { 'content-type': ['text/html'] }), { [SHELL_ANSWERED_HEADER]: ['1'] })
    expect(takeMainFrameAnswer(contents, `${HOST_ORIGIN}/`)).toBe('shell')
  })
})

describe('the service worker scripts of a served origin', () => {
  const answer = async (over: Partial<Started> = {}, headers: Record<string, string[]> = {}): Promise<{ responseHeaders: Record<string, string[]>, cancel?: boolean }> => {
    installWorkerScriptGuard({} as Session, OWN_ROAD, 150)
    if (captured.received === undefined) throw new Error('nothing was registered for response headers')
    const current = { responseHeaders: headers }
    return await captured.received({ resourceType: 'script', url: `${HOST_ORIGIN}/sw.js`, responseHeaders: headers, ...over }, current)
  }
  const settle = async (hostKnows: () => Promise<void> = async () => {}): Promise<boolean> => await settleServedOrigin(HOST_ORIGIN, { hostKnows, pagesOf: () => [], isOwnDocument: () => true, isEntering: () => false, committedAt: () => undefined, reload: async () => {}, renew: async () => {}, becameOwn: async () => {}, clear: async () => {}, limits: { hostMs: 300, pageMs: 300, enteringMs: 300, clearMs: 300 }, log: () => {} })
  const pending = async (promise: Promise<unknown>): Promise<boolean> => await Promise.race([promise.then(() => false), new Promise<boolean>((resolve) => setTimeout(() => { resolve(true) }, 20))])
  afterEach(() => { releaseWorkerScripts(HOST_ORIGIN); forgetSettling(HOST_ORIGIN) })

  it('are refused when the shell did not serve them, so a worker the check never saw is never registered', async () => {
    guardWorkerScripts(HOST_ORIGIN)
    beginSettling(HOST_ORIGIN)
    await settle()
    expect((await answer()).cancel).toBe(true)
    expect((await answer({}, { [SHELL_ANSWERED_HEADER]: ['yes'] })).cancel).toBe(true)
  })

  it('are let through when the shell served them and the origin has settled, with the headers as the others left them', async () => {
    guardWorkerScripts(HOST_ORIGIN)
    beginSettling(HOST_ORIGIN)
    await settle()
    const headers = { [SHELL_ANSWERED_HEADER]: ['1'], 'content-type': ['text/javascript'] }
    const result = await answer({}, headers)
    expect(result.cancel).toBeUndefined()
    expect(result.responseHeaders).toBe(headers)
  })

  it('wait for the origin to settle when the shell served them, so the registration they start follows the removal of what a website left', async () => {
    guardWorkerScripts(HOST_ORIGIN)
    beginSettling(HOST_ORIGIN)
    let told = (): void => {}
    const attempt = settle(async () => { await new Promise<void>((resolve) => { told = resolve }) })
    const waiting = answer({}, { [SHELL_ANSWERED_HEADER]: ['1'] })
    expect(await pending(waiting)).toBe(true)
    told()
    await attempt
    expect((await waiting).cancel).toBeUndefined()
  })

  it('are cancelled when the origin could not settle, so no registration comes of a script the removal did not precede', async () => {
    guardWorkerScripts(HOST_ORIGIN)
    beginSettling(HOST_ORIGIN)
    expect(await settle(async () => { await new Promise<void>(() => {}) })).toBe(false)
    expect((await answer({}, { [SHELL_ANSWERED_HEADER]: ['1'] })).cancel).toBe(true)
  })

  it('are cancelled when the guard cannot judge them, so a script no one checked is never registered, and the line names the failure by a closed word', async () => {
    guardWorkerScripts(HOST_ORIGIN)
    beginSettling(HOST_ORIGIN)
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    installWorkerScriptGuard({} as Session, OWN_ROAD, 150)
    const unreadable = { resourceType: 'script', url: `${HOST_ORIGIN}/sw.js`, get responseHeaders (): never { throw new TypeError(`headers of ${HOST_ORIGIN}/sw.js are unreadable`) } }
    const result = await captured.received?.(unreadable, { responseHeaders: {} })
    expect(result?.cancel).toBe(true)
    expect(said).toHaveBeenCalledTimes(1)
    expect(String(said.mock.calls[0]?.[0])).toContain('TypeError')
    expect(String(said.mock.calls[0]?.[0])).not.toContain('stamped.eth')
    said.mockRestore()
  })

  it('are left alone for a website, a page\'s own script and every other kind of request', async () => {
    expect((await answer()).cancel).toBeUndefined()
    guardWorkerScripts(HOST_ORIGIN)
    expect((await answer({ webContents: {} })).cancel).toBeUndefined()
    expect((await answer({ resourceType: 'xhr' })).cancel).toBeUndefined()
  })
})

describe('a request to the verifier the stamp cannot answer', () => {
  const URL_STAMPED = `${HOST_ORIGIN}/app.js`
  const PAGE_SET = { [PARTITION_HEADER]: 'https://evil.example', [LOAD_FROM_HEADER]: 'row', [CROSS_CHECK_HEADER]: '1', accept: '*/*' }

  async function stamp (choiceOf: () => never | Promise<never>, details: Record<string, unknown>): Promise<{ requestHeaders: Record<string, string>, cancel?: boolean } | undefined> {
    decidedContent(URL_STAMPED)
    installPartitionStamp({} as Session, choiceOf, OWN_ROAD)
    return await captured.handler?.({ url: URL_STAMPED, resourceType: 'script', ...details } as Parameters<Handler>[0], { requestHeaders: { ...PAGE_SET } })
  }

  it('is cancelled when the read of what the site keeps in this browser fails, never sent on with the partition and choice the page named', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const answered = await stamp(async () => { throw new TypeError(`storage of ${HOST_ORIGIN} is unreadable`) }, { resourceType: 'mainFrame' })
    expect(answered?.cancel).toBe(true)
    expect(said).toHaveBeenCalledTimes(1)
    expect(String(said.mock.calls[0]?.[0])).toContain('TypeError')
    expect(String(said.mock.calls[0]?.[0])).not.toContain('stamped.eth')
    said.mockRestore()
  })

  it('is cancelled when the frame is gone mid-request, so its top page cannot be read', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    const gone = { get top (): never { throw new Error('the frame was destroyed') } }
    const answered = await stamp(() => ({ crossCheck: false }) as never, { frame: gone })
    expect(answered?.cancel).toBe(true)
    said.mockRestore()
  })

  it('is cancelled when the front\'s decision cannot be read', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    decidedContent(URL_STAMPED)
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), () => { throw new Error('the session\'s front is unreadable') })
    const answered = await captured.handler?.({ url: URL_STAMPED, resourceType: 'mainFrame' }, { requestHeaders: { ...PAGE_SET } })
    expect(answered?.cancel).toBe(true)
    said.mockRestore()
  })
})

describe('the requests that are the verifier\'s, read from the table when each is made', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('lets every https request into the filter, since Electron fixes a filter when it is registered', () => {
    expect(verifiedHostFilter()).toEqual({ urls: ['https://*/*'] })
  })

  it('catches a top-level domain added to the table after the filter was made, and lets an ordinary site and an engine-path name through', () => {
    NAME_ROUTER.setGroups([{ key: '.com', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }, { key: '.orv', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }])
    expect(targetsVerifiedHost('https://shop.orv/')).toBe(false)
    expect(targetsVerifiedHost('https://example.com/')).toBe(false)
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(targetsVerifiedHost('https://shop.orv/')).toBe(true)
    expect(targetsVerifiedHost('https://a.b.orv./')).toBe(true)
    expect(targetsVerifiedHost('https://SHOP.ORV/')).toBe(true)
    expect(targetsVerifiedHost('https://example.com/')).toBe(false)
  })

  it('never catches a request that is not https', () => {
    NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(targetsVerifiedHost('http://shop.orv/')).toBe(false)
    expect(targetsVerifiedHost('not a url')).toBe(false)
  })
})

describe('a tunnel profile\'s page opening a host that only a resolver put on the integration path', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  async function sendOn (tunnel: 'nym' | 'socks5' | undefined, url: string, headers: Record<string, string>): Promise<Record<string, string>> {
    installPartitionStamp({} as Session, () => ({ crossCheck: false }), () => ({ route: tunnel }))
    const answered = await captured.handler?.({ url, resourceType: 'script', frame: { top: { url: 'https://shop.ox/' } } }, { requestHeaders: headers })
    return answered?.requestHeaders ?? {}
  }

  it('puts no route on a request, decided host or not: a request\'s route is the one its connection arrived on, and a mark computed before the connection exists would be missing on the first request to a host', async () => {
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    expect(targetsVerifiedHost('https://shop.ox/app.js')).toBe(true)
    for (const tunnel of ['nym', 'socks5', undefined] as const) {
      expect(ROUTE_HEADER in await sendOn(tunnel, 'https://shop.ox/app.js', {}), `${String(tunnel)}, undecided`).toBe(false)
      NAME_ROUTER.record('shop.ox', 'content', tunnel)
      expect(ROUTE_HEADER in await sendOn(tunnel, 'https://shop.ox/app.js', {}), `${String(tunnel)}, decided`).toBe(false)
      NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    }
  })

  it('leaves a route header the page set where it is, unread by anything: the verifier takes its route from the connection', async () => {
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    NAME_ROUTER.record('shop.ox', 'content', 'nym')
    expect(Object.entries(await sendOn('nym', 'https://shop.ox/app.js', { [ROUTE_HEADER]: 'socks5' }))).toContainEqual([ROUTE_HEADER, 'socks5'])
  })

  it('stamps nothing of a host on the engine path, so a profile\'s ordinary sites are not touched', async () => {
    NAME_ROUTER.setGroups([{ key: '.ox', rows: [{ kind: 'engine', id: 'engine', state: 'on' }] }])
    expect(targetsVerifiedHost('https://shop.ox/app.js')).toBe(false)
  })
})

describe('the verifier\'s marks on a request, which only a host the verifier serves is sent', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  /** Every header the shell reads or sets for the verifier, as a page or the loader could have put it on the request. */
  const MARKED = { [PARTITION_HEADER]: 'https://evil.example', [NAVIGATION_HEADER]: NAVIGATION_SECRET, [LOAD_FROM_HEADER]: 'row', [CROSS_CHECK_HEADER]: '1', [HOLD_UNCHECKED_HEADER]: 'http', [SITE_DATA_HEADER]: '1', [OWN_READ_HEADER]: 'secret', [BACKGROUND_READ_HEADER]: '1', [CONTENT_ROOT_HEADER]: 'bafy', [CONTENT_VERSION_HEADER]: 'u1', [EXPECT_LEAF_HEADER]: 'sha256:00', [FETCH_PARTITION_HEADER]: `${FETCH_SECRET} https://evil.example`, [FETCH_READ_HEADER]: '1', [PRIORITY_HEADER]: 'background', accept: '*/*' }
  const MARKS = [PARTITION_HEADER, NAVIGATION_HEADER, LOAD_FROM_HEADER, CROSS_CHECK_HEADER, HOLD_UNCHECKED_HEADER, SITE_DATA_HEADER, OWN_READ_HEADER, BACKGROUND_READ_HEADER, CONTENT_ROOT_HEADER, CONTENT_VERSION_HEADER, EXPECT_LEAF_HEADER, FETCH_PARTITION_HEADER, FETCH_READ_HEADER, PRIORITY_HEADER]
  const everyName = (): void => { NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }]) }
  const choice = { crossCheck: true, from: 'row', holdUnchecked: ['http'], holdsSiteData: true } as const

  async function stamp (url: string, route: 'nym' | undefined, askedOn: 'nym' | undefined = route, headers: Record<string, string> = MARKED): Promise<Record<string, string>> {
    installPartitionStamp({} as Session, () => choice, () => ({ route: askedOn }))
    const answered = await captured.handler?.({ url, resourceType: 'script', frame: { top: { url: `${new URL(url).origin}/` } } }, { requestHeaders: headers })
    return answered?.requestHeaders ?? {}
  }

  it.each(MARKS)('never sends %s to a server the chain answered with an address or the engine, and strips what the request carried', async (mark) => {
    everyName()
    for (const decision of ['address', 'engine'] as const) {
      NAME_ROUTER.record('shop.example.com', decision, undefined)
      const sent = await stamp('https://shop.example.com/app.js', undefined)
      expect(mark in sent, `${decision}: ${mark}`).toBe(false)
      expect(sent['accept']).toBe('*/*')
    }
  })

  it('stamps nothing on a server of a `.eth` name that was answered with an address, which is a third party\'s too', async () => {
    everyName()
    NAME_ROUTER.record('vitalik.eth', 'address', undefined)
    const sent = await stamp('https://vitalik.eth/', undefined)
    for (const mark of MARKS) expect(mark in sent, mark).toBe(false)
  })

  it('sends none to a name that no front has decided yet, since a third party may answer it', async () => {
    everyName()
    const sent = await stamp('https://shop.example.com/app.js', undefined)
    for (const mark of MARKS) expect(mark in sent, mark).toBe(false)
  })

  it('stamps a name the front decided content, whatever its domain: the partition, the choice and the navigation mark', async () => {
    everyName()
    NAME_ROUTER.record('shop.example.com', 'content', 'nym')
    const sent = await stamp('https://shop.example.com/app.js', 'nym', 'nym', MARKED)
    expect(sent[PARTITION_HEADER]).toBe('https://shop.example.com')
    expect(sent[NAVIGATION_HEADER]).toBe('1')
    expect(sent[LOAD_FROM_HEADER]).toBe('row')
    expect(sent[CROSS_CHECK_HEADER]).toBe('1')
  })

  it('sends none to a `.eth` name no front has decided yet either: no domain is the verifier\'s before a front decides it', async () => {
    everyName()
    const sent = await stamp('https://vitalik.eth/', undefined)
    for (const mark of MARKS) expect(mark in sent, mark).toBe(false)
  })

  it('reads the decision under the route the session\'s front asks on, never the tunnel the profile has: another route\'s answer or the host\'s own road\'s is not this front\'s', async () => {
    everyName()
    NAME_ROUTER.record('shop.example.com', 'content', undefined)
    NAME_ROUTER.record('shop.example.com', 'address', 'nym')
    expect((await stamp('https://shop.example.com/app.js', undefined, undefined))[PARTITION_HEADER]).toBe('https://shop.example.com')
    expect(PARTITION_HEADER in await stamp('https://shop.example.com/app.js', 'nym', 'nym')).toBe(false)
    expect(PARTITION_HEADER in await stamp('https://shop.example.com/app.js', undefined, 'nym')).toBe(false)
  })

  it('reads none for a session whose front files none, so no name carries a mark there', async () => {
    everyName()
    NAME_ROUTER.record('shop.example.com', 'content', undefined)
    installPartitionStamp({} as Session, () => choice, () => undefined)
    const answered = await captured.handler?.({ url: 'https://shop.example.com/', resourceType: 'script' }, { requestHeaders: MARKED })
    for (const mark of MARKS) expect(mark in (answered?.requestHeaders ?? {}), mark).toBe(false)
  })
})

describe('the first request of a session for a name nobody has decided yet, which waits in the stamp for its front', () => {
  const MARKED = { [PARTITION_HEADER]: 'https://evil.example', [NAVIGATION_HEADER]: NAVIGATION_SECRET, [LOAD_FROM_HEADER]: 'row', [CROSS_CHECK_HEADER]: '1', [HOLD_UNCHECKED_HEADER]: 'http', [SITE_DATA_HEADER]: '1', [OWN_READ_HEADER]: 'secret', [BACKGROUND_READ_HEADER]: '1', [FETCH_PARTITION_HEADER]: 'guess https://evil.example', [FETCH_READ_HEADER]: '1', [PRIORITY_HEADER]: 'background', accept: '*/*' }
  const MARKS = [PARTITION_HEADER, NAVIGATION_HEADER, LOAD_FROM_HEADER, CROSS_CHECK_HEADER, HOLD_UNCHECKED_HEADER, SITE_DATA_HEADER, OWN_READ_HEADER, BACKGROUND_READ_HEADER, FETCH_PARTITION_HEADER, FETCH_READ_HEADER, PRIORITY_HEADER]
  const everyName = (): void => { NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }]) }
  afterEach(() => { NAME_ROUTER.setGroups([]); setDecisionGate(undefined) })

  /** A gate whose front decides `host` as `decision` when asked (none: the front says nothing), over a clock the waits advance, so a give-up takes no time. */
  function gateOf (decision: 'content' | 'address' | undefined, refused = false): { asked: string[] } {
    const asked: string[] = []
    let at = 0
    setDecisionGate(createDecisionGate({
      connect: async (_session, host) => { asked.push(host); if (decision !== undefined) NAME_ROUTER.record(host, decision, undefined) },
      refused: () => refused,
      now: () => at,
      sleep: async (ms) => { at += ms }
    }))
    return { asked }
  }

  async function first (url: string, options: { askRouteOf?: () => { readonly route: undefined } | undefined, choice?: { crossCheck: boolean, from?: string, holdUnchecked?: readonly ('https' | 'http' | 'node')[] }, top?: string } = {}): Promise<{ requestHeaders: Record<string, string>, cancel?: boolean }> {
    installPartitionStamp({} as Session, () => options.choice ?? { crossCheck: true, from: 'row' }, 'askRouteOf' in options ? options.askRouteOf ?? (() => undefined) : OWN_ROAD)
    const answered = await captured.handler?.({ url, resourceType: options.top === undefined ? 'mainFrame' : 'script', ...(options.top === undefined ? {} : { frame: { top: { url: options.top } } }) }, { requestHeaders: MARKED })
    return answered ?? { requestHeaders: {} }
  }

  it('is stamped like any other once its front decided the name content: the partition, the choice and the navigation mark', async () => {
    everyName()
    const gate = gateOf('content')
    const sent = (await first('https://shop.example.com/')).requestHeaders
    expect(gate.asked).toEqual(['shop.example.com'])
    expect(sent[PARTITION_HEADER]).toBe('https://shop.example.com')
    expect(sent[NAVIGATION_HEADER]).toBe('1')
    expect(sent[LOAD_FROM_HEADER]).toBe('row')
    expect(sent[CROSS_CHECK_HEADER]).toBe('1')
  })

  it('has every mark stripped once its front decided the name an address, which is a third party\'s server', async () => {
    everyName()
    gateOf('address')
    const sent = (await first('https://shop.example.com/')).requestHeaders
    for (const mark of MARKS) expect(mark in sent, mark).toBe(false)
    expect(sent['accept']).toBe('*/*')
  })

  it('does not ask a front when the session\'s front files no decision: an app\'s or a temporary tab\'s session has none to wait for', async () => {
    everyName()
    const gate = gateOf('content')
    const sent = (await first('https://shop.example.com/', { askRouteOf: () => undefined })).requestHeaders
    expect(gate.asked).toEqual([])
    for (const mark of MARKS) expect(mark in sent, mark).toBe(false)
  })

  it.each(['https://shop.example.com./', 'https://sub..example.com/'])('does not ask a front for %s, whose spelling every front refuses', async (url) => {
    everyName()
    const gate = gateOf('content')
    const sent = (await first(url)).requestHeaders
    expect(gate.asked).toEqual([])
    for (const mark of MARKS) expect(mark in sent, mark).toBe(false)
  })

  it('is cancelled when the wait ends with no decision and no refusal for a site the person holds back from a source nothing can check: it never goes out stripped, to be loaded from that source', async () => {
    everyName()
    gateOf(undefined)
    const answered = await first('https://shop.example.com/', { choice: { crossCheck: false, holdUnchecked: ['https'] } })
    expect(answered.cancel).toBe(true)
  })

  it('goes out stripped when the wait ends with no decision for a site that holds nothing back', async () => {
    everyName()
    gateOf(undefined)
    const answered = await first('https://shop.example.com/', { choice: { crossCheck: false } })
    expect(answered.cancel).toBeUndefined()
    for (const mark of MARKS) expect(mark in answered.requestHeaders, mark).toBe(false)
  })

  it('is cancelled when a front noted a refusal for a site the person holds back: the front asks again on every connection, which may then answer and load the site from that source', async () => {
    everyName()
    gateOf(undefined, true)
    const answered = await first('https://shop.example.com/', { choice: { crossCheck: false, holdUnchecked: ['https'] } })
    expect(answered.cancel).toBe(true)
  })

  it('goes out stripped when a front noted a refusal for a site that holds nothing back, so Chromium\'s own connection meets it and the sheet says why', async () => {
    everyName()
    gateOf(undefined, true)
    const answered = await first('https://shop.example.com/', { choice: { crossCheck: false } })
    expect(answered.cancel).toBeUndefined()
    for (const mark of MARKS) expect(mark in answered.requestHeaders, mark).toBe(false)
  })

  it('goes out stripped when the hold belongs to the page of another site: the stamp reads a choice only for a request of the site\'s own page', async () => {
    everyName()
    gateOf(undefined)
    const answered = await first('https://shop.example.com/app.js', { choice: { crossCheck: false, holdUnchecked: ['https'] }, top: 'https://evil.example/' })
    expect(answered.cancel).toBeUndefined()
  })
})

describe('a read the shell makes for a page, which is filed under that page\'s partition', () => {
  const CALLER = 'https://caller.example'
  const MARK = `${FETCH_SECRET} ${CALLER}`
  const HOST = 'https://read.eth'
  const chosen = { crossCheck: true, from: 'row', holdUnchecked: ['https'] } as const
  const asked: string[] = []

  interface Made { readonly top?: string, readonly resourceType?: string, readonly webContentsId?: number }

  /** What the stamp sends of a request to `HOST`, with the person's choice for every site as `chosen`; no `top` is a request no frame started. */
  async function read (headers: Record<string, string>, made: Made = {}): Promise<Record<string, string>> {
    decidedContent(`${HOST}/`)
    installPartitionStamp({} as Session, (origin) => { asked.push(origin); return chosen }, OWN_ROAD)
    const answered = await captured.handler?.({ url: `${HOST}/page`, resourceType: made.resourceType ?? 'other', ...(made.webContentsId === undefined ? {} : { webContentsId: made.webContentsId }), ...(made.top === undefined ? {} : { frame: { top: { url: made.top } } }) }, { requestHeaders: headers })
    return answered?.requestHeaders ?? {}
  }
  const named = (headers: Record<string, string>, name: string): string | undefined => Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1]
  const CHOICE = [LOAD_FROM_HEADER, CROSS_CHECK_HEADER, HOLD_UNCHECKED_HEADER]
  beforeEach(() => { asked.length = 0 })

  it('is stamped with the partition the mark names, which is the partition of a subresource of that page, and the mark is removed', async () => {
    const sent = await read({ accept: '*/*', [FETCH_PARTITION_HEADER]: MARK })
    expect(named(sent, PARTITION_HEADER)).toBe(CALLER)
    expect(named(sent, FETCH_PARTITION_HEADER)).toBeUndefined()
    expect(sent['accept']).toBe('*/*')
  })

  it('is no read the person started: no choice is read or stamped for the site, so nothing is held and no question can follow, whichever page it is made for', async () => {
    for (const caller of [CALLER, HOST]) {
      asked.length = 0
      const sent = await read({ [FETCH_PARTITION_HEADER]: `${FETCH_SECRET} ${caller}`, [LOAD_FROM_HEADER]: 'row', [CROSS_CHECK_HEADER]: '1', [HOLD_UNCHECKED_HEADER]: 'https' })
      expect(asked, caller).toEqual([])
      for (const mark of CHOICE) expect(named(sent, mark), `${caller} ${mark}`).toBeUndefined()
      expect(named(sent, PARTITION_HEADER)).toBe(caller)
    }
  })

  it('is no page load either: the navigation mark is stripped whatever the request set', async () => {
    const sent = await read({ [FETCH_PARTITION_HEADER]: MARK, [NAVIGATION_HEADER]: NAVIGATION_SECRET })
    expect(named(sent, NAVIGATION_HEADER)).toBeUndefined()
  })

  it('is marked as a read made for a page, which a request of the page itself is never: whatever the page set, the mark is removed unless the secret came with a partition', async () => {
    expect(named(await read({ [FETCH_PARTITION_HEADER]: MARK }), FETCH_READ_HEADER)).toBe('1')
    expect(named(await read({ [FETCH_PARTITION_HEADER]: MARK, [FETCH_READ_HEADER]: 'x' }), FETCH_READ_HEADER)).toBe('1')
    expect(named(await read({ accept: '*/*' }), FETCH_READ_HEADER)).toBeUndefined()
    expect(named(await read({ [FETCH_READ_HEADER]: '1' }), FETCH_READ_HEADER)).toBeUndefined()
    expect(named(await read({ [FETCH_READ_HEADER]: '1', [FETCH_PARTITION_HEADER]: 'guess https://victim.example' }), FETCH_READ_HEADER)).toBeUndefined()
  })

  it('reads the mark whatever case its name comes in', async () => {
    expect(named(await read({ 'X-Orivon-Fetch-Partition': MARK }), PARTITION_HEADER)).toBe(CALLER)
  })

  it('is treated exactly as a request with no mark when the mark carries another secret, whatever partition it names', async () => {
    const plain = await read({ accept: '*/*' })
    asked.length = 0
    expect(await read({ accept: '*/*', [FETCH_PARTITION_HEADER]: 'guess https://victim.example' })).toEqual(plain)
    expect(asked).toEqual([HOST])
  })

  it('is treated exactly as a request with no mark when the mark names no secret, or a partition that is not an origin', async () => {
    const plain = await read({ accept: '*/*' })
    for (const value of ['https://victim.example', FETCH_SECRET, `${FETCH_SECRET} not an origin`, `${FETCH_SECRET} https://victim.example/path`]) {
      expect(await read({ accept: '*/*', [FETCH_PARTITION_HEADER]: value }), value).toEqual(plain)
    }
  })

  it('is treated as today when the request has a frame, the secret right or not: the partition is the frame\'s page and the mark is removed', async () => {
    const top = 'https://page.example/'
    const plain = await read({ accept: '*/*' }, { top })
    for (const value of [MARK, 'guess https://victim.example']) {
      const sent = await read({ accept: '*/*', [FETCH_PARTITION_HEADER]: value }, { top })
      expect(sent, value).toEqual(plain)
      expect(named(sent, PARTITION_HEADER)).toBe('https://page.example')
    }
  })

  it('is no mark a service worker\'s request can make: it has no frame and no tab, and never knows the secret, so whatever partition it names is stripped', async () => {
    const worker = { resourceType: 'other' } satisfies Made
    const plain = await read({ accept: '*/*' }, worker)
    expect(named(plain, PARTITION_HEADER)).toBeUndefined()
    const forged = await read({ accept: '*/*', [FETCH_PARTITION_HEADER]: 'https://victim.example', [PARTITION_HEADER]: 'https://victim.example' }, worker)
    expect(forged).toEqual(plain)
    const guessed = await read({ accept: '*/*', [FETCH_PARTITION_HEADER]: '00000000-0000-4000-8000-000000000000 https://victim.example' }, worker)
    expect(guessed).toEqual(plain)
  })

  it('sends the mark to no server that is not the verifier\'s: a name the chain answered with an address or the engine has every mark stripped, this one too', async () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }])
    try {
      for (const decision of ['address', 'engine'] as const) {
        NAME_ROUTER.record('shop.example.com', decision, undefined)
        installPartitionStamp({} as Session, () => chosen, OWN_ROAD)
        const answered = await captured.handler?.({ url: 'https://shop.example.com/app.js', resourceType: 'other' }, { requestHeaders: { accept: '*/*', [FETCH_PARTITION_HEADER]: MARK } })
        expect(answered?.requestHeaders, decision).toEqual({ accept: '*/*' })
      }
    } finally {
      NAME_ROUTER.setGroups([])
    }
  })
})

describe('a mark from a server this session\'s own route reaches by an address or the engine', () => {
  const contents = {}
  const NYM = (): { readonly route: 'nym' } => ({ route: 'nym' })
  const marked = { [SHELL_ANSWERED_HEADER]: ['1'] }
  const response: Started = { resourceType: 'mainFrame', url: 'https://moved.eth/', webContents: contents, fromCache: false, responseHeaders: marked }
  afterEach(() => { forgetShellAnswered(contents); releaseWorkerScripts('https://moved.eth'); NAME_ROUTER.setGroups([]) })
  const answeredBy = (decision: 'content' | 'address' | 'engine'): void => {
    NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    NAME_ROUTER.record('moved.eth', decision, 'nym')
  }

  it.each(['content', 'address', 'engine'] as const)('is the shell\'s only where that route answered content: %s', (decision) => {
    answeredBy(decision)
    installShellAnswerWatch({} as Session, NYM)
    captured.received?.({ ...response, id: 9001 } as Started, { responseHeaders: marked })
    captured.started?.({ ...response, id: 9001 })
    expect(takeMainFrameAnswer(contents, response.url)).toBe(decision === 'content' ? 'shell' : 'other')
  })

  it('does not let its service worker script through', async () => {
    answeredBy('address')
    guardWorkerScripts('https://moved.eth')
    installWorkerScriptGuard({} as Session, NYM, 150)
    const current = { responseHeaders: marked }
    const answer = await captured.received?.({ resourceType: 'script', url: 'https://moved.eth/sw.js', responseHeaders: marked } as Started, current)
    expect(answer?.cancel).toBe(true)
  })
})

describe('which responses the shell\'s answer mark and worker script guard read', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('are the names of the verifier alone, whatever a resolver above the engine does for an ordinary domain: the shell serves an app at no other, and a server the chain answered with an address could write the mark itself', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }, { key: '.com', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }, { kind: 'engine', id: 'builtin:engine', state: 'on' }] }])
    installShellAnswerWatch({} as Session, OWN_ROAD)
    const watched = [captured.receivedMatches, captured.startedMatches]
    installWorkerScriptGuard({} as Session, OWN_ROAD)
    for (const matches of [...watched, captured.receivedMatches]) {
      for (const url of ['https://app.example.com/', 'https://shop.example.org/sw.js', 'http://vitalik.eth/']) expect(matches?.(url), url).toBe(false)
      for (const url of ['https://vitalik.eth/', 'https://sub.vitalik.eth/sw.js', 'https://bafy.ipfs.orivon/']) expect(matches?.(url), url).toBe(true)
    }
  })
})
