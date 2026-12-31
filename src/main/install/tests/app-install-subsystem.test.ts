import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { net } from 'electron'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { LOCAL_MANIFEST_REFUSALS } from '../local-manifest-note.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { setOwnReadDecider } from '../../route/own-read-decision.js'
import { setOwnRequests } from '../../route/own-requests.js'
import { DEFAULT_SESSION, deciderOver } from '../../route/tests/own-read-decision.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing(); setOwnReadDecider(undefined); setOwnRequests(undefined); setProblemNoter(() => undefined) })

// The consent prompts ask through askQuestion; nothing here opens a question,
// so it is replaced outright. `session.defaultSession` is touched
// unconditionally, once broker/loader are both present, to register the
// default session's one granted-origin CSP handler -- a bare fake webRequest
// is enough, since no test here inspects what got registered.
// No site is given anything here: every question is drawn (`../../consent/tests/given-sites.test.ts` covers the ones that are not).
vi.mock('../../consent/given-sites-wiring.js', () => ({ givenSitesOf: () => ({ install: (ask: unknown) => ask, update: (ask: unknown) => ask, noteRefusals: () => {} }) }))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: vi.fn(async () => ({ response: 1, checkboxChecked: false })) }))
const fetched = vi.hoisted(() => ({ calls: [] as Array<{ url: string, headers: Record<string, string>, cache?: string | undefined }> }))
vi.mock('electron', () => ({
  net: { fetch: vi.fn(async (url: string, init?: { headers?: Record<string, string>, cache?: string }) => { fetched.calls.push({ url, headers: init?.headers ?? {}, cache: init?.cache }); return new Response('{}') }) },
  session: { defaultSession: { webRequest: { onHeadersReceived: vi.fn(), onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn() } } }
}))

const { appInstallSubsystem, fetchGrantManifest, readCapped } = await import('../app-install-subsystem.js')
const { OWN_READ_HEADER } = await import('../../../loader/fetch/content-root.js')
const { createSubsystemContext, publishBroker, publishLoader, publishScoreVerdictFor } = await import('../../registry.js')
const { stubBroker } = await import('../../../broker/transport/tests/ipc.test-helpers.js')

import type { App } from 'electron'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { Loader, LoadUpdateAvailable, PendingConsent } from '../../../loader/index.js'
import { DECLARED, VERIFIED, harness, readOf } from './first-visit.test-helpers.js'
import type { Harness } from './first-visit.test-helpers.js'

const CID = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'

const fakeApp = { getPath: () => '/nonexistent/orivon-test-profile' } as unknown as App
const fakeLoader: Loader = {
  load: async () => ({ outcome: 'rejected', reason: 'unused' }),
  installFetched: async () => { throw new Error('installFetched was not stubbed for this test') },
  reconsider: async () => { throw new Error('reconsider was not stubbed for this test') },
  discardFetched: async () => {},
  pinFor: async () => null,
  ddocFor: async () => undefined,
  applyUpdate: async () => ({ outcome: 'rejected' as const, reason: 'unused' }),
  quietOffers: async () => ({ quiet: [] }),
  keepQuiet: async () => {},
  manifestFor: async () => undefined,
  manifestAt: async () => ({ kind: 'website' as const }),
  readManifest: async () => ({ kind: 'website' as const }),
  fetchForInstall: async () => ({ ok: false as const, reason: 'unused' }),
  readDeclaration: async () => ({ kind: 'none' as const }),
  serveLive: async () => false,
  endLive: async () => {},
  rememberConsent: async () => {},
  pendingConsents: async () => []
}

describe('appInstallSubsystem', () => {
  it('throws when ctx.broker is undefined -- must be listed after brokerIpcSubsystem', () => {
    const ctx = createSubsystemContext(fakeApp)
    expect(() => appInstallSubsystem.afterReady?.(ctx)).toThrow(/ctx\.broker/)
  })

  it('throws when ctx.loader is undefined -- must be listed after loaderSubsystem', () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    expect(() => appInstallSubsystem.afterReady?.(ctx)).toThrow(/ctx\.loader/)
  })

  it('publishes an installApp function on ctx once both broker and loader are present', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishLoader(ctx, fakeLoader)

    await appInstallSubsystem.afterReady?.(ctx)

    expect(ctx.installApp).toBeTypeOf('function')
  })

  it('asks the Web3 Score of an app\'s update with the origin of the app, whose way the question then takes', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishLoader(ctx, fakeLoader)
    const asked = vi.fn(async () => ({ first: { status: 'off' as const } }))
    publishScoreVerdictFor(ctx, asked as never)
    await appInstallSubsystem.afterReady?.(ctx)

    const update = { outcome: 'update-available', canonicalOrigin: 'https://kept.eth', fromCid: CID, toCid: CID, manifest: {}, pointersVerified: true }
    // The stand-in broker answers nothing else, so the offer itself is not made.
    await ctx.appUpdates?.offered(update as unknown as LoadUpdateAvailable).catch(() => {})
    expect(asked).toHaveBeenCalledExactlyOnceWith(`cid:${CID}`, undefined, 'https://kept.eth')
  })

  it('answers a hint from a local file with a refusal while no record of local files exists, and never with an install', async () => {
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishLoader(ctx, fakeLoader)
    await appInstallSubsystem.afterReady?.(ctx)

    expect(await ctx.installApp?.('file:///home/u/notes/app.html', 'file:///home/u/notes/orivon.json')).toMatchObject({ outcome: 'rejected' })
  })

  it('notes a refused manifest of a loopback origin for orivon://report, with the origin for the log only, and still answers the refusal', async () => {
    const notes: NewProblem[] = []
    setProblemNoter((problem) => { notes.push(problem); return '0123456789abcdef' })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ctx = createSubsystemContext(fakeApp)
    publishBroker(ctx, stubBroker([]) as unknown as Broker)
    publishLoader(ctx, fakeLoader)
    await appInstallSubsystem.afterReady?.(ctx)
    vi.mocked(net.fetch).mockResolvedValueOnce(new Response('', { status: 404 }))

    const answer = await ctx.installApp?.('http://127.0.0.1:5173', 'http://127.0.0.1:5173/.well-known/orivon.json')

    expect(answer).toMatchObject({ outcome: 'rejected', kind: 'http-status' })
    expect(notes).toEqual([{ area: 'app-install', summary: LOCAL_MANIFEST_REFUSALS['http-status'], code: 'local-manifest:http-status', detail: 'http://127.0.0.1:5173 manifest fetch returned HTTP 404' }])
  })

  describe('the apps that were allowed and whose pin never landed', () => {
    const pending: PendingConsent = { read: readOf(VERIFIED) as PendingConsent['read'], declaration: DECLARED.declaration }
    let log: MockInstance<typeof console.log>
    let error: MockInstance<typeof console.error>
    beforeEach(() => { log = vi.spyOn(console, 'log').mockImplementation(() => {}); error = vi.spyOn(console, 'error').mockImplementation(() => {}) })
    afterEach(() => { log.mockRestore(); error.mockRestore() })

    async function started (options: Parameters<typeof harness>[0] = {}): Promise<{ h: Harness, ctx: ReturnType<typeof createSubsystemContext> }> {
      const h = harness(options)
      const ctx = createSubsystemContext(fakeApp)
      publishBroker(ctx, h.broker as unknown as Broker)
      publishLoader(ctx, h.loader as Loader)
      await appInstallSubsystem.afterReady?.(ctx)
      return { h, ctx }
    }

    it('are served again in the start\'s tail and not before the window: afterReady reads and serves nothing, afterWindow does', async () => {
      const { h, ctx } = await started({ pending: [pending] })
      expect(h.loader.pendingConsents).not.toHaveBeenCalled()
      expect(h.loader.serveLive).not.toHaveBeenCalled()
      await appInstallSubsystem.afterWindow?.(ctx)
      expect(h.loader.serveLive).toHaveBeenCalledTimes(1)
      expect(h.broker.app.isRegisteredSync(VERIFIED)).toBe(true)
      expect(log).toHaveBeenCalledWith(expect.stringMatching(/^\[app-install\] 1 allowed apps resumed in \d+ ms$/))
    })

    it('say nothing when there were none', async () => {
      const { h, ctx } = await started()
      await appInstallSubsystem.afterWindow?.(ctx)
      expect(h.loader.pendingConsents).toHaveBeenCalledTimes(1)
      expect(log).not.toHaveBeenCalled()
    })

    it('that cannot be listed end the tail\'s step quietly: the failure is logged and nothing throws', async () => {
      const { h, ctx } = await started()
      vi.mocked(h.loader.pendingConsents).mockRejectedValueOnce(new Error('unreadable'))
      await expect(appInstallSubsystem.afterWindow?.(ctx)).resolves.toBeUndefined()
      expect(error).toHaveBeenCalledWith(expect.stringContaining('could not be served again'), expect.any(Error))
    })
  })

  it('is not marked critical -- an unwired install path must never take the real browser down', () => {
    expect(appInstallSubsystem.critical).not.toBe(true)
  })
})

// fetchGrantManifest never reads a loopback server's whole response body to
// a string before grantWithoutInstall's own MAX_MANIFEST_BYTES check runs --
// readCapped enforces that, exercised here directly against a real streamed
// Response rather than through the whole subsystem.
describe('readCapped', () => {
  function streamed (chunks: readonly string[]): Response {
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start (controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
        controller.close()
      }
    })
    return new Response(stream)
  }

  it('reads the whole body when it fits under the cap', async () => {
    expect(await readCapped(streamed(['hello', ' ', 'world']), 1024)).toBe('hello world')
  })

  it('stops reading, never decoding more than a few bytes past the cap, for a body far larger than it', async () => {
    const bigChunk = 'x'.repeat(1_000_000)
    const response = streamed([bigChunk, bigChunk, bigChunk]) // 3 MB total
    const text = await readCapped(response, 10)
    // Stops the first time the running total crosses the cap -- one 1 MB
    // chunk here, not all 3 MB, and never the unbounded body a hostile
    // server could keep streaming forever.
    expect(text.length).toBe(1_000_000)
    expect(text.length).toBeLessThan(3_000_000)
  })

  it('cancels the stream rather than draining it once the cap is crossed', async () => {
    let cancelled = false
    const encoder = new TextEncoder()
    const stream = new ReadableStream<Uint8Array>({
      start (controller) {
        controller.enqueue(encoder.encode('x'.repeat(100)))
        controller.enqueue(encoder.encode('y'.repeat(100)))
      },
      cancel () { cancelled = true }
    })
    await readCapped(new Response(stream), 10)
    expect(cancelled).toBe(true)
  })
})

describe('fetchGrantManifest', () => {
  it('marks a read of a host the verifier serves and a front decided as the shell\'s own, so the handler of an app at that name is never asked for it', async () => {
    fetched.calls.length = 0
    NAME_ROUTER.record('kept.eth', 'content', undefined)
    await fetchGrantManifest('https://kept.eth/orivon.json')
    expect(fetched.calls).toHaveLength(1)
    expect(Object.keys(fetched.calls[0]?.headers ?? {})).toContain(OWN_READ_HEADER)
  })

  it('sends no mark to a host nobody has decided yet: a third party may still answer it', async () => {
    fetched.calls.length = 0
    await fetchGrantManifest('https://fresh.eth/orivon.json')
    expect(fetched.calls).toHaveLength(1)
    expect(Object.keys(fetched.calls[0]?.headers ?? {})).not.toContain(OWN_READ_HEADER)
  })

  it('never answers from the HTTP cache: a manifest edited since the last load is the one that is read', async () => {
    fetched.calls.length = 0
    await fetchGrantManifest('http://127.0.0.1:4780/.well-known/orivon.json')
    expect(fetched.calls.map((call) => call.cache)).toEqual(['no-store'])
  })

  it('sends the mark to no other host: the secret reaches only the verifier', async () => {
    fetched.calls.length = 0
    await fetchGrantManifest('https://example.com/orivon.json')
    expect(fetched.calls).toHaveLength(1)
    expect(Object.keys(fetched.calls[0]?.headers ?? {})).not.toContain(OWN_READ_HEADER)
  })
})

describe('fetchGrantManifest, for a name of the verifier that no front has decided yet', () => {
  const markedCalls = (): boolean[] => fetched.calls.map((call) => Object.keys(call.headers).includes(OWN_READ_HEADER))

  it('waits for the front of the session the read leaves in to decide the name, and then carries the secret, so the verifier does not answer with the copy the shell keeps', async () => {
    fetched.calls.length = 0
    const fronted = vi.fn(() => true)
    const { decider, asked } = deciderOver('content', fronted)
    setOwnReadDecider(decider)
    await fetchGrantManifest('https://relaunched.eth/orivon.json')
    expect(fronted).toHaveBeenCalledWith(DEFAULT_SESSION)
    expect(asked).toEqual(['relaunched.eth'])
    expect(markedCalls()).toEqual([true])
  })

  it('waits in the website\'s own tunnel profile when it has one, where the read leaves', async () => {
    const profile = { name: 'tunnel profile' }
    const routed: Array<Record<string, string>> = []
    setOwnRequests({
      everywhere: () => false,
      isRouted: () => true,
      tunnel: async () => new Response('{}'),
      direct: async () => new Response('{}'),
      directSession: () => ({}),
      siteSession: async () => profile,
      through: async () => async (_url, init) => { routed.push((init?.headers ?? {}) as Record<string, string>); return new Response('{}') }
    })
    const fronted = vi.fn(() => true)
    const { decider } = deciderOver('content', fronted)
    setOwnReadDecider(decider)
    await fetchGrantManifest('https://tunnelled.eth/orivon.json')
    expect(fronted).toHaveBeenCalledWith(profile)
    expect(Object.keys(routed[0] ?? {})).toContain(OWN_READ_HEADER)
  })

  it.each([['address', 'sold.eth'], ['engine', 'sold-to-engine.eth']] as const)('carries no secret when a front decided it %s, and a second read does not wait again', async (decision, host) => {
    fetched.calls.length = 0
    const { decider, asked } = deciderOver(decision)
    setOwnReadDecider(decider)
    await fetchGrantManifest(`https://${host}/orivon.json`)
    await fetchGrantManifest(`https://${host}/orivon.json`)
    expect(asked).toEqual([host])
    expect(markedCalls()).toEqual([false, false])
  })

  it('is not waited for when the host is no name of the verifier', async () => {
    fetched.calls.length = 0
    const { decider, asked } = deciderOver('content')
    setOwnReadDecider(decider)
    await fetchGrantManifest('https://example.com/orivon.json')
    expect(asked).toEqual([])
  })
})
