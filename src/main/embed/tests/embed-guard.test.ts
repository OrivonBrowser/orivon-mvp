import { describe, expect, it, vi } from 'vitest'
import type { WebPreferences } from 'electron'
import { partitionFor } from '../../../broker/grants/origin-hash.js'
import { committedDocumentAllowed, embedPartitionFor, guestRequestAllowed, hardenGuest, showsLocalPageOn } from '../embed-guard.js'

// ADR-0039: whatever a <webview> asked for, the guest it gets is sandboxed,
// isolated, in the app's own embed partition, running the shell's preload.
// A miss here is silent: the guest still shows the page, with more power
// than the person granted.

const APP = 'https://app.example'
const SETTINGS = { preloadPath: '/out/preload/embed.js', partition: embedPartitionFor(APP), devTools: false }

describe('embedPartitionFor', () => {
  it('is a persist: partition, keyed by the app origin, and never the app\'s own partition', () => {
    const partition = embedPartitionFor(APP)
    expect(partition).toMatch(/^persist:embed-[0-9a-f]{32}$/)
    expect(partition).not.toBe(partitionFor(APP))
    expect(embedPartitionFor('https://other.example')).not.toBe(partition)
  })
})

describe('hardenGuest', () => {
  it('replaces the preload and partition the app named, and locks every security-relevant preference', () => {
    const webPreferences: WebPreferences = {
      preload: '/tmp/the-apps-own.js',
      partition: 'persist:the-apps-choice',
      nodeIntegration: true,
      contextIsolation: false,
      sandbox: false,
      webSecurity: false,
      allowRunningInsecureContent: true,
      nodeIntegrationInSubFrames: true,
      nodeIntegrationInWorker: true,
      webviewTag: true,
      plugins: true,
      devTools: true,
      enableBlinkFeatures: 'Anything',
      additionalArguments: ['--orivon-app-tab']
    }
    const params: Record<string, string> = {
      src: 'https://example.com/',
      preload: 'file:///tmp/the-apps-own.js',
      partition: 'persist:the-apps-choice',
      nodeintegration: 'true',
      disablewebsecurity: 'true',
      allowpopups: 'true',
      webpreferences: 'nodeIntegration=yes',
      enableblinkfeatures: 'Anything',
      plugins: 'true',
      useragent: 'kept'
    }

    hardenGuest(webPreferences, params, SETTINGS)

    expect(webPreferences).toEqual({
      preload: SETTINGS.preloadPath,
      partition: SETTINGS.partition,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      webviewTag: false,
      plugins: false,
      devTools: false,
      disablePopups: false
    })
    expect(params).toEqual({
      src: 'https://example.com/',
      useragent: 'kept',
      partition: SETTINGS.partition,
      preload: SETTINGS.preloadPath
    })
  })

  it('leaves DevTools on only when asked (developer mode)', () => {
    const webPreferences: WebPreferences = {}
    hardenGuest(webPreferences, {}, { ...SETTINGS, devTools: true })
    expect(webPreferences.devTools).toBe(true)
  })
})

// A286: no cancellable webRequest event carries the address a document
// actually connects to, so a "*"-admitted NAME is resolved and checked
// here first, through an injected resolver standing in for the guest
// session's own Session.resolveHost (./embed-host.ts wires the real one).
describe('guestRequestAllowed', () => {
  const wildcard = ['*']
  const exactPrivate = ['https://intranet.internal']

  function resolverAnswering (addresses: readonly string[]): { resolve: (host: string) => Promise<readonly string[]>, calls: string[] } {
    const calls: string[] = []
    return {
      calls,
      resolve: async (host) => { calls.push(host); return addresses }
    }
  }

  it('refuses everything, subresources included, with no live grant, never calling resolve', async () => {
    const { resolve, calls } = resolverAnswering(['93.184.216.34'])
    await expect(guestRequestAllowed('https://example.com/', 'mainFrame', undefined, resolve)).resolves.toBe(false)
    await expect(guestRequestAllowed('https://example.com/x.png', 'image', undefined, resolve)).resolves.toBe(false)
    expect(calls).toEqual([])
  })

  it('judges a top-frame and a subframe document against an exact grant, never calling resolve', async () => {
    const { resolve, calls } = resolverAnswering(['93.184.216.34'])
    const granted = ['https://example.com']
    await expect(guestRequestAllowed('https://example.com/page', 'mainFrame', granted, resolve)).resolves.toBe(true)
    await expect(guestRequestAllowed('https://other.example/page', 'mainFrame', granted, resolve)).resolves.toBe(false)
    await expect(guestRequestAllowed('https://other.example/frame', 'subFrame', granted, resolve)).resolves.toBe(false)
    // What an <object> or <embed> loads as a document is one too.
    await expect(guestRequestAllowed('https://other.example/frame', 'object', granted, resolve)).resolves.toBe(false)
    await expect(guestRequestAllowed('https://cdn.other.example/lib.js', 'script', granted, resolve)).resolves.toBe(true)
    expect(calls).toEqual([])
  })

  it('judges the document an <object> or <embed> loads against the grant, as a frame\'s', async () => {
    const { resolve } = resolverAnswering(['93.184.216.34'])
    const granted = ['https://example.com']
    await expect(guestRequestAllowed('https://example.com/chart.svg', 'object', granted, resolve)).resolves.toBe(true)
    await expect(guestRequestAllowed('https://other.example/page', 'object', granted, resolve)).resolves.toBe(false)
    await expect(guestRequestAllowed('http://192.168.1.1/page', 'object', wildcard, resolve)).resolves.toBe(false)
  })

  it('lets a subresource through under a "*" grant without ever calling resolve', async () => {
    const { resolve, calls } = resolverAnswering(['192.168.1.1'])
    await expect(guestRequestAllowed('https://anything.example/lib.js', 'script', wildcard, resolve)).resolves.toBe(true)
    expect(calls).toEqual([])
  })

  it('allows an exact-origin match without calling resolve, even for a private/loopback origin named exactly (ADR-0039)', async () => {
    const { resolve, calls } = resolverAnswering(['10.0.0.1'])
    await expect(guestRequestAllowed('https://intranet.internal/page', 'mainFrame', exactPrivate, resolve)).resolves.toBe(true)
    expect(calls).toEqual([])
  })

  it('refuses a "*"-admitted name that resolves to a private address', async () => {
    const { resolve } = resolverAnswering(['192.168.1.1'])
    await expect(guestRequestAllowed('https://attacker.example/', 'mainFrame', wildcard, resolve)).resolves.toBe(false)
  })

  it('refuses a "*"-admitted name that resolves to a loopback address', async () => {
    const { resolve } = resolverAnswering(['127.0.0.1'])
    await expect(guestRequestAllowed('https://attacker.example/', 'mainFrame', wildcard, resolve)).resolves.toBe(false)
  })

  it('refuses a "*"-admitted name whose answer mixes a public and a private address', async () => {
    const { resolve } = resolverAnswering(['93.184.216.34', '192.168.1.1'])
    await expect(guestRequestAllowed('https://attacker.example/', 'mainFrame', wildcard, resolve)).resolves.toBe(false)
  })

  it('allows a "*"-admitted name whose every resolved address is public unicast', async () => {
    const { resolve, calls } = resolverAnswering(['93.184.216.34'])
    await expect(guestRequestAllowed('https://good.example/', 'mainFrame', wildcard, resolve)).resolves.toBe(true)
    expect(calls).toEqual(['good.example'])
  })

  it('refuses a "*"-admitted name whose resolve rejects (fail closed)', async () => {
    const resolve = vi.fn(async (): Promise<readonly string[]> => { throw new Error('resolution failed') })
    await expect(guestRequestAllowed('https://attacker.example/', 'mainFrame', wildcard, resolve)).resolves.toBe(false)
  })

  it('refuses a "*"-admitted name that resolves to no address at all', async () => {
    const { resolve } = resolverAnswering([])
    await expect(guestRequestAllowed('https://attacker.example/', 'mainFrame', wildcard, resolve)).resolves.toBe(false)
  })

  it('allows a "*"-admitted PUBLIC address literal without calling resolve (already proven public by the pure gate)', async () => {
    const { resolve, calls } = resolverAnswering(['192.168.1.1'])
    await expect(guestRequestAllowed('http://93.184.216.34/', 'mainFrame', wildcard, resolve)).resolves.toBe(true)
    expect(calls).toEqual([])
  })

  it('refuses a loopback/localhost host under "*" with no lookup at all -- the pure hostname gate stays first', async () => {
    const { resolve, calls } = resolverAnswering(['93.184.216.34'])
    await expect(guestRequestAllowed('http://127.0.0.1:8080/', 'mainFrame', wildcard, resolve)).resolves.toBe(false)
    await expect(guestRequestAllowed('http://localhost:3000/', 'mainFrame', wildcard, resolve)).resolves.toBe(false)
    expect(calls).toEqual([])
  })
})

// ADR-0047: a local pattern reaches only a listener the embedding app itself
// holds. The guard asks `listenerHeld` for the pattern's port, resolves no
// name for it, and fails closed when it is not given the question at all.
describe('guestRequestAllowed -- for a routed app', () => {
  const resolverCalls: string[] = []
  const resolve = async (host: string): Promise<readonly string[]> => { resolverCalls.push(host); return ['10.0.0.5'] }

  it('lets a document under a "*" grant load by name without resolving the name here', async () => {
    resolverCalls.length = 0
    await expect(guestRequestAllowed('https://only-the-proxy-knows.test/', 'mainFrame', ['*'], resolve, () => false, true)).resolves.toBe(true)
    expect(resolverCalls).toEqual([])
  })

  it('still refuses a loopback or private address written in the address, which needs no lookup to judge', async () => {
    await expect(guestRequestAllowed('https://10.0.0.5/', 'mainFrame', ['*'], resolve, () => false, true)).resolves.toBe(false)
    await expect(guestRequestAllowed('https://localhost/', 'mainFrame', ['*'], resolve, () => false, true)).resolves.toBe(false)
    expect(resolverCalls).toEqual([])
  })

  it('keeps every other rule: no grant refuses, and an exact grant admits only its own origin', async () => {
    await expect(guestRequestAllowed('https://example.com/', 'mainFrame', undefined, resolve, () => false, true)).resolves.toBe(false)
    await expect(guestRequestAllowed('https://other.example/', 'mainFrame', ['https://example.com'], resolve, () => false, true)).resolves.toBe(false)
  })
})

describe('guestRequestAllowed -- the local pattern', () => {
  const local = ['http://*.localhost:8123']

  function neverResolves (): { resolve: (host: string) => Promise<readonly string[]>, calls: string[] } {
    const calls: string[] = []
    return { calls, resolve: async (host) => { calls.push(host); return ['127.0.0.1'] } }
  }

  it('loads a document under the pattern while the app holds the port, resolving no name', async () => {
    const { resolve, calls } = neverResolves()
    const asked: number[] = []
    const held = (port: number): boolean => { asked.push(port); return true }
    await expect(guestRequestAllowed('http://a.localhost:8123/', 'mainFrame', local, resolve, held)).resolves.toBe(true)
    await expect(guestRequestAllowed('http://b.localhost:8123/frame', 'subFrame', local, resolve, held)).resolves.toBe(true)
    expect(asked).toEqual([8123, 8123])
    expect(calls).toEqual([])
  })

  it('refuses a document under the pattern while the app holds no listener on the port', async () => {
    const { resolve } = neverResolves()
    await expect(guestRequestAllowed('http://a.localhost:8123/', 'mainFrame', local, resolve, () => false)).resolves.toBe(false)
  })

  it('refuses it when the question is not supplied (fail closed)', async () => {
    const { resolve } = neverResolves()
    await expect(guestRequestAllowed('http://a.localhost:8123/', 'mainFrame', local, resolve)).resolves.toBe(false)
  })

  it('refuses it when the question throws', async () => {
    const { resolve } = neverResolves()
    const throwing = (): boolean => { throw new Error('broker gone') }
    await expect(guestRequestAllowed('http://a.localhost:8123/', 'mainFrame', local, resolve, throwing)).resolves.toBe(false)
  })

  it('does not ask about a listener for a document the pattern does not admit', async () => {
    const { resolve } = neverResolves()
    const held = vi.fn(() => true)
    await expect(guestRequestAllowed('http://a.localhost:8124/', 'mainFrame', local, resolve, held)).resolves.toBe(false)
    await expect(guestRequestAllowed('http://127.0.0.1:8123/', 'mainFrame', local, resolve, held)).resolves.toBe(false)
    expect(held).not.toHaveBeenCalled()
  })

  // A page can outlive its document request: a service worker answers it with no network request at all. So whatever
  // goes to such a host, not only a document, needs the app to hold the port.
  it('lets any request to a local pattern\'s host through only while the app holds the port', async () => {
    const { resolve } = neverResolves()
    for (const [url, type] of [['http://a.localhost:8123/x.js', 'script'], ['http://a.localhost:8123/api', 'xhr'], ['ws://a.localhost:8123/live', 'webSocket'], ['http://a.localhost:8123/sw.js', 'other']] as const) {
      await expect(guestRequestAllowed(url, type, local, resolve, () => false), url).resolves.toBe(false)
      await expect(guestRequestAllowed(url, type, local, resolve, () => true), url).resolves.toBe(true)
    }
  })

  it('asks about no listener for a subresource anywhere else, which is the page\'s own business', async () => {
    const { resolve } = neverResolves()
    const held = vi.fn(() => false)
    await expect(guestRequestAllowed('https://cdn.example/x.js', 'script', local, resolve, held)).resolves.toBe(true)
    await expect(guestRequestAllowed('http://a.localhost:8124/x.js', 'script', local, resolve, held)).resolves.toBe(true)
    await expect(guestRequestAllowed('http://a.localhost:8123/x.js', 'script', [...local, 'http://a.localhost:8123'], resolve, held)).resolves.toBe(true)
    expect(held).not.toHaveBeenCalled()
  })

  it('still resolves and checks a public name admitted by "*" listed beside the pattern', async () => {
    const { resolve, calls } = neverResolves()
    await expect(guestRequestAllowed('https://attacker.example/', 'mainFrame', ['*', ...local], resolve, () => true)).resolves.toBe(false)
    expect(calls).toEqual(['attacker.example'])
  })
})

// ADR-0047: a page already showing outlives the listener it was loaded from,
// and whatever binds the port next would answer it same-origin. The host
// closes such a page; this decides which pages those are.
describe('showsLocalPageOn', () => {
  const patterns = ['http://*.localhost:8123', 'http://*.gateway.localhost:8124', 'https://example.com']

  it('is true for a document under a local pattern on that port, in any frame', () => {
    expect(showsLocalPageOn(['https://example.com/', 'http://a.localhost:8123/x'], patterns, 8123)).toBe(true)
    expect(showsLocalPageOn(['http://site.gateway.localhost:8124/'], patterns, 8124)).toBe(true)
  })

  it('is true for a blob: page minted by such an origin', () => {
    expect(showsLocalPageOn(['blob:http://a.localhost:8123/123e4567-e89b-12d3-a456-426614174000'], patterns, 8123)).toBe(true)
  })

  it('is false for another port, an ordinary site, about:blank and a URL that does not parse', () => {
    expect(showsLocalPageOn(['http://a.localhost:8123/'], patterns, 8124)).toBe(false)
    expect(showsLocalPageOn(['https://example.com/', 'about:blank', 'not a url', ''], patterns, 8123)).toBe(false)
  })

  it('is false for an exact origin the manifest named, which a person granted by address', () => {
    expect(showsLocalPageOn(['http://a.localhost:8123/'], [...patterns, 'http://a.localhost:8123'], 8123)).toBe(false)
  })

  it('is false with no frames at all', () => {
    expect(showsLocalPageOn([], patterns, 8123)).toBe(false)
  })
})

// A document that commits with no request the session saw (a service worker's answer) is judged once it has.
describe('committedDocumentAllowed', () => {
  const patterns = ['https://example.com', 'http://*.localhost:8123']
  const held = (): boolean => true

  it('allows what the gate would have let load', () => {
    for (const url of ['https://example.com/page', 'http://a.localhost:8123/', 'about:blank', 'data:text/html,x']) {
      expect(committedDocumentAllowed(url, patterns, held), url).toBe(true)
    }
  })

  it('refuses a site the grant no longer covers, and a local page whose port the app no longer holds', () => {
    expect(committedDocumentAllowed('https://other.example/', patterns, held)).toBe(false)
    expect(committedDocumentAllowed('http://a.localhost:8123/', patterns, () => false)).toBe(false)
    expect(committedDocumentAllowed('https://example.com/', undefined, held)).toBe(false)
  })
})

// A name can answer with another address after its page has loaded, and the page's own requests to it are same-origin.
describe('guestRequestAllowed -- what a page shown under "*" asks its own name for', () => {
  const wildcard = ['*']
  const answering = (addresses: () => readonly string[]): ((host: string) => Promise<readonly string[]>) => async () => addresses()

  it('holds every request to that name to a public address, a socket included', async () => {
    let address = '93.184.216.34'
    const shown = new Set<string>()
    const ask = async (url: string, type: string): Promise<boolean> =>
      await guestRequestAllowed(url, type, wildcard, answering(() => [address]), () => false, false, shown)

    await expect(ask('https://page.example/', 'mainFrame')).resolves.toBe(true)
    await expect(ask('https://page.example/api', 'xhr')).resolves.toBe(true)
    address = '192.168.1.1'
    await expect(ask('https://page.example/api', 'xhr')).resolves.toBe(false)
    await expect(ask('wss://page.example/live', 'webSocket')).resolves.toBe(false)
  })

  it('judges no request to a name the page was not shown at, nor to one the manifest names exactly, nor for a routed app', async () => {
    const shown = new Set<string>()
    const private_ = answering(() => ['10.0.0.5'])
    await expect(guestRequestAllowed('https://cdn.other.example/lib.js', 'script', wildcard, private_, () => false, false, shown)).resolves.toBe(true)
    await expect(guestRequestAllowed('https://intranet.internal/', 'mainFrame', ['*', 'https://intranet.internal'], private_, () => false, false, shown)).resolves.toBe(true)
    await expect(guestRequestAllowed('https://intranet.internal/api', 'xhr', ['*', 'https://intranet.internal'], private_, () => false, false, shown)).resolves.toBe(true)
    await expect(guestRequestAllowed('https://routed.example/', 'mainFrame', wildcard, private_, () => false, true, shown)).resolves.toBe(true)
    await expect(guestRequestAllowed('https://routed.example/api', 'xhr', wildcard, private_, () => false, true, shown)).resolves.toBe(true)
  })

  it('remembers the name of a page a service worker answered, from what committed', () => {
    const shown = new Set<string>()
    expect(committedDocumentAllowed('https://cached.example/', wildcard, () => false, shown)).toBe(true)
    expect([...shown]).toEqual(['cached.example'])
  })
})
