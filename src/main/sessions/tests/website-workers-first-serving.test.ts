import { afterEach, describe, expect, it, vi } from 'vitest'
import type { App } from 'electron'
import { pageMaker, resetSeen, tabsHeld, type FakePage } from './website-workers-fakes.js'

// What happens to the pages a website left open at an address the shell serves for the first time, where the site runs in the session
// websites share: every one of them but the page a first visit is sending in is ended in the turn before the app is served, so none of the
// website's code runs once the app answers, and the settling's loads that follow never reach a page that still runs. The mocks and fakes
// are the ones `website-workers-moved-pin.test.ts` uses.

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
const { markDashboardSession } = await import('../../newtab/dashboard-sessions.js')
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

describe('the first serving of an installed site where websites run', () => {
  it('ends the renderer of every page of the website but the one a first visit sends in, in one turn and each marked as ended on purpose first, before the live serving lets the app answer', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const sentIn = pageAt(`${APP}/`)
    seen.entering.add(sentIn)
    const other = pageAt(`${APP}/other`)
    const popup = pageAt(`${APP}/popup`)
    seen.pages = [sentIn, other, popup]
    countTurns()
    await seen.preparer?.({}, APP, 'verifier')
    expect(seen.ends.map((end) => end.url).sort()).toEqual([`${APP}/other`, `${APP}/popup`])
    expect(new Set(seen.ends.map((end) => end.turn)).size).toBe(1)
    expect(seen.ends.every((end) => end.marked)).toBe(true)
    expect([other, popup].every((page) => page.gone)).toBe(true)
    expect(sentIn.ending).toBe(false)
    expect(seen.reloads).toEqual([])
  })

  it('closes a blank page that shares the renderer of the page sent in, which keeps its own, and one it opens before the visit\'s load commits', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const sentIn = pageAt(`${APP}/`)
    seen.entering.add(sentIn)
    const popup = pageAt('about:blank')
    const elsewhere = pageAt('https://sub.kept.eth/')
    const parked = pageAt('about:blank')
    popup.opener = sentIn
    for (const page of [popup, elsewhere, parked]) page.process = sentIn.process
    seen.pages = [sentIn]
    seen.everyPage = [sentIn, popup, elsewhere, parked]
    await seen.preparer?.({}, APP, 'verifier')
    expect(popup.destroyed).toBe(true)
    expect(parked.destroyed).toBe(false)
    expect([sentIn, elsewhere].some((page) => page.ending || page.destroyed)).toBe(false)
    const late = pageAt('about:blank')
    late.process = sentIn.process
    late.opener = sentIn
    seen.everyPage.push(late)
    sentIn.emit('did-navigate')
    expect(late.destroyed).toBe(true)
    expect(elsewhere.destroyed).toBe(false)
  })

  it('ends them after the website\'s workers and Cache Storage were removed, and not before', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const other = pageAt(`${APP}/other`)
    seen.pages = [other]
    seen.onEnd = () => { seen.events.push('end') }
    await seen.preparer?.({}, APP, 'verifier')
    expect(seen.events).toEqual([`forget:${APP}:default`, 'end'])
  })

  it('ends them at a serving from the pin that finds no mark of what was cleared, which is as much a first serving', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const tab = pageAt(`${APP}/`)
    seen.pages = [tab]
    await seen.preparer?.({}, APP, 'pin', 'A')
    expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
    expect(seen.ends.every((end) => end.marked)).toBe(true)
  })

  it('does not return until the renderer of every page it ended is gone, one that is slow to go included, so no load the settling starts is lost with a renderer', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const quick = pageAt(`${APP}/quick`)
    const slow = pageAt(`${APP}/slow`)
    seen.late.add(slow)
    seen.pages = [quick, slow]
    let returned = false
    const preparing = seen.preparer?.({}, APP, 'verifier')?.then(() => { returned = true })
    await new Promise<void>((resolve) => { setTimeout(resolve, 10) })
    expect(returned).toBe(false)
    await preparing
    expect(slow.gone).toBe(true)
    seen.afterServes?.(APP, 'verifier')
    await settled()
    expect(seen.reloads.sort()).toEqual([`${APP}/quick`, `${APP}/slow`])
    expect(seen.lost).toEqual([])
  })

  it('loads an ended page once the serving has begun and the host knows, and waits for the page being sent in to show the shell\'s document instead of loading it', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const sentIn = pageAt(`${APP}/`)
    seen.entering.add(sentIn)
    const other = pageAt(`${APP}/other`)
    seen.pages = [sentIn, other]
    await seen.preparer?.({}, APP, 'verifier')
    expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/other`])
    expect(seen.reloads).toEqual([])
    seen.afterServes?.(APP, 'verifier')
    await vi.waitFor(() => { expect(seen.reloads).toEqual([`${APP}/other`]) })
    expect(seen.events.indexOf('host-knows')).toBeLessThan(seen.events.indexOf(`reload:${APP}/other`))
    expect(workerAnswersTrusted(APP, nextTick())).toBe(false)
    sentIn.ownDocument = true
    sentIn.emit('did-navigate')
    await settled()
    expect(seen.reloads).toEqual([`${APP}/other`])
    expect(seen.lost).toEqual([])
    expect(forgets()).toHaveLength(2)
  })

  it('ends nothing when the removal before the serving fails, so no page is left ended with nobody to load it', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const tab = pageAt(`${APP}/`)
    seen.pages = [tab]
    seen.failClear = true
    await expect(seen.preparer?.({}, APP, 'verifier')).rejects.toThrow(/could not be removed/)
    expect(seen.ends).toEqual([])
    expect(seen.marks).toEqual([])
    expect(tab.ending).toBe(false)
  })

  it('ends a page whose main frame ran in an ended process: one of another origin loads again as an end on purpose, a page at about:blank or a blob: address closes, and a page in another process is left', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const tab = pageAt(`${APP}/`)
    const blank = pageAt('about:blank')
    const blob = pageAt('blob:https://kept.eth/6f1c')
    const sibling = pageAt('https://sub.kept.eth/')
    const other = pageAt('https://other.eth/')
    for (const page of [blank, blob, sibling]) page.process = tab.process
    seen.pages = [tab, blob]
    seen.everyPage = [tab, blank, blob, sibling, other]
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await seen.preparer?.({}, APP, 'verifier')
    expect(log.mock.calls.map((call) => String(call[0]))).toContain(`[workers] ${APP} first served where a website answered; the renderer of 4 page(s) of the website it replaces was ended (2 shared a renderer process with one of them: 1 of another origin loaded again, 2 closed)`)
    expect(seen.marks.sort()).toEqual([tab.id, blank.id, blob.id, sibling.id].sort())
    expect(seen.events.filter((event) => event.startsWith('close:')).sort()).toEqual(['close:about:blank', 'close:blob:https://kept.eth/6f1c'])
    expect(seen.reloads).toEqual(['https://sub.kept.eth/'])
    expect(other.ending).toBe(false)
  })

  it('ends nothing at a serving of a build the live serving cleared for, or of the build already served, which find the app\'s own pages', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    await seen.preparer?.({}, APP, 'verifier')
    const mine = pageAt(`${APP}/`, true, nextTick())
    seen.pages = [mine]
    await seen.preparer?.({}, APP, 'pin', 'A')
    await seen.preparer?.({}, APP, 'pin', 'A')
    expect(seen.ends).toEqual([])
    expect(seen.marks).toEqual([])
  })

  it('never ends the storage carry\'s hidden page', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const carry = `${APP}/carry`
    seen.carry.add(carry)
    const hidden = pageAt(carry)
    const other = pageAt(`${APP}/other`)
    seen.pages = [hidden, other]
    await seen.preparer?.({}, APP, 'verifier')
    expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/other`])
  })

  it('never ends a page in the session of a dashboard of the origin, whose document the shell answered from the dashboard\'s own files, and ends one in the session of another origin\'s dashboard', async () => {
    await websiteWorkersSubsystem.afterReady?.(ctx())
    const ownDashboard = {}
    markDashboardSession(ownDashboard, APP)
    const otherDashboard = {}
    markDashboardSession(otherDashboard, 'https://other.eth')
    const dashboard = pageAt(`${APP}/home.html`, true, nextTick(), ownDashboard)
    const website = pageAt(`${APP}/other`)
    const elsewhere = pageAt(`${APP}/elsewhere`, false, undefined, otherDashboard)
    seen.pages = [dashboard, website, elsewhere]
    await seen.preparer?.({}, APP, 'verifier')
    expect(seen.ends.map((end) => end.url).sort()).toEqual([`${APP}/elsewhere`, `${APP}/other`])
    expect(dashboard.ending).toBe(false)
    expect(seen.marks).not.toContain(dashboard.id)
  })

  describe('the cover over the tabs it ends', () => {
    it('covers each ended page a window holds as a tab before any renderer is ended, and has each cover end at its tab\'s next document once every renderer is gone', async () => {
      await websiteWorkersSubsystem.afterReady?.(ctx())
      const sentIn = pageAt(`${APP}/`)
      seen.entering.add(sentIn)
      const tab = pageAt(`${APP}/other`)
      const second = pageAt(`${APP}/second`)
      seen.pages = [sentIn, tab, second]
      tabsHeld(seen, [sentIn, tab, second])
      seen.onEnd = (page) => { seen.events.push(`end:${page.url}`) }
      await seen.preparer?.({}, APP, 'verifier')
      expect(seen.events).toEqual([`forget:${APP}:default`, `cover:${APP}/other:opening`, `cover:${APP}/second:opening`, `end:${APP}/other`, `end:${APP}/second`, `ready:${APP}/other`, `ready:${APP}/second`])
    })

    it('leaves a page that is no tab of a window, and a page it closes or loads again as another origin\'s, uncovered', async () => {
      await websiteWorkersSubsystem.afterReady?.(ctx())
      const tab = pageAt(`${APP}/`)
      const hosted = pageAt(`${APP}/host`)
      const blank = pageAt('about:blank')
      const sibling = pageAt('https://sub.kept.eth/')
      for (const page of [blank, sibling]) page.process = tab.process
      seen.pages = [tab, hosted]
      seen.everyPage = [tab, hosted, blank, sibling]
      tabsHeld(seen, [tab, blank, sibling])
      await seen.preparer?.({}, APP, 'verifier')
      expect(seen.events.filter((event) => event.startsWith('cover:') || event.startsWith('ready:'))).toEqual([`cover:${APP}/:opening`, `ready:${APP}/`])
    })

    it('covers nothing at a serving that ended nothing, as before', async () => {
      await websiteWorkersSubsystem.afterReady?.(ctx())
      const tab = pageAt(`${APP}/`)
      seen.entering.add(tab)
      seen.pages = [tab]
      tabsHeld(seen, [tab])
      await seen.preparer?.({}, APP, 'verifier')
      expect(seen.events.filter((event) => event.startsWith('cover:') || event.startsWith('ready:'))).toEqual([])
    })

    it('ends the pages and serves the app all the same when a cover cannot be put up', async () => {
      await websiteWorkersSubsystem.afterReady?.(ctx())
      const tab = pageAt(`${APP}/`)
      seen.pages = [tab]
      seen.screens = () => { throw new Error('no window') }
      vi.spyOn(console, 'error').mockImplementation(() => {})
      await seen.preparer?.({}, APP, 'verifier')
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
      expect(tab.gone).toBe(true)
    })
  })

  describe('the look after the loads', () => {
    it('loads again a page made meanwhile whose renderer was lost and closes one at a blob: address, and ends nothing of either', async () => {
      await websiteWorkersSubsystem.afterReady?.(ctx())
      const tab = pageAt(`${APP}/`)
      seen.pages = [tab]
      await seen.preparer?.({}, APP, 'verifier')
      const popup = pageAt(`${APP}/popup`, true, nextTick())
      popup.crashed = true
      const blob = pageAt('blob:https://kept.eth/b10b', false, nextTick())
      seen.pages = [tab, popup, blob]
      seen.afterServes?.(APP, 'verifier')
      await settled()
      expect(seen.reloads).toContain(`${APP}/popup`)
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
      expect(seen.events.filter((event) => event.startsWith('close:'))).toEqual(['close:blob:https://kept.eth/b10b'])
      expect(seen.events.at(-1)).toBe(`forget:${APP}:default`)
    })

    it('leaves a page made meanwhile whose renderer lives, since the shell made it after every renderer was ended', async () => {
      await websiteWorkersSubsystem.afterReady?.(ctx())
      const tab = pageAt(`${APP}/`)
      seen.pages = [tab]
      await seen.preparer?.({}, APP, 'verifier')
      const replacement = pageAt(`${APP}/popup`, true, nextTick())
      seen.pages = [tab, replacement]
      seen.afterServes?.(APP, 'verifier')
      await settled()
      expect(seen.reloads).toEqual([`${APP}/`])
      expect(replacement.destroyed).toBe(false)
      expect(seen.ends.map((end) => end.url)).toEqual([`${APP}/`])
    })

    it('looks at nothing again for a serving that ended no page, as before', async () => {
      await websiteWorkersSubsystem.afterReady?.(ctx())
      await seen.preparer?.({}, APP, 'verifier')
      seen.afterServes?.(APP, 'verifier')
      await settled()
      await seen.preparer?.({}, APP, 'pin', 'A')
      seen.pages = [pageAt('blob:https://kept.eth/b10b', false, nextTick())]
      seen.afterServes?.(APP, 'pin')
      await settled()
      expect(seen.ends).toEqual([])
      expect(seen.events.filter((event) => event.startsWith('close:'))).toEqual([])
    })
  })
})
