import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import type { Session } from 'electron'
import type { ShellServes } from '../../../protocols/verifier-host/protocol.js'
import { registerAppOrigin, retireAppOrigin } from '../../../loader/electron/app-partitions.js'
import { OWN_READ_HEADER } from '../../../loader/fetch/content-root.js'
import { ownReadToken } from '../../../loader/fetch/own-read.js'
import { announceServed, hostShell, isHandedToShell, isRelayable, noteServesApplied, relayHandlerFor, relayableOrigins, serveShell, servedKnownToHost } from '../shell-serves.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

// Which of the origins the shell serves the verifier's server may hand over: the hosts it answers, on its one port.

function fakeSession (): Session {
  const handled = new Set<string>()
  return { protocol: { isProtocolHandled: (scheme: string) => handled.has(scheme), unhandle: (scheme: string) => { handled.delete(scheme) }, handle: (scheme: string) => { handled.add(scheme) } } } as unknown as Session
}

describe('isRelayable', () => {
  it.each([
    'https://kept.eth',
    'https://sub.kept.eth',
    'https://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi.ipfs.orivon'
  ])('accepts %s', (origin) => {
    expect(isRelayable(origin)).toBe(true)
  })

  it.each([
    ['an ordinary website', 'https://example.com'],
    ['a plain http name', 'http://kept.eth'],
    ['a name on another port, which is another origin the server does not answer', 'https://kept.eth:8443'],
    ['something that is not an origin', 'kept.eth']
  ])('refuses %s', (_what, origin) => {
    expect(isRelayable(origin)).toBe(false)
  })
})

describe('isRelayable while a resolver is above the engine for an ordinary domain', () => {
  afterEach(() => { NAME_ROUTER.setGroups([]) })

  it('stays the launch\'s: a site on `.com` or under `*` is no origin the shell hands the server, however the table moves or a front decides', () => {
    NAME_ROUTER.setGroups([{ key: '*', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }, { key: '.com', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
    NAME_ROUTER.record('app.example.com', 'content', undefined)
    NAME_ROUTER.record('app.example.org', 'content', undefined)
    expect(isRelayable('https://app.example.com')).toBe(false)
    expect(isRelayable('https://app.example.org')).toBe(false)
    expect(isRelayable('https://kept.eth')).toBe(true)
    NAME_ROUTER.record('kept.eth', 'address', undefined)
    expect(isRelayable('https://kept.eth')).toBe(true)
  })
})

describe('what the host is told and asked for', () => {
  it('is the origins the shell serves that the server answers, and the handler of each', async () => {
    const session = fakeSession()
    const handler = async (): Promise<Response> => new Response('kept')
    registerAppOrigin(session, 'https://relayed.eth', handler)
    registerAppOrigin(session, 'https://ordinary.example', async () => new Response('other'))
    expect(relayableOrigins()).toContain('https://relayed.eth')
    expect(relayableOrigins()).not.toContain('https://ordinary.example')
    expect(await (await relayHandlerFor('https://relayed.eth')!(new Request('https://relayed.eth/'))).text()).toBe('kept')
    expect(relayHandlerFor('https://ordinary.example')).toBeUndefined()
    retireAppOrigin(session, 'https://relayed.eth')
    retireAppOrigin(session, 'https://ordinary.example')
    expect(relayableOrigins()).not.toContain('https://relayed.eth')
    expect(relayHandlerFor('https://relayed.eth')).toBeUndefined()
  })

  it('keeps a request out of the HTTP cache only when the host hands it to the shell, as the host decides it', () => {
    const session = fakeSession()
    const own = { 'Sec-Fetch-Site': 'same-origin' }
    expect(isHandedToShell('https://handed.eth', own)).toBe(false)
    registerAppOrigin(session, 'https://handed.eth', async () => new Response('kept'), 'verifier')
    registerAppOrigin(session, 'https://elsewhere.example', async () => new Response('other'))
    expect(isHandedToShell('https://handed.eth', own)).toBe(true)
    expect(isHandedToShell('https://handed.eth', { 'Sec-Fetch-Site': 'none' })).toBe(true)
    expect(isHandedToShell('https://handed.eth', { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Dest': 'document' })).toBe(true)
    expect(isHandedToShell('https://handed.eth', { 'Sec-Fetch-Site': 'cross-site', 'Sec-Fetch-Mode': 'no-cors', 'Sec-Fetch-Dest': 'image' })).toBe(false)
    expect(isHandedToShell('https://elsewhere.example', own)).toBe(false)
    // The page that started the request decides when the shell stamped one, as the host reads it.
    expect(isHandedToShell('https://handed.eth', { 'Sec-Fetch-Site': 'cross-site', 'X-Orivon-Partition': 'https://handed.eth' })).toBe(true)
    expect(isHandedToShell('https://handed.eth', { 'Sec-Fetch-Site': 'same-origin', 'X-Orivon-Partition': 'https://evil.example' })).toBe(false)
    // The shell's own reads are not handed back to it, so they keep the cache.
    expect(isHandedToShell('https://handed.eth', { 'Sec-Fetch-Site': 'none', [OWN_READ_HEADER]: ownReadToken() })).toBe(false)
    retireAppOrigin(session, 'https://handed.eth')
    retireAppOrigin(session, 'https://elsewhere.example')
    expect(isHandedToShell('https://handed.eth', own)).toBe(false)
  })
})

describe('what the host is started and kept informed with', () => {
  it('starts it with the secret mark and the set served now', () => {
    const session = fakeSession()
    registerAppOrigin(session, 'https://started.eth', async () => new Response('kept'))
    registerAppOrigin(session, 'https://live.eth', async () => new Response('live'), 'verifier')
    expect(hostShell()).toEqual({ ownReadToken: ownReadToken(), origins: expect.arrayContaining(['https://started.eth', 'https://live.eth']) })
    retireAppOrigin(session, 'https://started.eth')
    retireAppOrigin(session, 'https://live.eth')
  })

  it('sends it the whole set, and again on every change, to the end of the run', () => {
    const session = fakeSession()
    const sent: unknown[] = []
    const host = { send: vi.fn((message: unknown) => { sent.push(message); return true }) }
    serveShell(host)
    registerAppOrigin(session, 'https://changing.eth', async () => new Response('kept'))
    expect(sent.at(-1)).toEqual({ type: 'shell-serves', origins: expect.arrayContaining(['https://changing.eth']), seq: expect.any(Number) })
    retireAppOrigin(session, 'https://changing.eth')
    expect(sent.at(-1)).toEqual({ type: 'shell-serves', origins: expect.not.arrayContaining(['https://changing.eth']), seq: expect.any(Number) })
    announceServed(host)
    expect(sent.at(-1)).toEqual({ type: 'shell-serves', origins: relayableOrigins(), seq: expect.any(Number) })
  })
})

describe('a move of the name table', () => {
  it('tells the host the set again when it changes what is in it, and only then', () => {
    routeNothing()
    registerAppOrigin(fakeSession(), 'https://moved.eth', async () => new Response('kept'))
    const { sent, host } = fakeHost()
    serveShell(host as unknown as Parameters<typeof serveShell>[0])
    announceServed(host)
    expect(sent.at(-1)?.origins).not.toContain('https://moved.eth')
    routeDomains('eth')
    expect(sent.at(-1)?.origins).toContain('https://moved.eth')
    const told = sent.length
    routeDomains('eth', 'sol')
    expect(sent.length).toBe(told)
    retireAppOrigin(fakeSession(), 'https://moved.eth')
  })
})

function fakeHost (): { sent: ShellServes[], host: { send: (message: ShellServes) => boolean } } {
  const sent: ShellServes[] = []
  return { sent, host: { send: (message) => { sent.push(message); return true } } }
}

describe('the host saying it was told what the shell serves', () => {
  const settled = async (promise: Promise<void>): Promise<boolean> => await Promise.race([promise.then(() => true), new Promise<boolean>((resolve) => setTimeout(() => { resolve(false) }, 20))])

  it('is waited for: nothing resolves until the host names the announcement it applied, or a later one', async () => {
    const { sent, host } = fakeHost()
    announceServed(host)
    const waiting = servedKnownToHost()
    expect(await settled(waiting)).toBe(false)
    noteServesApplied(sent.at(-1)?.seq ?? 0)
    expect(await settled(waiting)).toBe(true)
    expect(await settled(servedKnownToHost())).toBe(true)
  })

  it('is not waited for when no host runs to be told: it takes the set from its configuration when it starts', async () => {
    announceServed({ send: () => false })
    expect(await settled(servedKnownToHost())).toBe(true)
  })

  it('is answered by a later announcement for an earlier one the host never applied', async () => {
    const { sent, host } = fakeHost()
    announceServed(host)
    const waiting = servedKnownToHost()
    announceServed(host)
    noteServesApplied(sent.at(-1)?.seq ?? 0)
    expect(await settled(waiting)).toBe(true)
  })
})
