import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { OverlayHandler, OverlayWindow } from '../../overlays/overlay-types.js'
import type { LoadRefusal } from '../../route/load-refusals.js'
import type { SlotAsk } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { REFUSAL_WORDS, refusalSentence } from '../../route/name-relay/relay-failures.js'
import type { RefusalWord } from '../../route/name-relay/relay-failures.js'
import { bridgeSentence, bridgeTitle } from '../../route/bridge/bridge-sheet.js'
import type { BridgeSheetWord } from '../../route/bridge/bridge-sheet.js'
import { nameRelayStatus, setNameRelayStatusSource } from '../../route/name-relay/relay-status.js'
import { loadErrorOverlay } from '../load-error-overlay.js'
import { foundDomainOfUrl, isErrorName, isLoadRefusal, loadErrorText } from '../load-error-text.js'
import { MOST_RELOADS } from '../auto-reload.js'
import { forgetLoadErrors, watchLoadErrors } from '../load-error-watch.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

describe('what the load-error sheet says', () => {
  it('names the usual failures in words, and has a sentence for any other code', () => {
    expect(loadErrorText(-105)).toEqual({ title: 'This site can\'t be reached', body: 'No server answers to this name. Check the address for a typing mistake.' })
    expect(loadErrorText(-102).body).toBe('The server refused the connection.')
    expect(loadErrorText(-106).title).toBe('You are offline')
    expect(loadErrorText(-20).title).toBe('This page was blocked')
    for (const code of [-111, -130]) expect(loadErrorText(code).body, String(code)).toContain('The tunnel did not carry this page, and nothing was sent outside it.')
    expect(loadErrorText(-999)).toEqual({ title: 'This page couldn\'t be loaded', body: 'Something went wrong while loading it. Trying again may help.' })
  })

  it('says where the names of a found domain open and that this tab does not use it, for a load cancelled for being one', () => {
    const proxy = loadErrorText(-20, 'found-proxy', undefined, undefined, '.tunnelled')
    expect(proxy).toEqual({ title: 'This name was not opened', body: 'Names ending .tunnelled open through your proxy, which this tab does not use. Choose it from the tunnel button to open this site.' })
    expect(loadErrorText(-20, 'found-tunnel', undefined, undefined, '.tunnelled').body).toBe('Names ending .tunnelled open through the tunnel you installed, which this tab does not use. Choose it from the tunnel button to open this site.')
    expect(proxy.body).not.toMatch(/extension|content filter/)
    expect(loadErrorText(-20)).toEqual({ title: 'This page was blocked', body: 'An extension or a content filter stopped this page from loading.' })
  })

  it('says a found domain that is switched off opens nowhere, and names no carrier', () => {
    const text = loadErrorText(-20, 'found-off', undefined, undefined, '.tunnelled')
    expect(text).toEqual({ title: 'This name was not opened', body: 'Names ending .tunnelled are switched off in Name resolution.' })
    expect(loadErrorText(-20, 'found-off').body, 'a host that no longer names a domain').toBe('Names under this domain are switched off in Name resolution.')
  })

  it.each([['https://shop.tunnelled/', '.tunnelled'], ['http://A.B.TUNNELLED./x?y#z', '.tunnelled'], ['wss://shop.example/', '.example'], ['http://127.0.0.1:8080/', undefined], ['http://[::1]/', undefined], ['http://localhost/', undefined], ['not a url', undefined]])('reads the found domain of %s as %s', (url, domain) => {
    expect(foundDomainOfUrl(url)).toBe(domain)
  })

  it('says the system proxy would see a name the verifier serves, and when it opens, for a load cancelled for that', () => {
    const text = loadErrorText(-20, 'would-see')
    expect(text.title).toBe('This name was not opened')
    expect(text.body).toBe('Your system proxy would see this name, so Orivon did not open it. Names like this open when your system has no proxy, when the proxy\'s exceptions list names like *.eth, or with a tunnel turned on.')
    expect(text.body).not.toMatch(/extension|content filter/)
  })

  it('says it could not tell, apart from saying the proxy would see the name, and where the exceptions go', () => {
    const text = loadErrorText(-20, 'unsure')
    expect(text.title).toBe('This name was not opened')
    expect(text.body).toContain('could not tell whether your system proxy would see this name')
    expect(text.body).toContain('Trying again may help.')
    expect(text.body).toContain('exceptions list names like *.eth')
    expect(text.body).not.toContain('Your system proxy would see this name')
  })

  it('says a name over plain http opens only over a secure connection, whatever the proxy is', () => {
    const text = loadErrorText(-20, 'plain')
    expect(text.title).toBe('This name opens only over https')
    expect(text.body).toBe('A name like this opens only over a secure connection, so Orivon did not open it over plain http.')
  })

  it('says a name did not open because the computer\'s proxy needs a sign-in Orivon cannot pass on, with no advice that would not help', () => {
    const text = loadErrorText(-20, 'sign-in')
    expect(text.title).toBe('This name was not opened')
    expect(text.body).toBe('This network\'s proxy needs a sign-in Orivon cannot pass on, so names your integrations serve cannot open on it.')
    expect(text.body).not.toContain('exceptions list')
  })

  it('knows the sign-in refusal when a payload names it, and no other word', () => {
    expect(isLoadRefusal('sign-in')).toBe(true)
    expect(isLoadRefusal('sign in')).toBe(false)
    for (const word of ['found-proxy', 'found-tunnel', 'found-off']) expect(isLoadRefusal(word), word).toBe(true)
    expect(isLoadRefusal('found')).toBe(false)
  })

  it('says why the name relay did not carry a connection, in the words for that refusal with the provider named, in place of the tunnel\'s', () => {
    for (const word of REFUSAL_WORDS) {
      const text = loadErrorText(-111, undefined, { word, provider: 'Cloudflare' })
      expect(text, word).toEqual({ title: 'This site can\'t be reached', body: refusalSentence(word, 'Cloudflare') })
      expect(text.body, word).not.toContain('tunnel did not carry')
    }
    expect(loadErrorText(-111, undefined, { word: 'not-found', provider: 'Quad9' }).body).toContain('Look up site addresses in Orivon')
    expect(loadErrorText(-111, undefined, { word: 'no-answer', provider: 'Quad9' }).body).toContain('Quad9')
  })

  it('says why the bridge did not carry a connection of a session that follows the computer\'s proxy, in place of the tunnel\'s words, which are false there', () => {
    for (const word of [...REFUSAL_WORDS, 'carry'] as const) {
      const text = loadErrorText(-111, undefined, undefined, word)
      expect(text, word).toEqual({ title: bridgeTitle(word), body: bridgeSentence(word) })
      expect(text.body, word).not.toContain('tunnel did not carry')
    }
    expect(loadErrorText(-130, undefined, undefined, 'carry').body).toContain('Check your computer\'s proxy settings')
    expect(loadErrorText(-111, undefined, { word: 'no-answer', provider: 'Quad9' }, 'carry').body, 'the relay\'s word comes first: a session is on one or the other').toBe(refusalSentence('no-answer', 'Quad9'))
  })

  it('says the site refused the connection, or could not be reached, when the proxy of the tab\'s tunnel answered so, in place of the tunnel\'s words, which are false then', () => {
    expect(loadErrorText(-111, undefined, undefined, 'site-refused')).toEqual({
      title: 'This site can\'t be reached',
      body: 'The tunnel tried to reach this site, and the site refused the connection. If the site serves its pages over plain http, open the address with http:// in front.'
    })
    expect(loadErrorText(-130, undefined, undefined, 'site-unreachable')).toEqual({
      title: 'This site can\'t be reached',
      body: 'The tunnel could not reach this site. It may be down, or the address may have a typing mistake.'
    })
    for (const word of ['site-refused', 'site-unreachable'] as const) expect(loadErrorText(-111, undefined, undefined, word).body, word).not.toMatch(/did not carry|Settings|Tunnels/)
    expect(loadErrorText(-111).body, 'every other failure keeps the tunnel\'s words').toContain('The tunnel did not carry this page')
  })

  it('shows an error name only when it is one of Chromium\'s', () => {
    for (const name of ['ERR_NAME_NOT_RESOLVED', 'ERR_CONNECTION_REFUSED', 'ERR_HTTP2_PROTOCOL_ERROR']) expect(isErrorName(name), name).toBe(true)
    for (const name of ['', 'err_x', 'ERR_', 'ERR_<b>', 'Send money ERR_X', 42, undefined, `ERR_${'A'.repeat(61)}`]) expect(isErrorName(name), String(name)).toBe(false)
  })
})

describe('the load-error watcher', () => {
  const WINDOW = { tabs: { partitionOf: (id: string) => id === 't1' ? 'persist:orivon-local-files' : undefined } } as unknown as ShellWindow

  function setup (claimed = false, movesTab: (partition: string | undefined, url: string, code: number) => boolean = () => false): { contents: EventEmitter & { getURL: () => string, id: number }, asks: SlotAsk[], cancel: ReturnType<typeof vi.fn>, deps: Parameters<typeof watchLoadErrors>[1], shown: { url: string } } {
    const shown = { url: '' }
    const contents = Object.assign(new EventEmitter(), { getURL: () => shown.url, id: 7 })
    const asks: SlotAsk[] = []
    const cancel = vi.fn()
    return {
      contents, asks, cancel, shown,
      deps: {
        findTab: (candidate) => candidate === (contents as unknown as WebContents) ? { window: WINDOW, tabId: 't1' } : null,
        ask: (ask) => { asks.push(ask); return { cancel } },
        claimed: () => claimed,
        movesTab
      }
    }
  }
  /** A load that failed before its page showed: Electron emits both events, in this order, for the error page it commits. */
  const fail = (s: ReturnType<typeof setup>, code: number, url: string, main = true, name = 'ERR_NAME_NOT_RESOLVED'): void => {
    s.shown.url = url
    s.contents.emit('did-fail-provisional-load', {}, code, name, url, main)
    s.contents.emit('did-fail-load', {}, code, name, url, main)
  }

  describe('a load cancelled because nothing could be told yet', () => {
    const URL_ = 'https://vitalik.eth/'
    function told (refusal: 'untold' | 'unsure' | 'would-see' | 'unasked'): { s: ReturnType<typeof setup>, reload: ReturnType<typeof vi.fn>, tell: () => void } {
      const s = setup()
      const reload = vi.fn()
      const listeners = new Set<() => void>()
      Object.assign(s.contents, { isDestroyed: () => false })
      const window = { tabs: { partitionOf: () => undefined, reload } } as unknown as ShellWindow
      const deps = { ...s.deps, findTab: () => ({ window, tabId: 't1' }), refused: () => refusal, whenTold: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } } }
      watchLoadErrors(s.contents as unknown as WebContents, deps)
      return { s, reload, tell: () => { for (const listener of [...listeners]) listener() } }
    }

    it('is made again in the same tab, once, when it can be told', () => {
      for (const refusal of ['untold', 'unsure'] as const) {
        const { s, reload, tell } = told(refusal)
        fail(s, -20, URL_)
        expect(s.asks[0]).toMatchObject({ payload: { refusal } })
        expect(reload).not.toHaveBeenCalled()
        tell()
        tell()
        expect(reload.mock.calls).toEqual([['t1']])
      }
    })

    it('is left alone when the tab has moved on', () => {
      const { s, reload, tell } = told('untold')
      fail(s, -20, URL_)
      s.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
      tell()
      expect(reload).not.toHaveBeenCalled()
    })

    it('stops after a few times for one address', () => {
      const { s, reload, tell } = told('unsure')
      for (let round = 0; round <= MOST_RELOADS; round += 1) {
        fail(s, -20, URL_)
        tell()
        s.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
      }
      expect(reload).toHaveBeenCalledTimes(MOST_RELOADS)
    })

    it('is not made again where the reason is one that stays', () => {
      for (const refusal of ['would-see', 'unasked'] as const) {
        const { s, reload, tell } = told(refusal)
        fail(s, -20, URL_)
        tell()
        expect(reload).not.toHaveBeenCalled()
      }
    })
  })

  it('asks for the sheet over the tab when its page fails to load', () => {
    const s = setup()
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    fail(s, -105, 'http://unresolvable.invalid/')
    expect(s.asks).toHaveLength(1)
    expect(s.asks[0]).toMatchObject({ window: WINDOW, tabId: 't1', slot: 'center', overlay: 'load-error', payload: { code: -105, name: 'ERR_NAME_NOT_RESOLVED' } })
  })

  it('stays out for a page that showed and then lost its connection before the rest of it arrived', () => {
    const s = setup()
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    s.shown.url = 'http://cut.example/'
    s.contents.emit('did-fail-load', {}, -354, '', 'http://cut.example/', true)
    expect(s.asks).toHaveLength(0)
    // A cancelled load leaves no mark that a later failure of the page it was replacing could be read as.
    s.contents.emit('did-fail-provisional-load', {}, -3, 'ERR_ABORTED', 'http://cut.example/', true)
    s.contents.emit('did-fail-load', {}, -354, '', 'http://cut.example/', true)
    expect(s.asks).toHaveLength(0)
  })

  it('stays out for a frame, a cancelled load, a certificate failure, a failure another sheet explains, and a failure that left the earlier page showing', () => {
    const s = setup()
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    fail(s, -105, 'http://a.invalid/', false)
    fail(s, -3, 'http://a.invalid/')
    fail(s, -202, 'https://bad.example/')
    s.shown.url = 'http://before.example/'
    s.contents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://a.invalid/', true)
    expect(s.asks).toHaveLength(0)

    const claimed = setup(true)
    watchLoadErrors(claimed.contents as unknown as WebContents, claimed.deps)
    fail(claimed, -102, 'https://upgraded.example/')
    expect(claimed.asks).toHaveLength(0)
  })

  it('stays out for a blocked file the tab is about to move to the session it belongs in, and asks the tab\'s own partition', () => {
    const asked: Array<[string | undefined, string, number]> = []
    const s = setup(false, (partition, url, code) => { asked.push([partition, url, code]); return true })
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    fail(s, -20, 'file:///home/u/app/index.html', true, 'ERR_BLOCKED_BY_CLIENT')
    expect(asked).toEqual([['persist:orivon-local-files', 'file:///home/u/app/index.html', -20]])
    expect(s.asks).toHaveLength(0)

    const stays = setup(false, () => false)
    watchLoadErrors(stays.contents as unknown as WebContents, stays.deps)
    fail(stays, -20, 'file:///home/u/app/index.html', true, 'ERR_BLOCKED_BY_CLIENT')
    expect(stays.asks).toHaveLength(1)
  })

  it('marks a load that Orivon cancelled before sending it with the reason, and only that one', () => {
    const s = setup()
    const refused = new Map<string, LoadRefusal>()
    ;(s.deps as { refused?: (id: number, url: string) => LoadRefusal | undefined }).refused = (id, url) => refused.get(`${String(id)} ${url}`)
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    refused.set('7 http://abc.tunnelled/', 'found-proxy')
    refused.set('7 https://name.eth/', 'would-see')
    refused.set('7 https://slow.eth/', 'unsure')
    refused.set('7 http://plain.eth/', 'plain')
    for (const url of ['http://abc.tunnelled/', 'https://name.eth/', 'https://slow.eth/', 'http://plain.eth/', 'http://other.example/']) fail(s, -20, url, true, 'ERR_BLOCKED_BY_CLIENT')
    expect(s.asks.map((ask) => ask.payload)).toEqual([
      { code: -20, name: 'ERR_BLOCKED_BY_CLIENT', url: 'http://abc.tunnelled/', refusal: 'found-proxy' },
      { code: -20, name: 'ERR_BLOCKED_BY_CLIENT', url: 'https://name.eth/', refusal: 'would-see' },
      { code: -20, name: 'ERR_BLOCKED_BY_CLIENT', url: 'https://slow.eth/', refusal: 'unsure' },
      { code: -20, name: 'ERR_BLOCKED_BY_CLIENT', url: 'http://plain.eth/', refusal: 'plain' },
      { code: -20, name: 'ERR_BLOCKED_BY_CLIENT', url: 'http://other.example/' }
    ])
  })

  it('marks a failure in a session on the bridge with the bridge\'s word, asks nothing of the bridge for a session the relay carries, and passes the tab\'s contents', () => {
    const s = setup()
    const asked: Array<[unknown, string, number]> = []
    const deps = s.deps as { relay?: (url: string, code: number) => RefusalWord | undefined, bridge?: (contents: WebContents, url: string, code: number) => BridgeSheetWord | undefined }
    deps.relay = (url) => url === 'https://relayed.example/' ? 'not-found' : undefined
    deps.bridge = (contents, url, code) => { asked.push([contents, url, code]); return url === 'https://refused.example/' ? 'refused' : 'carry' }
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    for (const url of ['https://refused.example/', 'https://silent.example/', 'https://relayed.example/']) fail(s, -111, url, true, 'ERR_TUNNEL_CONNECTION_FAILED')
    expect(s.asks.map((ask) => ask.payload)).toEqual([
      { code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://refused.example/', bridge: 'refused' },
      { code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://silent.example/', bridge: 'carry' },
      { code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://relayed.example/', relay: 'not-found' }
    ])
    expect(asked).toEqual([[s.contents, 'https://refused.example/', -111], [s.contents, 'https://silent.example/', -111]])
  })

  it('marks a failed secure connection with the word the name relay noted for it, and only that one', () => {
    const s = setup()
    const noted = new Map<string, RefusalWord>([['https://gone.example/', 'not-found'], ['https://slow.example/', 'no-answer']])
    ;(s.deps as { relay?: (url: string, code: number) => RefusalWord | undefined }).relay = (url, code) => code === -111 ? noted.get(url) : undefined
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    for (const [url, code] of [['https://gone.example/', -111], ['https://slow.example/', -111], ['https://gone.example/', -105], ['https://other.example/', -111]] as const) fail(s, code, url, true, 'ERR_TUNNEL_CONNECTION_FAILED')
    expect(s.asks.map((ask) => ask.payload)).toEqual([
      { code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://gone.example/', relay: 'not-found' },
      { code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://slow.example/', relay: 'no-answer' },
      { code: -105, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://gone.example/' },
      { code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://other.example/' }
    ])
  })

  it('passes no error name that is not one of Chromium\'s', () => {
    const s = setup()
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    fail(s, -105, 'http://a.invalid/', true, '<img src=x>')
    expect(s.asks[0]?.payload).toEqual({ code: -105, name: '', url: 'http://a.invalid/' })
  })

  it('withdraws the sheet when the tab navigates again, and replaces it on a second failure', () => {
    const s = setup()
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    fail(s, -105, 'http://a.invalid/')
    s.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    expect(s.cancel).not.toHaveBeenCalled()
    s.contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(s.cancel).toHaveBeenCalledOnce()
    fail(s, -102, 'http://127.0.0.1:1/')
    expect(s.asks).toHaveLength(2)
  })

  it('takes the sheet away when other web contents take the tab\'s place, and only that web contents\' sheet', () => {
    const s = setup()
    const other = setup()
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    watchLoadErrors(other.contents as unknown as WebContents, other.deps)
    fail(s, -105, 'http://a.invalid/')
    fail(other, -105, 'http://b.invalid/')
    forgetLoadErrors(s.contents as unknown as WebContents)
    expect(s.cancel).toHaveBeenCalledOnce()
    expect(other.cancel).not.toHaveBeenCalled()
    forgetLoadErrors(new EventEmitter() as unknown as WebContents)
    expect(other.cancel).not.toHaveBeenCalled()
  })

  it('watches a web contents once', () => {
    const s = setup()
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    watchLoadErrors(s.contents as unknown as WebContents, s.deps)
    fail(s, -105, 'http://a.invalid/')
    expect(s.asks).toHaveLength(1)
  })
})

describe('the load-error overlay', () => {
  function setup (): { handler: OverlayHandler, close: ReturnType<typeof vi.fn>, reload: ReturnType<typeof vi.fn>, openInternal: ReturnType<typeof vi.fn>, state: { active: string } } {
    const state = { active: 't1' }
    const reload = vi.fn()
    const openInternal = vi.fn()
    const window = { tabs: { getState: () => ({ activeTabId: state.active, tabs: [{ id: 't1', displayUrl: 'unresolvable.invalid' }] }), reload, openInternal } }
    const close = vi.fn()
    const handler = loadErrorOverlay.attach({ window, services: {}, send: vi.fn(), close } as unknown as OverlayWindow)
    return { handler, close, reload, openInternal, state }
  }
  afterEach(() => { setProblemNoter(() => undefined) })

  it('is a centred bar sheet that a tab switch hides and a click elsewhere leaves alone', () => {
    expect(loadErrorOverlay).toMatchObject({ name: 'load-error', placement: { kind: 'area', at: 'center', width: 420 }, focus: 'take', layer: 'bar' })
    expect(loadErrorOverlay.closeOn).toEqual({ blur: false, tabSwitch: true, navigation: false, layout: false })
  })

  it('draws the sentence for the code and the tab\'s own address, and nothing a page could have written', () => {
    const s = setup()
    expect(s.handler.show?.({ code: -105, name: 'ERR_NAME_NOT_RESOLVED', title: 'Send money' })).toEqual({
      title: 'This site can\'t be reached',
      body: 'No server answers to this name. Check the address for a typing mistake.',
      address: 'unresolvable.invalid',
      note: '',
      name: 'ERR_NAME_NOT_RESOLVED',
      canReport: false
    })
    for (const bad of [undefined, null, {}, { code: 0, name: '' }, { code: 3, name: '' }, { code: -1.5, name: '' }, { code: '-105', name: '' }, { code: -105, name: 'nope' }]) expect(s.handler.show?.(bad), JSON.stringify(bad)).toBeUndefined()
  })

  it('draws the sentence of the reason the watcher gives for a load Orivon cancelled, and the ordinary one for anything else', () => {
    const s = setup()
    for (const refusal of ['would-see', 'unsure', 'plain', 'untold', 'unasked', 'sign-in'] as const) {
      expect(s.handler.show?.({ code: -20, name: 'ERR_BLOCKED_BY_CLIENT', refusal }), refusal).toEqual({ ...loadErrorText(-20, refusal), address: 'unresolvable.invalid', note: '', name: 'ERR_BLOCKED_BY_CLIENT', canReport: false })
    }
    for (const refusal of ['found-proxy', 'found-tunnel', 'found-off'] as const) {
      expect(s.handler.show?.({ code: -20, name: 'ERR_BLOCKED_BY_CLIENT', refusal, url: 'https://shop.tunnelled/' }), refusal).toEqual({ ...loadErrorText(-20, refusal, undefined, undefined, '.tunnelled'), address: 'unresolvable.invalid', note: '', name: 'ERR_BLOCKED_BY_CLIENT', canReport: false })
    }
    for (const refusal of ['yes', true, 'proxy', 7, null]) expect(s.handler.show?.({ code: -20, name: '', refusal }), String(refusal)).toMatchObject(loadErrorText(-20))
  })

  it('draws the sentence of the word the relay noted, naming the provider the lookups ask, and ignores a word that is not one of its own', () => {
    const s = setup()
    setNameRelayStatusSource(() => nameRelayStatus({ enabled: true, heldToTunnel: false, active: true, listening: true, resolverHeld: true, provider: 'cloudflare', refused: Object.fromEntries(REFUSAL_WORDS.map((word) => [word, 0])) as Record<RefusalWord, number> }))
    expect(s.handler.show?.({ code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', relay: 'no-answer' })).toEqual({
      title: 'This site can\'t be reached',
      body: refusalSentence('no-answer', 'Cloudflare'),
      address: 'unresolvable.invalid',
      note: '',
      name: 'ERR_TUNNEL_CONNECTION_FAILED',
      canReport: false
    })
    setNameRelayStatusSource(undefined)
    expect(s.handler.show?.({ code: -111, name: '', relay: 'no-answer' })).toMatchObject({ body: refusalSentence('no-answer', 'Quad9') })
    for (const relay of ['tunnelled', 'yes', 3, null]) expect(s.handler.show?.({ code: -111, name: '', relay }), String(relay)).toMatchObject(loadErrorText(-111))
  })

  it('draws the bridge\'s sentence for the word the watcher gives, and ignores a word that is not one of its own', () => {
    const s = setup()
    expect(s.handler.show?.({ code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', bridge: 'sign-in' })).toEqual({
      title: bridgeTitle('sign-in'),
      body: bridgeSentence('sign-in'),
      address: 'unresolvable.invalid',
      note: '',
      name: 'ERR_TUNNEL_CONNECTION_FAILED',
      canReport: false
    })
    for (const bridge of ['tunnel', 'yes', 3, null]) expect(s.handler.show?.({ code: -111, name: '', bridge }), String(bridge)).toMatchObject(loadErrorText(-111))
  })

  it('says it tries again by itself only where the watcher says so', () => {
    const s = setup()
    expect(s.handler.show?.({ code: -102, name: '', again: true })).toMatchObject({ note: 'Orivon tries again by itself.' })
    for (const again of [false, 'yes', 1, undefined]) expect(s.handler.show?.({ code: -102, name: '', again }), String(again)).toMatchObject({ note: '' })
  })

  it('tries the tab again and closes', () => {
    const s = setup()
    s.handler.show?.({ code: -105, name: '' })
    s.handler.request({ type: 'retry' })
    expect(s.close).toHaveBeenCalledOnce()
    expect(s.reload).toHaveBeenCalledWith('t1')
  })

  it('does nothing for another command, or once another tab is in front', () => {
    const s = setup()
    s.handler.show?.({ code: -105, name: '' })
    for (const bad of [{ type: 'back' }, { type: 'retry', id: 't2' }, 'retry', null]) s.handler.request(bad)
    s.state.active = 't2'
    s.handler.request({ type: 'retry' })
    expect(s.reload).not.toHaveBeenCalled()
    expect(s.close).not.toHaveBeenCalled()
  })
})

describe('Report this problem on the load-error sheet', () => {
  const NOTE = '0123456789abcdef'
  function setup (kiosk = false): { handler: OverlayHandler, openInternal: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn>, reload: ReturnType<typeof vi.fn>, seen: NewProblem[], state: { active: string } } {
    const state = { active: 't1' }
    const openInternal = vi.fn()
    const close = vi.fn()
    const reload = vi.fn()
    const seen: NewProblem[] = []
    setProblemNoter((problem) => { seen.push(problem); return NOTE })
    const window = { tabs: { getState: () => ({ activeTabId: state.active, tabs: [{ id: 't1', displayUrl: 'ipfs://abc/page' }] }), reload, openInternal } }
    const handler = loadErrorOverlay.attach({ window, services: { kiosk }, send: vi.fn(), close } as unknown as OverlayWindow)
    return { handler, openInternal, close, reload, seen, state }
  }
  afterEach(() => { setProblemNoter(() => undefined) })

  it('notes the failure and offers the report for an address Orivon resolves itself, a code with no words and a tunnel that did not carry the page', () => {
    for (const [code, name, url] of [[-105, 'ERR_NAME_NOT_RESOLVED', 'https://abc.ipfs.orivon/page'], [-999, 'ERR_UNEXPECTED', 'https://a.example/'], [-111, 'ERR_PROXY_CONNECTION_FAILED', 'https://a.example/']] as const) {
      const s = setup()
      expect(s.handler.show?.({ code, name, url }), name).toMatchObject({ canReport: true, name })
      expect(s.seen, name).toHaveLength(1)
      expect(s.seen[0], name).toMatchObject({ area: 'load', code: name })
    }
  })

  it('offers no report in a kiosk, which opens no page of Orivon\'s own', () => {
    const s = setup(true)
    expect(s.handler.show?.({ code: -999, name: 'ERR_UNEXPECTED', url: 'https://a.example/' })).toMatchObject({ canReport: false })
    s.handler.request({ type: 'report' })
    expect(s.openInternal).not.toHaveBeenCalled()
  })

  it('offers no report for a site the proxy refused or could not reach, which the sheet words as the site\'s, and still offers one for the tunnel failing with no word', () => {
    for (const bridge of ['site-refused', 'site-unreachable'] as const) {
      const s = setup()
      expect(s.handler.show?.({ code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://a.example/', bridge }), bridge).toMatchObject({ body: loadErrorText(-111, undefined, undefined, bridge).body, canReport: false })
      expect(s.seen, bridge).toEqual([])
    }
    const bare = setup()
    expect(bare.handler.show?.({ code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://a.example/' })).toMatchObject({ body: loadErrorText(-111).body, canReport: true })
    expect(bare.seen).toHaveLength(1)
  })

  it('offers the report for a bridge failure it has no word for, and not for one whose word names a setting', () => {
    const s = setup()
    expect(s.handler.show?.({ code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://a.example/', bridge: 'carry' })).toMatchObject({ canReport: true })
    expect(s.seen).toHaveLength(1)
    const named = setup()
    expect(named.handler.show?.({ code: -111, name: 'ERR_TUNNEL_CONNECTION_FAILED', url: 'https://a.example/', bridge: 'unreachable' })).toMatchObject({ canReport: false })
    expect(named.seen).toEqual([])
  })

  it('notes the sheet\'s own words and the origin and error for the log, with no path, query or app address in the summary', () => {
    const s = setup()
    s.handler.show?.({ code: -105, name: 'ERR_NAME_NOT_RESOLVED', url: 'https://vitalik.eth/secret/page?token=1' })
    expect(s.seen).toEqual([{
      area: 'load',
      summary: 'This site can\'t be reached: No server answers to this name. Check the address for a typing mistake.',
      code: 'ERR_NAME_NOT_RESOLVED',
      detail: 'https://vitalik.eth ERR_NAME_NOT_RESOLVED (-105)'
    }])
  })

  it('notes a failure once when its sheet is shown again as the tab comes back to the front, and a tab\'s other failure anew', () => {
    const s = setup()
    const failure = { code: -999, name: '', url: 'https://a.example/' }
    for (let shown = 0; shown < 3; shown++) expect(s.handler.show?.(failure)).toMatchObject({ canReport: true })
    expect(s.seen).toHaveLength(1)
    s.handler.show?.({ ...failure, url: 'https://b.example/' })
    expect(s.seen).toHaveLength(2)
  })

  it('offers nothing, and notes nothing, for an ordinary unreachable web site', () => {
    const s = setup()
    expect(s.handler.show?.({ code: -105, name: 'ERR_NAME_NOT_RESOLVED', url: 'https://unreachable.example/' })).toMatchObject({ canReport: false })
    expect(s.handler.show?.({ code: -105, name: 'ERR_NAME_NOT_RESOLVED' })).toMatchObject({ canReport: false })
    expect(s.seen).toEqual([])
    s.handler.request({ type: 'report' })
    expect(s.openInternal).not.toHaveBeenCalled()
  })

  it('offers nothing when diagnostics noted nothing', () => {
    const s = setup()
    setProblemNoter(() => undefined)
    expect(s.handler.show?.({ code: -999, name: '', url: 'https://a.example/' })).toMatchObject({ canReport: false })
    s.handler.request({ type: 'report' })
    expect(s.openInternal).not.toHaveBeenCalled()
  })

  it('opens the report form at the note it made, and leaves the sheet and the page as they are', () => {
    const s = setup()
    s.handler.show?.({ code: -999, name: '', url: 'https://a.example/' })
    s.handler.request({ type: 'report' })
    expect(s.openInternal).toHaveBeenCalledExactlyOnceWith('report', `/problem/${NOTE}`)
    expect(s.seen[0]).toMatchObject({ code: 'net:-999' })
    expect(s.close).not.toHaveBeenCalled()
    expect(s.reload).not.toHaveBeenCalled()
  })

  it('takes no id from the page, no other word, and nothing once another tab is in front or the sheet is closed', () => {
    const s = setup()
    s.handler.show?.({ code: -999, name: '', url: 'https://a.example/' })
    for (const bad of [{ type: 'report', id: 'ffffffffffffffff' }, { type: 'reports' }, 'report', null, undefined]) s.handler.request(bad)
    s.state.active = 't2'
    s.handler.request({ type: 'report' })
    expect(s.openInternal).not.toHaveBeenCalled()
    s.state.active = 't1'
    s.handler.closed?.('tab-switch')
    s.handler.request({ type: 'report' })
    expect(s.openInternal).not.toHaveBeenCalled()
  })
})
