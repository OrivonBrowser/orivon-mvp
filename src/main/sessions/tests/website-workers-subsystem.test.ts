import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'

// The preparer that runs before an app is served: it arms the guard on the origin's worker scripts, removes the workers (and Cache
// Storage) of what was served there before, and begins the origin's settling. Once the origin is served, the settling runs: the host is
// told, the pages that show an earlier version or a website's document load again, and what they could have written goes, before a
// worker's answer counts. The loader restores pinned apps at start-up through the same preparer, so it must be registered before that
// (`src/main/tests/subsystem-order.test.ts`).

interface FakePage { url: string, ownDocument: boolean, committedAt: number | undefined, session: unknown, destroyed: boolean, isDestroyed: () => boolean, getURL: () => string, close: () => void, on: (event: string, listener: () => void) => void, removeListener: (event: string, listener: () => void) => void, emit: (event: string) => void }

const seen = vi.hoisted(() => ({
  preparer: undefined as undefined | ((appSession: unknown, origin: string, from: 'pin' | 'verifier', build?: string) => Promise<void>),
  afterServes: undefined as undefined | ((origin: string, from: 'pin' | 'verifier') => void),
  retired: undefined as undefined | ((origin: string) => void),
  events: [] as string[],
  settle: undefined as undefined | ((origin: string) => void),
  capable: true,
  failClear: false,
  pages: [] as unknown[],
  tabs: [] as unknown[],
  carry: new Set<string>(),
  entering: new Set<object>(),
  reloads: [] as string[],
  stuck: new Set<object>(),
  tick: (): number => 0,
  /** What a page's load does to it before its new document commits: a page that turns to another address while it loads. */
  onReload: undefined as undefined | ((page: FakePage) => void),
  problems: [] as Array<{ area: string, code?: string, summary: string }>,
  onClear: undefined as undefined | ((origin: string) => void)
}))

vi.mock('electron', () => ({
  session: {
    defaultSession: { id: 'default', clearStorageData: async (options: { origin: string }) => { seen.onClear?.(options.origin); seen.events.push(`forget:${options.origin}:default`); if (seen.failClear) throw new Error('storage busy') } },
    fromPartition: (name: string) => ({ id: name })
  }
}))
vi.mock('../../../loader/electron/serve.js', () => ({
  beforeAppSessionServes: (preparer: typeof seen.preparer) => { seen.preparer = preparer },
  afterAppSessionServes: (listener: typeof seen.afterServes) => { seen.afterServes = listener },
  onAppOriginRetired: (listener: (origin: string) => void) => { seen.retired = listener }
}))
vi.mock('../../../loader/electron/carry-page.js', () => ({ isCarryPageUrl: (url: string) => seen.carry.has(url) }))
vi.mock('../../../loader/electron/app-partitions.js', () => ({
  servedOrigins: () => ['https://kept.eth'],
  onServingChange: () => {},
  AppNotReady: class AppNotReady extends Error {
    constructor (message: string, readonly advice: string, options?: { cause?: unknown }) { super(message, options) }
  }
}))
vi.mock('../../shell/app-session.js', () => ({ couldRunAsWebsite: () => seen.capable, runsAsWebsite: () => seen.capable, hasOwnPartition: () => !seen.capable }))
vi.mock('../../app-setup/pages-of-origin.js', () => ({ pagesOfOrigin: () => seen.pages }))
vi.mock('../../verifier/shell-serves.js', () => ({ servedKnownToHost: async () => { seen.events.push('host-knows') } }))
vi.mock('../session-attribution.js', () => ({
  documentAnsweredByShell: (page: { ownDocument?: boolean }) => page.ownDocument === true,
  documentCommittedAt: (page: { committedAt?: number }) => page.committedAt
}))
vi.mock('../stale-pages.js', () => ({
  forNewlyServed: (_deps: unknown, run: (origin: string) => void) => { seen.settle = run },
  isEnteringPage: (page: object) => seen.entering.has(page),
  reloadStalePage: (page: FakePage) => {
    seen.reloads.push(page.url)
    seen.events.push(`reload:${page.url}`)
    // A page in `stuck` never shows a new document, as one that stays on a dialog or hangs does.
    if (seen.stuck.has(page)) return
    page.committedAt = seen.tick()
    seen.onReload?.(page)
    page.emit('did-navigate')
  }
}))
vi.mock('../../route/site-routes.js', () => ({ sitePartitionForOrigin: () => undefined }))
vi.mock('../../route/site-partition.js', () => ({ profilePartitionsHolding: () => [] }))
vi.mock('../../diagnostics/problem-hook.js', () => ({ noteProblem: (problem: { area: string, code?: string, summary: string }) => { seen.problems.push(problem); return undefined } }))

const { websiteWorkersSubsystem } = await import('../website-workers-subsystem.js')
const { refusesWorkerScript, releaseWorkerScripts } = await import('../app-workers.js')
const { isUnsettled, nextTick, resetSettlingForTests, workerAnswersTrusted } = await import('../worker-settle.js')
const { CLEARED_MARKS_DIRECTORY } = await import('../website-workers.js')
const { createSubsystemContext, publishOpenTabs } = await import('../../registry.js')
seen.tick = nextTick

const APP = 'https://kept.eth'
const script = (origin: string): Parameters<typeof refusesWorkerScript>[0] => ({ url: `${origin}/sw.js`, resourceType: 'script', hasPage: false, answeredByShell: false })
const ctx = (privateSession = false, userData = '/nonexistent/orivon-test-profile'): ReturnType<typeof createSubsystemContext> => {
  const made = createSubsystemContext({ getPath: () => userData } as unknown as App, privateSession)
  publishOpenTabs(made, { on: () => seen.tabs as never[], origins: () => [], open: () => undefined })
  return made
}

/** A page showing `url`; `session` is the session it runs in, which a partition's own pages share with the one its preparer was given. */
function pageAt (url: string, ownDocument = false, committedAt: number | undefined = undefined, session: unknown = undefined): FakePage {
  const listeners = new Map<string, Set<() => void>>()
  const page: FakePage = {
    url,
    ownDocument,
    committedAt,
    session,
    destroyed: false,
    isDestroyed: () => page.destroyed,
    getURL: () => page.url,
    close: () => { seen.events.push(`close:${page.url}`); page.destroyed = true; page.emit('destroyed') },
    on: (event, listener) => { listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)) },
    removeListener: (event, listener) => { listeners.get(event)?.delete(listener) },
    emit: (event) => { for (const listener of [...(listeners.get(event) ?? [])]) listener() }
  }
  return page
}

const forgets = (): string[] => seen.events.filter((event) => event.startsWith('forget:'))

afterEach(() => {
  resetSettlingForTests()
  seen.pages = []
  seen.tabs = []
  seen.carry.clear()
  seen.entering.clear()
  seen.reloads = []
  seen.stuck.clear()
  seen.onReload = undefined
  releaseWorkerScripts(APP)
  seen.events.length = 0
  seen.problems.length = 0
  seen.capable = true
  seen.failClear = false
  seen.onClear = undefined
  vi.restoreAllMocks()
})

describe('the website workers subsystem', () => {
  it('guards the origin\'s worker scripts before it removes the workers a website left', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    const guardedAtClear: boolean[] = []
    seen.onClear = (origin) => { guardedAtClear.push(refusesWorkerScript(script(origin))) }
    await seen.preparer?.({}, APP, 'pin', 'A')
    expect(guardedAtClear).toEqual([true])
    expect(refusesWorkerScript(script(APP))).toBe(true)
  })

  it('does nothing for a live serving of an origin that cannot run as a website', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    seen.capable = false
    await seen.preparer?.({}, APP, 'verifier')
    expect(seen.events).toEqual([])
    expect(refusesWorkerScript(script(APP))).toBe(false)
  })

  it('stops the serving, and keeps the guard, when the website\'s workers cannot be removed', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    seen.failClear = true
    await expect(seen.preparer?.({}, APP, 'pin', 'A')).rejects.toThrow(/workers a website of this address installed/)
    expect(refusesWorkerScript(script(APP))).toBe(true)
  })

  it('lifts the guard and forgets the clearing when the shell stops serving the origin', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    await seen.preparer?.({}, APP, 'pin', 'A')
    seen.events.length = 0
    seen.retired?.(APP)
    expect(refusesWorkerScript(script(APP))).toBe(false)
    await seen.preparer?.({}, APP, 'pin', 'A')
    expect(forgets()).toEqual([`forget:${APP}:default`])
  })

  it('counts no worker\'s answer as the app\'s until the origin has settled, and counts the answers after that', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    await seen.preparer?.({}, APP, 'pin', 'A')
    expect(workerAnswersTrusted(APP, nextTick())).toBe(false)
    seen.settle?.(APP)
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
  })

  it('loads each website page again before it removes the workers and caches, and after the host knows', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    await seen.preparer?.({}, APP, 'pin', 'A')
    seen.events.length = 0
    seen.pages = [pageAt(`${APP}/one`), pageAt(`${APP}/two`)]
    seen.settle?.(APP)
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(seen.events[0]).toBe('host-knows')
    expect(seen.events.slice(1, 3).sort()).toEqual([`reload:${APP}/one`, `reload:${APP}/two`])
    expect(seen.events.at(-1)).toBe(`forget:${APP}:default`)
  })

  it('leaves a page the shell answered, and the storage carry\'s hidden page, alone', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    await seen.preparer?.({}, APP, 'pin', 'A')
    seen.events.length = 0
    const carry = `${APP}/carry`
    seen.carry.add(carry)
    seen.pages = [pageAt(`${APP}/app`, true), pageAt(carry)]
    seen.settle?.(APP)
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(seen.reloads).toEqual([])
    expect(seen.events).toEqual(['host-knows'])
  })

  it('waits for the page a first visit sends in to show the shell\'s document, then removes what the website wrote', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    await seen.preparer?.({}, APP, 'pin', 'A')
    seen.events.length = 0
    const sentIn = pageAt(`${APP}/`)
    seen.entering.add(sentIn)
    seen.pages = [sentIn]
    seen.settle?.(APP)
    await vi.waitFor(() => { expect(seen.events).toEqual(['host-knows']) })
    expect(workerAnswersTrusted(APP, nextTick())).toBe(false)
    sentIn.ownDocument = true
    sentIn.emit('did-navigate')
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(seen.reloads).toEqual([])
    expect(seen.events).toEqual(['host-knows', `forget:${APP}:default`])
  })
})

describe('an accepted update of an installed site', () => {
  async function serveBuildA (userData?: string): Promise<void> {
    await websiteWorkersSubsystem.afterReady?.(ctx(userData === undefined, userData))
    await seen.preparer?.({}, APP, 'pin', 'A')
    seen.settle?.(APP)
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    seen.events.length = 0
  }

  it('removes the earlier build\'s workers and caches before the new build is served, and again once every page of the earlier build has loaded again', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    seen.pages = [tab]
    seen.tabs = [tab]
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(forgets()).toEqual([`forget:${APP}:default`])
    seen.afterServes?.(APP, 'pin')
    await vi.waitFor(() => { expect(seen.events).toEqual([`forget:${APP}:default`, 'host-knows']) })
    expect(forgets()).toHaveLength(1)
    expect(workerAnswersTrusted(APP, nextTick())).toBe(false)

    tab.committedAt = nextTick()
    tab.emit('did-navigate')
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(forgets()).toHaveLength(2)
    expect(seen.events.at(-1)).toBe(`forget:${APP}:default`)
  })

  it('loads a tab once, which is the update\'s cover\'s, and a page no tab shows once, which is the settling\'s', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    const popup = pageAt(`${APP}/popup`, true, nextTick())
    seen.pages = [tab, popup]
    seen.tabs = [tab]
    await seen.preparer?.({}, APP, 'pin', 'B')
    seen.afterServes?.(APP, 'pin')
    await vi.waitFor(() => { expect(seen.reloads).toEqual([`${APP}/popup`]) })
    tab.committedAt = nextTick()
    tab.emit('did-navigate')
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(seen.reloads).toEqual([`${APP}/popup`])
  })

  it('loads a tab itself once nothing has loaded it for as long as a page may take, so a pin moved by a path that moves no tab still settles', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    seen.pages = [tab]
    seen.tabs = [tab]
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await seen.preparer?.({}, APP, 'pin', 'B')
    vi.useFakeTimers()
    try {
      seen.afterServes?.(APP, 'pin')
      await vi.advanceTimersByTimeAsync(16_000)
      expect(seen.reloads).toEqual([])
      expect(workerAnswersTrusted(APP, nextTick())).toBe(false)
      await vi.advanceTimersByTimeAsync(4_000)
    } finally {
      vi.useRealTimers()
    }
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(seen.reloads).toEqual([`${APP}/`])
    expect(forgets()).toHaveLength(2)
  })

  it('counts nothing a worker answers as the app\'s between the pin\'s move and the second removal', async () => {
    await serveBuildA()
    const earlier = nextTick()
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(workerAnswersTrusted(APP, earlier)).toBe(false)
    expect(workerAnswersTrusted(APP, nextTick())).toBe(false)
    seen.afterServes?.(APP, 'pin')
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(workerAnswersTrusted(APP, earlier)).toBe(false)
  })

  it('stops the site with the page the person reads, and serves the new build nowhere, when the earlier build\'s workers cannot be removed', async () => {
    await serveBuildA()
    seen.failClear = true
    const failure = seen.preparer?.({}, APP, 'pin', 'B')
    await expect(failure).rejects.toThrow(/service workers and Cache Storage of the version it replaces could not be removed/)
    expect(refusesWorkerScript(script(APP))).toBe(true)
    expect(seen.problems).toEqual([expect.objectContaining({ area: 'app-install', code: 'workers-not-removed' })])
  })

  it('removes again at the next start when the app stopped before the pages of the earlier build were gone, and not at a start after it finished', async () => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-profile-'))
    try {
      await serveBuildA(userData)
      await seen.preparer?.({}, APP, 'pin', 'B')
      seen.events.length = 0
      // The process stops here: the mark still names build A.
      await websiteWorkersSubsystem.afterReady?.(ctx(false, userData))
      await seen.preparer?.({}, APP, 'pin', 'B')
      expect(forgets()).toEqual([`forget:${APP}:default`])
      seen.settle?.(APP)
      await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
      seen.events.length = 0
      // A start after the origin settled finds the mark on build B.
      await websiteWorkersSubsystem.afterReady?.(ctx(false, userData))
      await seen.preparer?.({}, APP, 'pin', 'B')
      expect(forgets()).toEqual([])
      expect(readdirSync(join(userData, CLEARED_MARKS_DIRECTORY))).toHaveLength(1)
    } finally {
      rmSync(userData, { recursive: true, force: true })
    }
  })

  it('says in the log that the removal ran, and that the origin settled, so a report tells both', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await serveBuildA()
    log.mockClear()
    await seen.preparer?.({}, APP, 'pin', 'B')
    seen.afterServes?.(APP, 'pin')
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    const lines = log.mock.calls.map((call) => String(call[0]))
    expect(lines.filter((line) => line.startsWith('[workers]') && line.includes('removed')).length).toBe(2)
    expect(lines.some((line) => line.startsWith(`[workers] ${APP} settled`))).toBe(true)
  })

  it('notes for the report an origin that did not settle, and the words carry no address', async () => {
    await serveBuildA()
    const earlier = nextTick()
    const tab = pageAt(`${APP}/`, true, earlier)
    seen.pages = [tab]
    seen.tabs = [tab]
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await seen.preparer?.({}, APP, 'pin', 'B')
    // A host that never says it was told: the attempt ends unsettled at its bound.
    vi.useFakeTimers()
    try {
      seen.afterServes?.(APP, 'pin')
      await vi.advanceTimersByTimeAsync(16_000)
    } finally {
      vi.useRealTimers()
    }
    expect(seen.problems).toEqual([expect.objectContaining({ area: 'app-install', code: 'origin-unsettled' })])
    expect(seen.problems[0]?.summary).not.toMatch(/:\/\//)
  })

  describe('where the site runs in a partition of its own', () => {
    /** The session the shell hands a preparer for the app's partition, with the call that removes from it. */
    const partition = (): { session: { id: string, clearStorageData: (options: { origin: string }) => Promise<void> }, clear: ReturnType<typeof vi.fn> } => {
      const clear = vi.fn(async (options: { origin: string }) => { seen.events.push(`forget:${options.origin}:own`) })
      return { session: { id: 'own', clearStorageData: clear }, clear }
    }
    const settled = async (): Promise<void> => { await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) }) }

    it('removes in that partition, not in the shared session, at a serving with no mark, as at one whose pin moved, and not again at a serving of the build it marked', async () => {
      seen.capable = false
      const { session: own, clear } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      expect(clear).toHaveBeenCalledTimes(1)
      await seen.preparer?.(own, APP, 'pin', 'B')
      expect(forgets()).toEqual([`forget:${APP}:own`, `forget:${APP}:own`])
      seen.afterServes?.(APP, 'pin')
      await settled()
      // The settling removes once more, and the mark then names build B: a later serving of it removes nothing.
      expect(forgets()).toHaveLength(3)
      await seen.preparer?.(own, APP, 'pin', 'B')
      expect(forgets()).toHaveLength(3)
    })

    it('arms no guard on its worker scripts, which its partition answers from the pin, and begins no settling at a serving that moved no pin', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      seen.afterServes?.(APP, 'pin')
      expect(isUnsettled(APP)).toBe(false)
      expect(workerAnswersTrusted(APP, nextTick())).toBe(false)
      await seen.preparer?.(own, APP, 'pin', 'B')
      expect(refusesWorkerScript(script(APP))).toBe(false)
      expect(seen.events).toEqual([`forget:${APP}:own`, `forget:${APP}:own`])
    })

    it('loads a page of the earlier build itself, at once, since no update cover loads it, and removes again in that partition after it has', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const tab = pageAt(`${APP}/`, true, nextTick(), own)
      const popup = pageAt(`${APP}/popup`, true, nextTick(), own)
      seen.pages = [tab, popup]
      seen.tabs = [tab]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.afterServes?.(APP, 'pin')
      await settled()
      // No verifier host is asked: the partition is answered without one.
      expect(seen.events.filter((event) => event !== `reload:${APP}/` && event !== `reload:${APP}/popup`)).toEqual([`forget:${APP}:own`, `forget:${APP}:own`, `forget:${APP}:own`])
      expect(seen.reloads.sort()).toEqual([`${APP}/`, `${APP}/popup`])
      expect(seen.events.at(-1)).toBe(`forget:${APP}:own`)
    })

    it('loads a page again whatever the moment its document committed, and one whose commit is not known, since a document the earlier build answered while it was being removed commits after the move', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      await seen.preparer?.(own, APP, 'pin', 'B')
      const afterTheMove = pageAt(`${APP}/late`, true, nextTick(), own)
      const unknown = pageAt(`${APP}/unknown`, true, undefined, own)
      seen.pages = [afterTheMove, unknown]
      seen.events.length = 0
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.reloads.sort()).toEqual([`${APP}/late`, `${APP}/unknown`])
      expect(seen.events.at(-1)).toBe(`forget:${APP}:own`)
      expect(seen.events.filter((event) => event.startsWith('forget:'))).toHaveLength(1)
    })

    it('closes a page at about:blank and one at a blob: address, whenever they committed, and never loads them, and removes after the last close', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const blank = pageAt('about:blank', false, undefined, own)
      const blob = pageAt('blob:https://kept.eth/6f1c', false, nextTick(), own)
      const tab = pageAt(`${APP}/`, true, nextTick(), own)
      seen.pages = [tab, blank, blob]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.events.length = 0
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.reloads).toEqual([`${APP}/`])
      expect(seen.events.slice(0, -1).sort()).toEqual(['close:about:blank', 'close:blob:https://kept.eth/6f1c', `reload:${APP}/`])
      expect(seen.events.at(-1)).toBe(`forget:${APP}:own`)
    })

    it('closes, before it removes, a page that shows a blob: address after the loads, and one that was made while they ran', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const one = pageAt(`${APP}/one`, true, nextTick(), own)
      const two = pageAt(`${APP}/two`, true, nextTick(), own)
      seen.pages = [one, two]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.onReload = (page) => {
        if (page !== two) return
        page.url = 'blob:https://kept.eth/b10b'
        seen.pages = [...seen.pages, pageAt('about:blank', false, nextTick(), own)]
      }
      seen.events.length = 0
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.reloads.sort()).toEqual([`${APP}/one`, `${APP}/two`])
      expect(seen.events.slice(0, -1).sort()).toEqual(['close:about:blank', 'close:blob:https://kept.eth/b10b', `reload:${APP}/one`, `reload:${APP}/two`])
      expect(seen.events.at(-1)).toBe(`forget:${APP}:own`)
    })

    it('leaves the storage carry\'s hidden page, though its document is from before the move, and a page of another session, whatever address it shows', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const carry = `${APP}/carry`
      seen.carry.add(carry)
      const elsewhere = pageAt('blob:https://kept.eth/ab12', false, undefined, { id: 'shared' })
      const website = pageAt(`${APP}/site`, false, nextTick(), { id: 'shared' })
      seen.pages = [pageAt(carry, false, nextTick(), own), elsewhere, website]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.events.length = 0
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.events).toEqual([`forget:${APP}:own`])
      expect(elsewhere.destroyed).toBe(false)
    })

    it('stays unsettled, removes no second time and notes it for the report when a page of the earlier build does not load again', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const stuck = pageAt(`${APP}/`, true, nextTick(), own)
      seen.stuck.add(stuck)
      seen.pages = [stuck]
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await seen.preparer?.(own, APP, 'pin', 'B')
      vi.useFakeTimers()
      try {
        seen.afterServes?.(APP, 'pin')
        await vi.advanceTimersByTimeAsync(16_000)
      } finally {
        vi.useRealTimers()
      }
      expect(isUnsettled(APP)).toBe(true)
      expect(seen.events).toEqual([`forget:${APP}:own`, `forget:${APP}:own`, `reload:${APP}/`])
      expect(seen.problems).toEqual([expect.objectContaining({ area: 'app-install', code: 'origin-unsettled' })])
      expect(seen.problems[0]?.summary).not.toMatch(/:\/\//)
      expect(seen.problems[0]?.summary).toContain('a page')
    })

    it('removes again at the next start when the app stopped before the pages of the earlier build were gone, and not at a start after it finished', async () => {
      seen.capable = false
      const userData = mkdtempSync(join(tmpdir(), 'orivon-profile-'))
      try {
        const { session: own } = partition()
        await websiteWorkersSubsystem.afterReady?.(ctx(false, userData))
        await seen.preparer?.(own, APP, 'pin', 'A')
        await seen.preparer?.(own, APP, 'pin', 'B')
        seen.events.length = 0
        // The process stops here: the mark still names build A, and nothing of a stale page's later writes is known.
        await websiteWorkersSubsystem.afterReady?.(ctx(false, userData))
        await seen.preparer?.(own, APP, 'pin', 'B')
        expect(seen.events).toEqual([`forget:${APP}:own`])
        seen.afterServes?.(APP, 'pin')
        await settled()
        seen.events.length = 0
        // A start after the origin settled finds the mark on build B.
        await websiteWorkersSubsystem.afterReady?.(ctx(false, userData))
        await seen.preparer?.(own, APP, 'pin', 'B')
        expect(seen.events).toEqual([])
        expect(readdirSync(join(userData, CLEARED_MARKS_DIRECTORY))).toHaveLength(1)
      } finally {
        rmSync(userData, { recursive: true, force: true })
      }
    })

    it('stops the site with the page the person reads when that partition\'s workers cannot be removed', async () => {
      seen.capable = false
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.({ id: 'own', clearStorageData: async () => {} }, APP, 'pin', 'A')
      await expect(seen.preparer?.({ id: 'own', clearStorageData: async () => { throw new Error('storage busy') } }, APP, 'pin', 'B')).rejects.toThrow(/version it replaces could not be removed/)
    })
  })

  it('stops waiting for the page a first visit sent in once that page has left the origin, as a tab does when it takes the app\'s own view and keeps the old one blank', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx(true))
    await seen.preparer?.({}, APP, 'pin')
    seen.events.length = 0
    const sentIn = pageAt(`${APP}/`)
    seen.entering.add(sentIn)
    seen.pages = [sentIn]
    seen.settle?.(APP)
    await vi.waitFor(() => { expect(seen.events).toEqual(['host-knows']) })
    // The wait on the page starts once the host's answer has been taken: it records the address the page shows then.
    await new Promise<void>((resolve) => { setTimeout(resolve, 0) })
    expect(workerAnswersTrusted(APP, nextTick())).toBe(false)
    sentIn.url = 'about:blank'
    sentIn.emit('did-navigate')
    await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) })
    expect(seen.reloads).toEqual([])
    expect(seen.events).toEqual(['host-knows', `forget:${APP}:default`])
  })
})
