import { describe, expect, it, vi } from 'vitest'
import type { AuthInfo, AuthenticationResponseDetails, WebContents } from 'electron'
import type { SlotAsk } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { AuthChallenges } from '../auth-queue.js'
import { handleLogin, isPageOfServer } from '../login-handler.js'
import { AskedRequests } from '../proxy-login.js'
import { raiseProxySheet } from '../proxy-sheet.js'
import type { ProxyTab } from '../proxy-sheet.js'
import { ProxySignIns } from '../proxy-sign-ins.js'

const WINDOW = {} as ShellWindow
const TAB = {} as WebContents
const PAGE = 'https://site.example/page'

const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

function setup (over: { integration?: WebContents, tab?: boolean, pageUrl?: string, waiting?: boolean, byPage?: boolean, started?: string | null } = {}): {
  deps: Parameters<typeof handleLogin>[0]
  challenges: AuthChallenges
  asks: SlotAsk[]
  cancel: ReturnType<typeof vi.fn>
  contents: WebContents
  pending: Array<string | null>
  /** The address the browser started the tab's last navigation with: null for one a page started, undefined for the one asked for. */
  start: { url: string | null | undefined, asked: string }
} {
  let n = 0
  const challenges = new AuthChallenges({ schedule: () => () => undefined, newId: () => `c${String(++n)}` })
  const asks: SlotAsk[] = []
  const cancel = vi.fn()
  const pending: Array<string | null> = []
  const start = { url: over.started, asked: '' }
  const contents = { id: 7, getURL: () => over.pageUrl ?? PAGE } as unknown as WebContents
  const sheet = { challenges, ask: (ask: SlotAsk) => { asks.push(ask); return { cancel } }, loadOf: () => 1 }
  const signIns = new ProxySignIns<ProxyTab>({
    same: (one, other) => one.contents === other.contents,
    waitingTab: (besides) => over.waiting === true && besides === undefined ? { window: WINDOW, tabId: 'waiting', contents: TAB } : undefined,
    inFront: () => true,
    raise: (...args) => raiseProxySheet(sheet, ...args),
    changed: () => undefined,
    given: () => undefined,
    renewed: () => undefined,
    log: () => undefined
  })
  return {
    deps: {
      ...sheet,
      findTab: (candidate) => candidate === contents && over.tab !== false ? { window: WINDOW, tabId: 't1' } : null,
      ofIntegration: (candidate) => candidate === over.integration,
      pending: (_contents, url) => { pending.push(url) },
      startedByBrowser: () => start.url === undefined ? start.asked : start.url,
      proxies: { signIns, transport: async () => 'http', requests: new AskedRequests(), openedByPerson: () => over.byPage !== true }
    },
    challenges, asks, cancel, contents, pending, start
  }
}

const details = (patch: Partial<AuthenticationResponseDetails & { isMainFrame: boolean }> = {}): AuthenticationResponseDetails =>
  ({ url: 'http://127.0.0.1:8080/secret', pid: 1, isRequestForNavigation: true, firstAuthAttempt: true, isMainFrame: true, ...patch })
const info = (patch: Partial<AuthInfo> = {}): AuthInfo => ({ isProxy: false, scheme: 'basic', host: '127.0.0.1', port: 8080, realm: 'Staging', ...patch })

function run (s: ReturnType<typeof setup>, d = details(), i = info(), contents: WebContents | null = s.contents): { prevented: boolean, callback: ReturnType<typeof vi.fn> } {
  const callback = vi.fn()
  let prevented = false
  s.start.asked = d.url
  handleLogin(s.deps, { preventDefault: () => { prevented = true } }, contents, d, i, callback)
  return { prevented, callback }
}

describe('handleLogin', () => {
  it('raises a sheet for a tab, holds the default answer and asks for the centre slot', () => {
    const s = setup()
    const { prevented, callback } = run(s)
    expect(prevented).toBe(true)
    expect(callback).not.toHaveBeenCalled()
    expect(s.asks).toHaveLength(1)
    expect(s.asks[0]).toMatchObject({ window: WINDOW, tabId: 't1', slot: 'center', overlay: 'auth-sheet', payload: { id: 'c1' } })
    expect(s.challenges.get('c1')).toMatchObject({ first: true, insecure: true, mismatch: false, server: { scheme: 'http', host: '127.0.0.1', port: 8080, realm: 'Staging' } })
  })

  it('leaves a challenge that something else already answered, such as the front of a routed app, with no sheet', () => {
    const s = setup()
    const callback = vi.fn()
    handleLogin(s.deps, { preventDefault: () => undefined, defaultPrevented: true }, s.contents, details(), info({ isProxy: true, host: '127.0.0.1', port: 41234 }), callback)
    expect(s.asks).toEqual([])
    expect(callback).not.toHaveBeenCalled()
    expect(s.challenges.get('c1')).toBeUndefined()
  })

  it('shows the page a main-frame request is for in the tab while the sheet waits, and stops when it is answered', () => {
    const s = setup({ pageUrl: 'orivon://newtab/' })
    run(s)
    expect(s.pending).toEqual(['http://127.0.0.1:8080/secret'])
    s.challenges.answer('c1', { username: 'u', password: 'p' })
    expect(s.pending).toEqual(['http://127.0.0.1:8080/secret', null])
  })

  it('keeps the address of the page on screen when that page, and not the person, asked for another site\'s sign-in', () => {
    const s = setup({ pageUrl: PAGE, started: null })
    run(s, details({ url: 'https://other.example/secret' }), info({ host: 'other.example', port: 443 }))
    expect(s.asks).toHaveLength(1)
    expect(s.pending).toEqual([])
  })

  it('keeps it too when a page\'s reload is sent on to another site, or a proxy asks for a page a page asked for', async () => {
    const sent = setup({ pageUrl: PAGE, started: PAGE })
    run(sent, details({ url: 'https://other.example/secret' }), info({ host: 'other.example', port: 443 }))
    expect(sent.pending).toEqual([])
    const proxied = setup({ pageUrl: PAGE, started: null })
    run(proxied, details({ url: 'http://other.example/' }), info({ isProxy: true, host: 'proxy.lan', port: 3128 }))
    await settle()
    expect(proxied.pending.filter((url) => url !== null)).toEqual([])
  })

  it('names the page a site asks of itself, whoever started it, and the one the person typed under its secure address', () => {
    const same = setup({ pageUrl: PAGE, started: null })
    run(same, details({ url: 'https://site.example/admin' }), info({ host: 'site.example', port: 443 }))
    expect(same.pending).toEqual(['https://site.example/admin'])
    const upgraded = setup({ pageUrl: PAGE, started: 'http://other.example/' })
    run(upgraded, details({ url: 'https://other.example/' }), info({ host: 'other.example', port: 443 }))
    expect(upgraded.pending).toEqual(['https://other.example/'])
  })

  it('shows no address for a part of the page, which is not the page the tab is loading', () => {
    const s = setup()
    run(s, details({ isMainFrame: false, isRequestForNavigation: false }))
    expect(s.pending).toEqual([])
  })

  it('leaves anything that is not a tab to Electron, which cancels it', () => {
    const notATab = setup({ tab: false })
    const none = setup()
    for (const [s, contents] of [[notATab, notATab.contents], [none, null]] as const) {
      const { prevented, callback } = run(s, details(), info(), contents)
      expect(prevented).toBe(false)
      expect(callback).not.toHaveBeenCalled()
      expect(s.asks).toHaveLength(0)
    }
  })

  it('passes the answer on: credentials to the callback, a cancel as no arguments', () => {
    const s = setup()
    const a = run(s)
    s.challenges.answer('c1', { username: 'u', password: 'p' })
    expect(a.callback).toHaveBeenCalledWith('u', 'p')
    const b = run(s, details(), info({ realm: 'B' }))
    s.asks[1]?.closed('escape')
    expect(b.callback).toHaveBeenCalledWith()
  })

  it('cancels the challenge whenever its sheet ends without an answer', () => {
    const s = setup()
    const { callback } = run(s)
    s.asks[0]?.closed('tab-closed')
    expect(callback).toHaveBeenCalledWith()
  })

  it('takes the sheet away when the challenge waited too long', () => {
    const s = setup()
    const timers: Array<() => void> = []
    const deps = { ...s.deps, challenges: new AuthChallenges({ schedule: (fn) => { timers.push(fn); return () => undefined }, newId: () => 'x1' }) }
    handleLogin(deps, { preventDefault: () => undefined }, s.contents, details(), info(), () => undefined)
    timers[0]?.()
    expect(s.cancel).toHaveBeenCalledOnce()
  })

  it('flags a proxy, never calls it insecure, and never compares it with the page', async () => {
    const s = setup()
    run(s, details({ url: 'http://example.com/', isMainFrame: false }), info({ isProxy: true, host: 'proxy.lan', port: 3128 }))
    await settle()
    expect(s.challenges.get('c1')).toMatchObject({ insecure: false, mismatch: false, server: { isProxy: true } })
  })

  it('does not call an https request insecure', () => {
    const s = setup()
    run(s, details({ url: 'https://127.0.0.1:8080/x' }))
    expect(s.challenges.get('c1')?.insecure).toBe(false)
  })

  it('flags a subresource from another server, and accepts one from the page\'s own', () => {
    const s = setup({ pageUrl: 'http://127.0.0.1:8080/page' })
    run(s, details({ url: 'http://127.0.0.1:9090/img.png', isMainFrame: false, isRequestForNavigation: false }), info({ port: 9090 }))
    expect(s.challenges.get('c1')?.mismatch).toBe(true)
    run(s, details({ url: 'http://127.0.0.1:8080/img.png', isMainFrame: false, isRequestForNavigation: false }), info({ realm: 'other' }))
    expect(s.challenges.get('c2')?.mismatch).toBe(false)
  })

  it('treats an iframe navigation as a subresource, and judges a request that does not say by the page the tab is on', () => {
    const s = setup({ pageUrl: 'http://127.0.0.1:9090/page' })
    run(s, details({ isMainFrame: false }))
    expect(s.challenges.get('c1')?.mismatch).toBe(true)
    // A navigation request that does not say whether it is a frame's is never taken for the page's own.
    const { isMainFrame: _unused, ...untyped } = details({ isRequestForNavigation: true }) as AuthenticationResponseDetails & { isMainFrame?: boolean }
    run(s, untyped, info({ realm: 'n' }))
    expect(s.challenges.get('c2')?.mismatch).toBe(true)
    const own = setup({ pageUrl: 'http://127.0.0.1:8080/page' })
    run(own, untyped, info({ realm: 'n' }))
    expect(own.challenges.get('c1')?.mismatch).toBe(false)
  })

  it('cancels an address it cannot read', () => {
    const s = setup()
    const { prevented, callback } = run(s, details({ url: 'not a url' }))
    expect(prevented).toBe(true)
    expect(callback).toHaveBeenCalledWith()
    expect(s.asks).toHaveLength(0)
  })

  it('answers a repeat of a cancelled server at once, without a sheet', () => {
    const s = setup()
    run(s)
    s.asks[0]?.closed('escape')
    const again = run(s)
    expect(again.prevented).toBe(true)
    expect(again.callback).toHaveBeenCalledWith()
    expect(s.asks).toHaveLength(1)
  })

  it('marks a second ask after a wrong answer as a retry', () => {
    const s = setup()
    run(s)
    s.challenges.answer('c1', { username: 'alice', password: 'no' })
    run(s, details({ firstAuthAttempt: false }))
    expect(s.challenges.get('c2')).toMatchObject({ first: false, username: 'alice' })
  })
})

describe('a proxy\'s challenge', () => {
  const PROXY = info({ isProxy: true, host: 'proxy.lan', port: 3128, realm: 'Corp' })
  const HOST = { isMainFrame: false, isRequestForNavigation: false, pid: 40 }
  const submit = (s: ReturnType<typeof setup>, id: string, password: string): void => { s.challenges.answer(id, { username: 'ann', password }) }

  it('is asked over the tab whose page met it, and the page it waits for is shown meanwhile', async () => {
    const s = setup()
    const { prevented, callback } = run(s, details({ url: 'http://news.example/' }), PROXY)
    await settle()
    expect(prevented).toBe(true)
    expect(s.asks).toMatchObject([{ tabId: 't1', slot: 'center', overlay: 'auth-sheet', payload: { id: 'c1' } }])
    submit(s, 'c1', 'right')
    await settle()
    expect(callback).toHaveBeenCalledWith('ann', 'right')
    expect(s.pending).toEqual(['http://news.example/', null])
  })

  it('from a host process, which has no page, is asked over a tab that waits, and answered once for all its requests', async () => {
    const s = setup({ waiting: true })
    const calls = ['https://one.example/', 'https://two.example/'].map((url) => run(s, details({ ...HOST, url }), PROXY, null))
    await settle()
    expect(s.asks).toMatchObject([{ tabId: 'waiting' }])
    submit(s, 'c1', 'right')
    await settle()
    for (const { prevented, callback } of calls) {
      expect(prevented).toBe(true)
      expect(callback.mock.calls).toEqual([['ann', 'right']])
    }
    const later = run(s, details({ url: 'http://news.example/' }), PROXY)
    await settle()
    expect(later.callback).toHaveBeenCalledWith('ann', 'right')
    expect(s.asks).toHaveLength(1)
  })

  it('from a host process while no tab waits ends the request, with no sheet', async () => {
    const s = setup()
    const { callback } = run(s, details(HOST), PROXY, null)
    await settle()
    expect(callback.mock.calls).toEqual([[]])
    expect(s.asks).toEqual([])
  })

  it('asks again with the username when the answer was wrong, and tells one request\'s refusal from another\'s first ask', async () => {
    const s = setup({ waiting: true })
    const [a, b] = ['https://one.example/', 'https://two.example/']
    run(s, details({ ...HOST, url: a }), PROXY, null)
    await settle()
    submit(s, 'c1', 'wrong')
    await settle()
    const again = run(s, details({ ...HOST, url: a, firstAuthAttempt: false }), PROXY, null)
    const other = run(s, details({ ...HOST, url: b }), PROXY, null)
    await settle()
    expect(s.challenges.get('c2')).toMatchObject({ first: false, username: 'ann' })
    expect(other.callback, 'the refused answer is not tried for another request').not.toHaveBeenCalled()
    submit(s, 'c2', 'right')
    await settle()
    expect([again.callback.mock.calls, other.callback.mock.calls]).toEqual([[['ann', 'right']], [['ann', 'right']]])
  })

  it('of another proxy a redirect took the same request to is a first ask, not a refusal', async () => {
    const s = setup({ waiting: true })
    run(s, details(HOST), PROXY, null)
    await settle()
    submit(s, 'c1', 'right')
    await settle()
    run(s, details({ ...HOST, firstAuthAttempt: false }), info({ ...PROXY, host: 'other.lan' }), null)
    await settle()
    expect(s.challenges.get('c2')).toMatchObject({ first: true, username: '', server: { host: 'other.lan' } })
  })

  it('from the hidden page of an integration\'s host is Orivon\'s own: asked over a tab that waits, answered to the proxy, and to no server that asks', async () => {
    const page = { id: 9, getURL: () => 'https://nodes.example/node.html' } as unknown as WebContents
    const s = setup({ waiting: true, integration: page })
    const { prevented, callback } = run(s, details(HOST), PROXY, page)
    await settle()
    expect(prevented).toBe(true)
    expect(s.asks).toMatchObject([{ tabId: 'waiting' }])
    submit(s, 'c1', 'right')
    await settle()
    expect(callback.mock.calls).toEqual([['ann', 'right']])
    expect(s.pending, 'the tab shows no address for it').toEqual([])
    expect(run(s, details(HOST), info(), page).prevented, 'a server\'s own challenge keeps Electron\'s no').toBe(false)
  })

  it('from the hidden page of an integration\'s host while no tab waits ends the request, with no sheet', async () => {
    const page = { id: 9, getURL: () => 'https://nodes.example/node.html' } as unknown as WebContents
    const s = setup({ integration: page })
    const { callback } = run(s, details(HOST), PROXY, page)
    await settle()
    expect(callback.mock.calls).toEqual([[]])
    expect(s.asks).toEqual([])
  })

  it('from web contents that are no tab gets an answer already given, and never a sheet', async () => {
    const s = setup({ waiting: true })
    const page = { id: 9, getURL: () => 'chrome-extension://x/' } as unknown as WebContents
    const before = run(s, details(HOST), PROXY, page)
    await settle()
    expect(before.callback).toHaveBeenCalledWith()
    expect(s.asks).toEqual([])
    run(s, details(HOST), PROXY, null)
    await settle()
    submit(s, 'c1', 'right')
    const after = run(s, details(HOST), PROXY, page)
    await settle()
    expect(after.callback).toHaveBeenCalledWith('ann', 'right')
  })

  it('of one of Orivon\'s own fronts that nobody answered is cancelled: it is no proxy the person knows', async () => {
    const s = setup({ waiting: true })
    const { callback } = run(s, details(), info({ isProxy: true, host: '127.0.0.1', port: 41_234, realm: 'orivon-route' }))
    await settle()
    expect(callback).toHaveBeenCalledWith()
    expect(s.asks).toEqual([])
  })

  it('is not asked again by a page that loads itself after the person turned it away, and is when they load it', async () => {
    const byItself = setup({ byPage: true })
    run(byItself, details({ url: 'http://news.example/' }), PROXY)
    await settle()
    byItself.asks[0]?.closed('escape')
    const again = run(byItself, details({ url: 'http://news.example/' }), PROXY)
    await settle()
    expect(again.callback).toHaveBeenCalledWith()
    expect(byItself.asks).toHaveLength(1)
  })

  it('of an IPv6 proxy names the address as the proxy settings and the nodes do', async () => {
    const s = setup({ waiting: true })
    run(s, details(HOST), info({ ...PROXY, host: '[2001:db8::1]' }), null)
    await settle()
    expect(s.challenges.get('c1')?.server.host).toBe('2001:db8::1')
  })

  it('is over when its sheet goes with the tab, and turned away when the person closes it', async () => {
    const gone = setup({ waiting: true })
    const first = run(gone, details(HOST), PROXY, null)
    await settle()
    gone.asks[0]?.closed('tab-closed')
    await settle()
    expect(first.callback).toHaveBeenCalledWith()
    run(gone, details(HOST), PROXY, null)
    await settle()
    expect(gone.asks, 'nobody said no: the next request asks').toHaveLength(2)
    const away = setup({ waiting: true })
    run(away, details(HOST), PROXY, null)
    await settle()
    away.asks[0]?.closed('escape')
    run(away, details(HOST), PROXY, null)
    await settle()
    expect(away.asks).toHaveLength(1)
  })
})

describe('isPageOfServer', () => {
  const server = { scheme: 'https', host: 'Site.Example', port: 443, isProxy: false, realm: '' }
  it('compares host and port, with the scheme\'s own port filled in', () => {
    expect(isPageOfServer('https://site.example/a', server)).toBe(true)
    expect(isPageOfServer('https://site.example:444/a', server)).toBe(false)
    expect(isPageOfServer('https://other.example/a', server)).toBe(false)
    expect(isPageOfServer('http://[::1]:80/', { ...server, host: '::1', port: 80 })).toBe(true)
  })
  it('matches no page that is not on the web', () => {
    for (const url of ['orivon://settings', 'about:blank', 'file:///x', '', 'nonsense']) expect(isPageOfServer(url, server), url).toBe(false)
  })
})
