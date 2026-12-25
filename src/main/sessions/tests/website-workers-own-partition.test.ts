import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { App } from 'electron'
import { pageMaker, resetSeen, type FakePage } from './website-workers-fakes.js'

// What the settling does for an app that runs in a partition of its own once its pin moved: the renderer of every page of the partition
// is ended, then each page is loaded again or closed, and the origin's workers and caches are removed in that partition. The mocks and
// fakes are the ones `website-workers-subsystem.test.ts` uses.

const seen = await vi.hoisted(async () => (await import('./website-workers-fakes.js')).newSeen())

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
vi.mock('../../diagnostics/crash-lookup.js', () => ({
  markEndedOnPurpose: (id: number) => { seen.marks.push(id) },
  takeEndedOnPurpose: (id: number) => { const at = seen.marks.indexOf(id); if (at >= 0) seen.marks.splice(at, 1); return at >= 0 }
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
vi.mock('../../app-setup/pages-of-origin.js', () => ({
  pagesOfOrigin: () => seen.pages,
  blankPagesOf: () => [],
  isPopup: (page: FakePage) => page.opener !== undefined,
  processOf: (page: FakePage) => page.process,
  pagesInProcesses: (processes: ReadonlySet<number>) => [...new Set([...(seen.pages as FakePage[]), ...seen.everyPage])].filter((page) => !page.destroyed && processes.has(page.process))
}))
vi.mock('../../verifier/shell-serves.js', () => ({ servedKnownToHost: async () => { seen.events.push('host-knows'); await seen.hostGate } }))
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
    if ((seen.pages as FakePage[]).some((other) => other.ending && !other.gone)) seen.lost.push(page.url)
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

const pageAt = pageMaker(seen)
const forgets = (): string[] => seen.events.filter((event) => event.startsWith('forget:'))

afterEach(() => {
  resetSettlingForTests()
  resetSeen(seen)
  releaseWorkerScripts(APP)
  vi.restoreAllMocks()
})

describe('an accepted update of an installed site', () => {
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

    /** Counts the microtask checkpoints from now on: two ends that no wait came between see the same number. */
    const countTurns = (): void => {
      let left = 60
      const tick = (): void => { seen.turn += 1; left -= 1; if (left > 0) queueMicrotask(tick) }
      queueMicrotask(tick)
    }

    it('ends the renderer of every page of the partition in one turn, each marked as ended on purpose first, before it loads or closes any', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const tab = pageAt(`${APP}/`, true, nextTick(), own)
      const popup = pageAt(`${APP}/popup`, true, nextTick(), own)
      const blank = pageAt('about:blank', false, undefined, own)
      const blob = pageAt('blob:https://kept.eth/6f1c', false, nextTick(), own)
      seen.pages = [tab, popup, blank, blob]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.events.length = 0
      seen.onEnd = (page) => { seen.events.push(`end:${page.url}`) }
      countTurns()
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.events.slice(0, 4).sort()).toEqual(['end:about:blank', 'end:blob:https://kept.eth/6f1c', `end:${APP}/`, `end:${APP}/popup`])
      expect(seen.events.slice(4).filter((event) => event.startsWith('end:'))).toEqual([])
      expect(seen.events.slice(4).sort()).toEqual(['close:about:blank', 'close:blob:https://kept.eth/6f1c', `forget:${APP}:own`, `reload:${APP}/`, `reload:${APP}/popup`].sort())
      expect(new Set(seen.ends.map((end) => end.turn)).size).toBe(1)
      expect(seen.ends.every((end) => end.marked)).toBe(true)
      expect(seen.marks.sort()).toEqual([tab.id, popup.id, blank.id, blob.id].sort())
      expect(seen.lost).toEqual([])
    })

    it('stops the scripts of every page of the partition first, gives what they have under way a moment to finish, and only then ends every renderer, letting the debugger go once it is gone', async () => {
      seen.capable = false
      seen.freezable = true
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const tab = pageAt(`${APP}/`, true, nextTick(), own)
      const popup = pageAt(`${APP}/popup`, true, nextTick(), own)
      seen.pages = [tab, popup]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.order.map((entry) => entry.what).slice(0, 2).sort()).toEqual([`freeze:${APP}/`, `freeze:${APP}/popup`])
      expect(seen.order.map((entry) => entry.what).slice(2, 4).sort()).toEqual([`end:${APP}/`, `end:${APP}/popup`])
      expect(seen.order.map((entry) => entry.what).slice(4).sort()).toEqual([`detach:${APP}/`, `detach:${APP}/popup`])
      const lastFreeze = Math.max(...seen.order.filter((entry) => entry.what.startsWith('freeze:')).map((entry) => entry.at))
      const firstEnd = Math.min(...seen.order.filter((entry) => entry.what.startsWith('end:')).map((entry) => entry.at))
      expect(firstEnd - lastFreeze).toBeGreaterThanOrEqual(200)
      expect(new Set(seen.ends.map((end) => end.turn)).size).toBe(1)
    })

    it('ends a page whose scripts cannot be stopped all the same, and lets go only of a debugger it took itself', async () => {
      seen.capable = false
      seen.freezable = true
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const taken = pageAt(`${APP}/taken`, true, nextTick(), own)
      const refusing = pageAt(`${APP}/refusing`, true, nextTick(), own)
      const plain = pageAt(`${APP}/plain`, true, nextTick(), own)
      seen.held.add(taken)
      seen.refuses.add(refusing)
      seen.pages = [taken, refusing, plain]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.ends.map((end) => end.url).sort()).toEqual([`${APP}/plain`, `${APP}/refusing`, `${APP}/taken`])
      expect(seen.order.filter((entry) => entry.what.startsWith('freeze:')).map((entry) => entry.what)).toEqual([`freeze:${APP}/plain`])
      expect(seen.order.filter((entry) => entry.what.startsWith('detach:')).map((entry) => entry.what).sort()).toEqual([`detach:${APP}/plain`, `detach:${APP}/refusing`])
      expect(seen.reloads.sort()).toEqual([`${APP}/plain`, `${APP}/refusing`, `${APP}/taken`])
    })

    it('loads no page until the renderer of every page it ended is gone, one that is slow to go included', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const quick = pageAt(`${APP}/quick`, true, nextTick(), own)
      const slow = pageAt(`${APP}/slow`, true, nextTick(), own)
      seen.late.add(slow)
      seen.pages = [quick, slow]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.reloads.sort()).toEqual([`${APP}/quick`, `${APP}/slow`])
      expect(seen.lost).toEqual([])
      expect(slow.gone).toBe(true)
    })

    it('deals with a page by the address it showed when it was ended, whatever it shows once its renderer is gone', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const app = pageAt(`${APP}/popup`, true, nextTick(), own)
      const blank = pageAt('about:blank', false, undefined, own)
      seen.pages = [app, blank]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.onEnd = (page) => { page.url = page === app ? 'about:blank' : `${APP}/` }
      // The load brings the address back, as a load of a page of the app does.
      seen.onReload = (page) => { page.url = `${APP}/popup` }
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.reloads).toHaveLength(1)
      expect(app.destroyed).toBe(false)
      expect(blank.destroyed).toBe(true)
    })

    it('loads a page whose renderer does not go within the wait all the same, and leaves no mark of an end that did not come', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const tab = pageAt(`${APP}/`, true, nextTick(), own)
      const slow = pageAt(`${APP}/slow`, true, nextTick(), own)
      seen.never.add(slow)
      seen.pages = [tab, slow]
      await seen.preparer?.(own, APP, 'pin', 'B')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      try {
        seen.afterServes?.(APP, 'pin')
        await vi.advanceTimersByTimeAsync(10)
        expect(seen.reloads).toEqual([])
        await vi.advanceTimersByTimeAsync(5_000)
        await settled()
      } finally {
        vi.useRealTimers()
      }
      expect(seen.reloads.sort()).toEqual([`${APP}/`, `${APP}/slow`])
      expect(seen.marks).toEqual([tab.id])
    })

    it('skips a page whose renderer is gone and one that is destroyed, and a page that cannot be ended, without failing the attempt, and deals with each as before', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const live = pageAt(`${APP}/live`, true, nextTick(), own)
      const gone = pageAt(`${APP}/gone`, true, nextTick(), own)
      gone.crashed = true
      const stubborn = pageAt(`${APP}/stubborn`, true, nextTick(), own)
      seen.failEnd.add(stubborn)
      const destroyed = pageAt(`${APP}/destroyed`, true, nextTick(), own)
      destroyed.destroyed = true
      seen.pages = [live, gone, stubborn, destroyed]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/live`])
      expect(seen.marks).toEqual([live.id])
      expect(seen.reloads.sort()).toEqual([`${APP}/gone`, `${APP}/live`, `${APP}/stubborn`])
      expect(seen.problems).toEqual([])
    })

    it('loads again, before it removes, a page made at an address of the app while the loads ran whose renderer was lost, and ends nothing of it', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const one = pageAt(`${APP}/one`, true, nextTick(), own)
      seen.pages = [one]
      await seen.preparer?.(own, APP, 'pin', 'B')
      seen.onReload = (page) => {
        if (page !== one) return
        const popup = pageAt(`${APP}/popup`, true, nextTick(), own)
        popup.crashed = true
        const blank = pageAt('about:blank', false, nextTick(), own)
        blank.crashed = true
        seen.pages = [...seen.pages, popup, blank]
      }
      seen.onEnd = (page) => { seen.events.push(`end:${page.url}`) }
      seen.events.length = 0
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.events.slice(0, 2)).toEqual([`end:${APP}/one`, `reload:${APP}/one`])
      expect(seen.events.slice(2).sort()).toEqual(['close:about:blank', `forget:${APP}:own`, `reload:${APP}/popup`].sort())
      expect(seen.events.at(-1)).toBe(`forget:${APP}:own`)
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/one`])
    })

    it('leaves a page made at an address of the app while the loads ran whose renderer lives, since the shell made it after every renderer was ended, and never ends it', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const one = pageAt(`${APP}/one`, true, nextTick(), own)
      seen.pages = [one]
      await seen.preparer?.(own, APP, 'pin', 'B')
      const replacement = pageAt(`${APP}/popup`, true, nextTick(), own)
      seen.onReload = (page) => { if (page === one) seen.pages = [...seen.pages, replacement] }
      seen.events.length = 0
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.events).toEqual([`reload:${APP}/one`, `forget:${APP}:own`])
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/one`])
      expect(replacement.destroyed).toBe(false)
    })

    it('waits for a page made while the loads ran that has no document yet to show one, and deals with it by the address it shows then', async () => {
      seen.capable = false
      const { session: own } = partition()
      await websiteWorkersSubsystem.afterReady?.(ctx(true))
      await seen.preparer?.(own, APP, 'pin', 'A')
      const one = pageAt(`${APP}/one`, true, nextTick(), own)
      seen.pages = [one]
      await seen.preparer?.(own, APP, 'pin', 'B')
      const loadsTheApp = pageAt('', false, undefined, own)
      loadsTheApp.loading = true
      const loadsABlob = pageAt('', false, undefined, own)
      loadsABlob.loading = true
      const blank = pageAt('', false, undefined, own)
      seen.onReload = (page) => {
        if (page !== one) return
        seen.pages = [...seen.pages, loadsTheApp, loadsABlob, blank]
        setTimeout(() => {
          loadsTheApp.url = `${APP}/popup`
          loadsTheApp.loading = false
          loadsTheApp.emit('did-navigate')
          loadsABlob.url = 'blob:https://kept.eth/b10b'
          loadsABlob.loading = false
          loadsABlob.emit('did-navigate')
        }, 30)
      }
      seen.events.length = 0
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.events.slice(0, 1)).toEqual([`reload:${APP}/one`])
      expect(seen.events.slice(1).sort()).toEqual(['close:', 'close:blob:https://kept.eth/b10b', `forget:${APP}:own`].sort())
      expect(seen.events.at(-1)).toBe(`forget:${APP}:own`)
      expect(loadsTheApp.destroyed).toBe(false)
      expect(blank.destroyed).toBe(true)
      expect(loadsABlob.destroyed).toBe(true)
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
      expect(seen.ends).toEqual([])
      expect(seen.marks).toEqual([])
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
})
