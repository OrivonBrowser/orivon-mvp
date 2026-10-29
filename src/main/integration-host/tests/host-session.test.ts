import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { webRequestOwnerFor } from '../../sessions/web-request-owner.js'
import { hasOwnProxy } from '../../route/own-proxy.js'
import { UNREACHABLE_PROXY } from '../../route/route-controller.js'
import { clearHostPartition, clearHostStorage, confineHostSession, openHostSession, SEAL_ORDER } from '../host-session.js'
import { hostPartition } from '../host-partition.js'
import { INDEX, pinInto, pinned } from './pinned-bundle.js'

const electron = vi.hoisted(() => ({ fromPartition: vi.fn() }))
vi.mock('electron', () => ({ session: { fromPartition: electron.fromPartition } }))

const ORIGIN = 'https://offer.example'
const DISCARD = 'PROXY 127.0.0.1:9'
type Verdict = { cancel?: boolean }
type BeforeRequest = (details: { url: string, resourceType?: string }, callback: (verdict: Verdict) => void) => void

interface Fake {
  readonly session: Session
  readonly calls: string[]
  readonly handled: Map<string, (request: Request) => Promise<Response>>
  readonly proxies: Array<{ proxyRules?: string, proxyBypassRules?: string }>
  listener: () => BeforeRequest
  /** What the next `resolveProxy` answers, in turn; the last answer repeats. */
  answers: string[]
  ownAtFirstProxy: () => boolean | undefined
}

function fakeSession (): Fake {
  const calls: string[] = []
  const handled = new Map<string, (request: Request) => Promise<Response>>()
  const proxies: Fake['proxies'] = []
  let before: BeforeRequest | undefined
  let ownAtFirstProxy: boolean | undefined
  const fake: Fake = {
    calls,
    handled,
    proxies,
    answers: [DISCARD],
    listener: () => before!,
    ownAtFirstProxy: () => ownAtFirstProxy,
    session: undefined as unknown as Session
  }
  const target = {
    setDevicePermissionHandler: vi.fn((handler: () => boolean) => { calls.push(`device:${String(handler())}`) }),
    setPermissionCheckHandler: vi.fn((handler: () => boolean) => { calls.push(`check:${String(handler())}`) }),
    setPermissionRequestHandler: vi.fn((handler: (a: unknown, b: unknown, callback: (allowed: boolean) => void) => void) => { handler(undefined, 'media', (allowed) => { calls.push(`request:${String(allowed)}`) }) }),
    removeAllListeners: vi.fn((event: string) => { calls.push(`removeAll:${event}`) }),
    on: vi.fn((event: string, listener: (event: { preventDefault: () => void }) => void) => { listener({ preventDefault: () => { calls.push(`${event}:prevented`) } }) }),
    setSpellCheckerDictionaryDownloadURL: vi.fn((url: string) => { calls.push(`dictionary:${url}`) }),
    setSpellCheckerLanguages: vi.fn((languages: string[]) => { calls.push(`languages:${languages.join(',')}`) }),
    setSpellCheckerEnabled: vi.fn((enabled: boolean) => { calls.push(`spellcheck:${String(enabled)}`) }),
    webRequest: {
      onBeforeRequest: vi.fn((...args: unknown[]) => { before = args.length === 2 ? args[1] as BeforeRequest : undefined })
    },
    setProxy: vi.fn(async (config: Fake['proxies'][number]) => {
      ownAtFirstProxy ??= hasOwnProxy(target)
      proxies.push(config)
    }),
    resolveProxy: vi.fn(async () => (fake.answers.length > 1 ? fake.answers.shift() : fake.answers[0]) ?? 'DIRECT'),
    closeAllConnections: vi.fn(async () => { calls.push('closeAllConnections') }),
    clearStorageData: vi.fn(async () => { calls.push('clearStorageData') }),
    clearData: vi.fn(async () => { calls.push('clearData') }),
    protocol: {
      isProtocolHandled: (scheme: string) => handled.has(scheme),
      unhandle: (scheme: string) => { calls.push(`unhandle:${scheme}`); handled.delete(scheme) },
      handle: (scheme: string, handler: (request: Request) => Promise<Response>) => { calls.push(`handle:${scheme}`); handled.set(scheme, handler) }
    }
  }
  ;(fake as { session: Session }).session = target as unknown as Session
  return fake
}

/** What the composed listener answers for one request. */
async function verdictOf (fake: Fake, url: string, resourceType = 'xhr'): Promise<Verdict> {
  return await new Promise((resolve) => { fake.listener()({ url, resourceType }, resolve) })
}

const held = (): 'held' => 'held'

beforeEach(() => { electron.fromPartition.mockReset() })

describe('openHostSession', () => {
  async function open (fake: Fake, tunnelOf: (session: Session) => string | undefined = held): Promise<Session> {
    electron.fromPartition.mockReturnValue(fake.session)
    const { storage, bundleHash } = await pinned(ORIGIN)
    return await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf })
  }

  it('makes the session of the declaration, in a partition named by the declaration alone', async () => {
    const fake = fakeSession()
    await open(fake)
    expect(electron.fromPartition).toHaveBeenCalledWith(hostPartition(ORIGIN, 'node'), { cache: false })
  })

  it('makes no session for a declaration that is not valid', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    await expect(openHostSession({ origin: ORIGIN, declarationId: 'Not Valid', source: { storage, bundleHash }, tunnelOf: held })).rejects.toThrow()
    expect(electron.fromPartition).not.toHaveBeenCalled()
  })

  it('points the session at the discard port with the loopback bypass taken away, having marked it as one that sets its own proxy first', async () => {
    const fake = fakeSession()
    await open(fake)
    expect(fake.proxies[0]).toEqual({ mode: 'fixed_servers', proxyRules: UNREACHABLE_PROXY, proxyBypassRules: '<-loopback>' })
    expect(fake.ownAtFirstProxy()).toBe(true)
  })

  it('denies every permission and device, cancels downloads, and turns the spellchecker off with its dictionary address on the discard port', async () => {
    const fake = fakeSession()
    await open(fake)
    for (const call of ['device:false', 'check:false', 'request:false', 'will-download:prevented', 'languages:', 'spellcheck:false', `dictionary:${UNREACHABLE_PROXY}/dictionaries/`]) expect(fake.calls, call).toContain(call)
    expect(fake.calls.indexOf(`dictionary:${UNREACHABLE_PROXY}/dictionaries/`), 'the address is set before the languages').toBeLessThan(fake.calls.indexOf('languages:'))
  })

  it('answers https and http with the integration\'s own files, and refuses what is not its own', async () => {
    const fake = fakeSession()
    await open(fake)
    for (const scheme of ['https', 'http']) expect(fake.handled.has(scheme)).toBe(true)
    expect(await (await fake.handled.get('https')!(new Request(`${ORIGIN}/`))).text()).toBe(INDEX)
    expect((await fake.handled.get('https')!(new Request('https://granted.example/'))).status).toBe(404)
    expect((await fake.handled.get('http')!(new Request('http://granted.example/'))).status).toBe(404)
  })

  it('builds its handler again at every start, so a session that outlived an uninstall serves the new bundle', async () => {
    const fake = fakeSession()
    electron.fromPartition.mockReturnValue(fake.session)
    const { storage, bundleHash } = await pinned(ORIGIN)
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })
    const first = fake.handled.get('https')!
    const changed = await pinInto(storage, ORIGIN, { '/page.js': 'window.integration = 2' })
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash: changed }, tunnelOf: held })
    expect(fake.calls.filter((call) => call === 'unhandle:https')).toHaveLength(1)
    expect(fake.handled.get('https')).not.toBe(first)
    expect(await (await fake.handled.get('https')!(new Request(`${ORIGIN}/page.js`))).text()).toBe('window.integration = 2')
    expect((await first(new Request(`${ORIGIN}/page.js`))).status, 'the first handler still serves its own pin').toBe(200)
  })

  it('serves nothing when the session cannot be confined, and when it is not held', async () => {
    const wrong = fakeSession()
    wrong.answers = ['PROXY 127.0.0.1:5555']
    await expect(open(wrong)).rejects.toThrow('confined')
    expect(wrong.handled.size).toBe(0)
    const open2 = fakeSession()
    await expect(open(open2, () => undefined)).rejects.toThrow('confined')
    expect(open2.handled.size).toBe(0)
  }, 10_000)

  it('sets the proxy again when a stop by the route controller lands after it', async () => {
    const fake = fakeSession()
    // The dead end the controller points a new session at while the whole browser is on a tunnel, then the discard port.
    fake.answers = ['PROXY 127.0.0.1:5555', DISCARD]
    await open(fake)
    expect(fake.proxies).toHaveLength(2)
  })

  it('treats a loopback address answered as direct as not confined: the implicit bypass must be gone', async () => {
    const fake = fakeSession()
    fake.session.resolveProxy = vi.fn(async (url: string) => url.includes('127.0.0.1') ? 'DIRECT' : DISCARD)
    await expect(confineHostSession(fake.session, held)).rejects.toThrow('confined')
  }, 10_000)
})

describe('the seal, registered through the web-request owner', () => {
  async function opened (): Promise<Fake> {
    const fake = fakeSession()
    // The route guard and the local-node port gate are already on the session when the host is made.
    const owner = webRequestOwnerFor(fake.session)
    owner.onBeforeRequest(-2, { urls: ['http://*/*', 'https://*/*'] }, () => true, (details, current) => { fake.calls.push(`guard:${details.url}`); return current })
    owner.onBeforeRequest(0, { urls: ['<all_urls>'] }, () => true, (details, current) => { fake.calls.push(`gate:${details.url}`); return current })
    electron.fromPartition.mockReturnValue(fake.session)
    const { storage, bundleHash } = await pinned(ORIGIN)
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })
    return fake
  }

  it('runs before the route guard, and cancels a WebSocket, another origin and plain http', async () => {
    expect(SEAL_ORDER).toBeLessThan(-2)
    const fake = await opened()
    for (const url of ['wss://offer.example/socket', 'ws://offer.example/socket', 'https://granted.example/', 'http://offer.example/', 'https://offer.example:8443/']) {
      expect(await verdictOf(fake, url), url).toEqual({ cancel: true })
    }
    expect(fake.calls.filter((call) => call.startsWith('guard:') || call.startsWith('gate:')), 'a cancel ends the chain').toEqual([])
  })

  it('lets the integration\'s own origin and data and blob addresses on to the guard and the gate', async () => {
    const fake = await opened()
    for (const url of [`${ORIGIN}/page.js`, 'data:text/plain,x', `blob:${ORIGIN}/6f1c`]) expect(await verdictOf(fake, url), url).toEqual({})
    expect(fake.calls).toContain(`guard:${ORIGIN}/page.js`)
    expect(fake.calls).toContain(`gate:${ORIGIN}/page.js`)
  })

  it('stays registered, with the guard and the gate, after a later registration on the same session', async () => {
    const fake = await opened()
    webRequestOwnerFor(fake.session).onBeforeRequest(5, { urls: ['<all_urls>'] }, () => true, (details, current) => { fake.calls.push(`later:${details.url}`); return current })
    expect(await verdictOf(fake, 'https://granted.example/')).toEqual({ cancel: true })
    expect(await verdictOf(fake, `${ORIGIN}/page.js`)).toEqual({})
    for (const prefix of ['guard', 'gate', 'later']) expect(fake.calls, prefix).toContain(`${prefix}:${ORIGIN}/page.js`)
  })

  it('is registered once for a session started twice', async () => {
    const fake = await opened()
    const { storage, bundleHash } = await pinned(ORIGIN)
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })
    expect(await verdictOf(fake, `${ORIGIN}/page.js`)).toEqual({})
    expect(fake.calls.filter((call) => call === `guard:${ORIGIN}/page.js`)).toHaveLength(1)
  })

  it('refuses to be moved to another origin', async () => {
    await opened()
    const { storage, bundleHash } = await pinned('https://other.example')
    await expect(openHostSession({ origin: 'https://other.example', declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })).rejects.toThrow('one origin')
  })
})

describe('clearHostStorage', () => {
  it('closes the connections and clears every kind of storage and data', async () => {
    const fake = fakeSession()
    await clearHostStorage(fake.session)
    expect(fake.calls).toEqual(['closeAllConnections', 'clearStorageData', 'clearData'])
    expect(fake.session.clearStorageData).toHaveBeenCalledWith()
    expect(fake.session.clearData).toHaveBeenCalledWith()
  })
})

describe('clearHostPartition', () => {
  let userData = ''
  beforeEach(() => { userData = mkdtempSync(join(tmpdir(), 'orivon-test-host-partition-')) })
  afterEach(() => { rmSync(userData, { recursive: true, force: true }) })

  it('clears a persistent partition the profile holds, having marked it as one that sets its own proxy', async () => {
    mkdirSync(join(userData, 'Partitions', 'integration-abc'), { recursive: true })
    const fake = fakeSession()
    electron.fromPartition.mockReturnValue(fake.session)
    await clearHostPartition('persist:integration-abc', userData)
    expect(electron.fromPartition).toHaveBeenCalledWith('persist:integration-abc', { cache: false })
    expect(fake.calls).toEqual(['closeAllConnections', 'clearStorageData', 'clearData'])
    expect(hasOwnProxy(fake.session)).toBe(true)
  })

  it('makes no session for a persistent partition no host ever made', async () => {
    await clearHostPartition('persist:integration-abc', userData)
    expect(electron.fromPartition).not.toHaveBeenCalled()
  })

  it('clears an in-memory partition whether or not this run made it', async () => {
    const fake = fakeSession()
    electron.fromPartition.mockReturnValue(fake.session)
    await clearHostPartition('integration-abc', userData)
    expect(electron.fromPartition).toHaveBeenCalledWith('integration-abc', { cache: false })
    expect(fake.calls).toEqual(['closeAllConnections', 'clearStorageData', 'clearData'])
  })
})
