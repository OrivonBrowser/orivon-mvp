import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'electron'
import { pageMaker, resetSeen, tabsHeld, type FakePage } from './website-workers-fakes.js'

// What happens to the pages of an installed site's earlier build, where the site runs in the session websites share, once its pin
// moved: every one of them is ended in the turn the new build is about to be served, before anything loads, so the update cover's loads
// (which come once the install has returned) and the settling's own never reach a page that still runs. The first serving of a site is
// `website-workers-first-serving.test.ts`'s. The mocks and fakes are the ones `website-workers-subsystem.test.ts` uses.

const seen = await vi.hoisted(async () => (await import('./website-workers-fakes.js')).newSeen())

vi.mock('electron', () => ({
  session: {
    defaultSession: { id: 'default', clearStorageData: async (options: { origin: string }) => { seen.events.push(`forget:${options.origin}:default`); if (seen.failClear) throw new Error('storage busy') } },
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
vi.mock('../../shell/app-session.js', () => ({ couldRunAsWebsite: () => true, runsAsWebsite: () => true, hasOwnPartition: () => false }))
vi.mock('../../app-setup/pages-of-origin.js', () => ({
  pagesOfOrigin: () => (seen.pages as FakePage[]).filter((page) => !page.destroyed),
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
    page.committedAt = seen.tick()
    seen.onReload?.(page)
    page.emit('did-navigate')
  }
}))
vi.mock('../../app-setup/tab-setup-ref.js', () => ({ tabSetupNow: () => seen.screens === undefined ? undefined : (page: FakePage) => seen.screens?.(page) }))
vi.mock('../../route/site-routes.js', () => ({ sitePartitionForOrigin: () => undefined }))
vi.mock('../../route/site-partition.js', () => ({ profilePartitionsHolding: () => [] }))
vi.mock('../../diagnostics/problem-hook.js', () => ({ noteProblem: (problem: { area: string, code?: string, summary: string }) => { seen.problems.push(problem); return undefined } }))

const { websiteWorkersSubsystem } = await import('../website-workers-subsystem.js')
const { releaseWorkerScripts } = await import('../app-workers.js')
const { nextTick, resetSettlingForTests, workerAnswersTrusted } = await import('../worker-settle.js')
const { createSubsystemContext, publishOpenTabs } = await import('../../registry.js')
seen.tick = nextTick

const APP = 'https://kept.eth'
const ctx = (): ReturnType<typeof createSubsystemContext> => {
  const made = createSubsystemContext({ getPath: () => '/nonexistent/orivon-test-profile' } as unknown as App, true)
  publishOpenTabs(made, { on: () => seen.tabs as never[], origins: () => [], open: () => undefined })
  return made
}

const pageAt = pageMaker(seen)
const forgets = (): string[] => seen.events.filter((event) => event.startsWith('forget:'))
const settled = async (): Promise<void> => { await vi.waitFor(() => { expect(workerAnswersTrusted(APP, nextTick())).toBe(true) }) }

/** What the update cover does for a tab once the install has returned: loads it, so its new document commits. */
function coverLoads (tab: FakePage): void {
  tab.committedAt = nextTick()
  tab.emit('did-navigate')
}

/** Counts the microtask checkpoints from now on: two ends that no wait came between see the same number. */
const countTurns = (): void => {
  let left = 400
  const tick = (): void => { seen.turn += 1; left -= 1; if (left > 0) queueMicrotask(tick) }
  queueMicrotask(tick)
}

afterEach(() => {
  resetSettlingForTests()
  resetSeen(seen)
  releaseWorkerScripts(APP)
  vi.restoreAllMocks()
})

/** Serves build A and lets its origin settle, with no page open. */
async function serveBuildA (): Promise<void> {
  await websiteWorkersSubsystem.afterReady?.(ctx())
  await seen.preparer?.({}, APP, 'pin', 'A')
  seen.settle?.(APP)
  await settled()
  seen.events.length = 0
}

describe('an accepted update of an installed site where websites run', () => {
  it('ends the renderer of every page of the earlier build in one turn, each marked as ended on purpose first, before the preparer lets the new build be served', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    const popup = pageAt(`${APP}/popup`, true, nextTick())
    const website = pageAt(`${APP}/site`)
    seen.pages = [tab, popup, website]
    seen.tabs = [tab]
    countTurns()
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(seen.ends.map((end) => end.url).sort()).toEqual([`${APP}/`, `${APP}/popup`, `${APP}/site`])
    expect(new Set(seen.ends.map((end) => end.turn)).size).toBe(1)
    expect(seen.ends.every((end) => end.marked)).toBe(true)
    expect([tab, popup, website].every((page) => page.gone)).toBe(true)
    expect(seen.reloads).toEqual([])
  })

  it('puts up no cover of its own: the update\'s cover covers the tabs', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    seen.pages = [tab]
    seen.tabs = [tab]
    tabsHeld(seen, [tab])
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
    expect(seen.events.filter((event) => event.startsWith('cover:') || event.startsWith('ready:'))).toEqual([])
  })

  it('does not return until the renderer of every page it ended is gone, one that is slow to go included, so the cover\'s loads that follow the install are never lost with a renderer', async () => {
    await serveBuildA()
    const quick = pageAt(`${APP}/quick`, true, nextTick())
    const slow = pageAt(`${APP}/slow`, true, nextTick())
    seen.late.add(slow)
    seen.pages = [quick, slow]
    seen.tabs = [quick, slow]
    let returned = false
    const preparing = seen.preparer?.({}, APP, 'pin', 'B')?.then(() => { returned = true })
    await new Promise<void>((resolve) => { setTimeout(resolve, 10) })
    expect(returned).toBe(false)
    await preparing
    expect(slow.gone).toBe(true)
    seen.afterServes?.(APP, 'pin')
    coverLoads(quick)
    coverLoads(slow)
    await settled()
    expect(seen.lost).toEqual([])
  })

  it('stops the scripts of every page first and gives what they have under way a moment, as a partition of its own does, before it ends any renderer', async () => {
    await serveBuildA()
    seen.freezable = true
    const tab = pageAt(`${APP}/`, true, nextTick())
    const popup = pageAt(`${APP}/popup`, true, nextTick())
    seen.pages = [tab, popup]
    await seen.preparer?.({}, APP, 'pin', 'B')
    const order = seen.order.map((entry) => entry.what)
    expect(order.slice(0, 2).sort()).toEqual([`freeze:${APP}/`, `freeze:${APP}/popup`])
    expect(order.slice(2, 4).sort()).toEqual([`end:${APP}/`, `end:${APP}/popup`])
    expect(order.slice(4).sort()).toEqual([`detach:${APP}/`, `detach:${APP}/popup`])
    const lastFreeze = Math.max(...seen.order.filter((entry) => entry.what.startsWith('freeze:')).map((entry) => entry.at))
    const firstEnd = Math.min(...seen.order.filter((entry) => entry.what.startsWith('end:')).map((entry) => entry.at))
    expect(firstEnd - lastFreeze).toBeGreaterThanOrEqual(200)
  })

  it('loads a tab only when the update\'s cover does and a page no tab shows itself, once the serving has begun and every renderer is gone', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    const popup = pageAt(`${APP}/popup`, true, nextTick())
    seen.pages = [tab, popup]
    seen.tabs = [tab]
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(seen.reloads).toEqual([])
    seen.afterServes?.(APP, 'pin')
    await vi.waitFor(() => { expect(seen.reloads).toEqual([`${APP}/popup`]) })
    coverLoads(tab)
    await settled()
    expect(seen.reloads).toEqual([`${APP}/popup`])
    expect(seen.lost).toEqual([])
    expect(forgets()).toHaveLength(2)
  })

  it('ends the pages for a serving that moves the pin while a settling of an earlier serving is still under way, which then settles as the moved pin\'s', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    await seen.preparer?.({}, APP, 'pin', 'A')
    const tab = pageAt(`${APP}/`, true, nextTick())
    seen.pages = [tab]
    seen.tabs = [tab]
    let release: () => void = () => {}
    seen.hostGate = new Promise<void>((resolve) => { release = resolve })
    seen.settle?.(APP)
    await vi.waitFor(() => { expect(seen.events).toContain('host-knows') })
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
    expect(seen.reloads).toEqual([])
    // The serving's own call finds the settling running and starts no second one.
    seen.afterServes?.(APP, 'pin')
    release()
    coverLoads(tab)
    await settled()
    expect(seen.reloads).toEqual([])
    expect(forgets()).toHaveLength(3)
  })

  it('ends nothing at the serving from the pin that follows a live serving or at one of the build already served, and loads each website page as before', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    await seen.preparer?.({}, APP, 'verifier')
    seen.settle?.(APP)
    await settled()
    const website = pageAt(`${APP}/site`)
    const blob = pageAt('blob:https://kept.eth/6f1c')
    seen.pages = [website, blob]
    await seen.preparer?.({}, APP, 'pin', 'A')
    await seen.preparer?.({}, APP, 'pin', 'A')
    seen.settle?.(APP)
    await settled()
    expect(seen.ends).toEqual([])
    expect(seen.marks).toEqual([])
    expect(seen.reloads.sort()).toEqual(['blob:https://kept.eth/6f1c', `${APP}/site`])
    expect(seen.events.filter((event) => event.startsWith('close:'))).toEqual([])
  })

  it('ends nothing when the removal before the serving fails, so no tab is left ended with nobody to load it', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    seen.pages = [tab]
    seen.tabs = [tab]
    seen.failClear = true
    await expect(seen.preparer?.({}, APP, 'pin', 'B')).rejects.toThrow(/could not be removed/)
    expect(seen.ends).toEqual([])
    expect(seen.marks).toEqual([])
    expect(tab.ending).toBe(false)
  })

  it('ends a page whose main frame ran in an ended process: one of another origin loads again as an end on purpose, a page at about:blank or a blob: address closes, and a page in another process is left', async () => {
    await serveBuildA()
    const tab = pageAt(`${APP}/`, true, nextTick())
    const blank = pageAt('about:blank')
    const blob = pageAt('blob:https://kept.eth/6f1c', false, nextTick())
    const sibling = pageAt('https://sub.kept.eth/')
    const shared = pageAt('https://shared.example/')
    const other = pageAt('https://other.eth/')
    for (const page of [blank, blob, sibling, shared]) page.process = tab.process
    seen.pages = [tab, blob]
    seen.everyPage = [tab, blank, blob, sibling, shared, other]
    seen.tabs = [tab]
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await seen.preparer?.({}, APP, 'pin', 'B')
    // A report tells how many pages were ended, and what became of the ones that shared a process.
    expect(log.mock.calls.map((call) => String(call[0]))).toContain(`[workers] ${APP} the pin moved to another build; the renderer of 5 page(s) of the earlier build was ended (3 shared a renderer process with one of them: 2 of another origin loaded again, 2 closed)`)
    expect(seen.marks.sort()).toEqual([tab.id, blank.id, blob.id, sibling.id, shared.id].sort())
    expect(blank.destroyed).toBe(true)
    expect(blob.destroyed).toBe(true)
    expect(seen.events.filter((event) => event.startsWith('close:')).sort()).toEqual(['close:about:blank', 'close:blob:https://kept.eth/6f1c'])
    expect(seen.reloads.sort()).toEqual(['https://shared.example/', 'https://sub.kept.eth/'])
    expect(other.ending).toBe(false)
    expect(seen.reloads).not.toContain(`${APP}/`)
  })

  it('neither ends nor loads nor closes the storage carry\'s hidden page, nor the page a first visit is sending in', async () => {
    await serveBuildA()
    const carry = `${APP}/carry`
    seen.carry.add(carry)
    const tab = pageAt(`${APP}/`, true, nextTick())
    const hidden = pageAt(carry, false, nextTick())
    const entering = pageAt(`${APP}/enter`)
    seen.entering.add(entering)
    seen.pages = [tab, hidden, entering]
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
    expect(seen.events.filter((event) => event.startsWith('close:'))).toEqual([])
    expect(seen.reloads).toEqual([])
  })

  it('skips a page that is already gone, one that is destroyed and one whose renderer cannot be ended, and returns all the same', async () => {
    await serveBuildA()
    const live = pageAt(`${APP}/live`, true, nextTick())
    const crashed = pageAt(`${APP}/crashed`, true, nextTick())
    crashed.crashed = true
    const destroyed = pageAt(`${APP}/destroyed`, true, nextTick())
    destroyed.destroyed = true
    const stubborn = pageAt(`${APP}/stubborn`, true, nextTick())
    seen.failEnd.add(stubborn)
    seen.pages = [live, crashed, destroyed, stubborn]
    await seen.preparer?.({}, APP, 'pin', 'B')
    expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/live`])
    expect(seen.marks).toEqual([live.id])
  })

  describe('the look after the loads', () => {
    it('loads again a page made meanwhile whose renderer was lost, closes one at a blob: address, and ends nothing of either', async () => {
      await serveBuildA()
      const tab = pageAt(`${APP}/`, true, nextTick())
      seen.pages = [tab]
      seen.tabs = [tab]
      await seen.preparer?.({}, APP, 'pin', 'B')
      const popup = pageAt(`${APP}/popup`, true, nextTick())
      popup.crashed = true
      const blob = pageAt('blob:https://kept.eth/b10b', false, nextTick())
      seen.pages = [tab, popup, blob]
      seen.afterServes?.(APP, 'pin')
      coverLoads(tab)
      await settled()
      expect(seen.reloads).toContain(`${APP}/popup`)
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
      expect(seen.events.filter((event) => event.startsWith('close:'))).toEqual(['close:blob:https://kept.eth/b10b'])
      const afterLoads = seen.events.slice(seen.events.indexOf(`reload:${APP}/popup`))
      expect(afterLoads.at(-1)).toBe(`forget:${APP}:default`)
    })

    it('leaves a page made meanwhile whose renderer lives, since the shell made it after every renderer was ended', async () => {
      await serveBuildA()
      const tab = pageAt(`${APP}/`, true, nextTick())
      seen.pages = [tab]
      seen.tabs = [tab]
      await seen.preparer?.({}, APP, 'pin', 'B')
      const replacement = pageAt(`${APP}/popup`, true, nextTick())
      seen.pages = [tab, replacement]
      seen.afterServes?.(APP, 'pin')
      coverLoads(tab)
      await settled()
      expect(seen.reloads).toEqual([])
      expect(replacement.destroyed).toBe(false)
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
    })
  })
})
