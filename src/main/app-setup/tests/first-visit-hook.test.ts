import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { OnBeforeRequestListenerDetails, WebContents } from 'electron'
import type { FirstVisit, FirstVisitResult, SetupHost } from '../../install/first-visit.js'
import type { TabScreens } from '../tab-screens.js'

const uncheckedRowShown = vi.fn<(origin: string, tab: number) => Promise<string | undefined>>(async () => undefined)
vi.mock('../../verifier/loaded-under-origin.js', () => ({ uncheckedRowShown }))
const confirmGiven = vi.fn(async () => {})
vi.mock('../../verifier/verifier-subsystem.js', () => ({ uncheckedSourceNow: () => ({ confirmGiven }) }))

const { firstVisitBeforeRequest } = await import('../first-visit-hook.js')

const URL_ = 'https://abc.ipfs.orivon/page'
const ORIGIN = 'https://abc.ipfs.orivon'
const CONTINUE = {}

function details (overrides: Record<string, unknown> = {}): OnBeforeRequestListenerDetails {
  return { id: 1, url: URL_, method: 'GET', resourceType: 'mainFrame', webContentsId: 7, timestamp: 0, ...overrides } as unknown as OnBeforeRequestListenerDetails
}

function screensFake (): TabScreens & { calls: string[] } {
  const calls: string[] = []
  return {
    cover: () => {},
    reloadFresh: () => {},
    endWhenReady: () => {},
    calls,
    blank: async () => { calls.push('blank') },
    sheet: async () => 'leave',
    end: () => { calls.push('end') },
    moved: () => false,
    pageLoaded: async () => {},
    signal: new AbortController().signal,
    tab: () => ({ window: {}, tabId: 't' }) as never,
    navigate: (url) => { calls.push(`navigate:${url}`) },
    leavePage: () => { calls.push('leavePage') },
    stop: () => { calls.push('stop') }
  }
}

function rig (options: { kind?: 'first' | 'declined' | 'known' | 'settling' | 'later', run?: (host: SetupHost) => Promise<FirstVisitResult>, screens?: boolean, contents?: boolean, at?: () => string, destroyed?: boolean, commits?: boolean } = {}): { handler: ReturnType<typeof firstVisitBeforeRequest>, screens: ReturnType<typeof screensFake>, visit: FirstVisit, run: ReturnType<typeof vi.fn>, page: EventEmitter, contents: WebContents } {
  const screens = screensFake()
  const page = new EventEmitter()
  const run = vi.fn(async (_origin: string, _url: string, _caller: unknown, host: SetupHost, _signal?: AbortSignal): Promise<FirstVisitResult> => {
    // The document the request asked for commits while the visit runs.
    if (options.commits !== false) page.emit('did-navigate')
    return await (options.run ?? (async () => { host.plain(); return { outcome: 'plain', why: 'website' } }))(host)
  })
  const visit: FirstVisit = { kindOf: vi.fn(async () => options.kind ?? 'first'), run: run as unknown as FirstVisit['run'], resume: async () => 0, notLetIn: () => undefined, declaredBy: () => undefined, askAgain: async () => true, forget: async () => {} }
  const destroyed = options.destroyed === true
  // A destroyed web contents throws from everything but `isDestroyed`.
  const getURL = (): string => { if (destroyed) throw new TypeError('Object has been destroyed'); return (options.at ?? (() => URL_))() }
  const contents = Object.assign(page, { id: 7, isDestroyed: () => destroyed, getURL }) as unknown as WebContents
  const handler = firstVisitBeforeRequest({
    firstVisit: () => visit,
    tabSetup: () => options.screens === false ? () => undefined : () => screens,
    contentsById: () => options.contents === false ? undefined : contents,
    windowForSender: () => undefined
  })
  return { handler, screens, visit, run, page, contents }
}

describe('firstVisitBeforeRequest', () => {
  it('lets every request through that is not a tab\'s own top-level GET', async () => {
    const { handler, run } = rig()
    for (const odd of [{ resourceType: 'subFrame' }, { resourceType: 'script' }, { method: 'POST' }, { url: 'not a url' }]) {
      expect(await handler(details(odd), CONTINUE)).toBe(CONTINUE)
    }
    expect(run).not.toHaveBeenCalled()
  })

  it('lets a request through for an origin that is not a first visit, without holding it', async () => {
    for (const kind of ['known', 'declined', 'settling', 'later'] as const) {
      const { handler, run, page } = rig({ kind })
      expect(await handler(details(), CONTINUE)).toBe(CONTINUE)
      expect(run).not.toHaveBeenCalled()
      await vi.waitFor(() => { expect(page.listenerCount('did-navigate')).toBe(0) })
    }
  })

  it('lets a request through that no tab owns, or that the first visit is not wired for', async () => {
    expect(await rig({ contents: false }).handler(details(), CONTINUE)).toBe(CONTINUE)
    expect(await rig({ screens: false }).handler(details(), CONTINUE)).toBe(CONTINUE)
  })

  it('never holds the request: the page loads as an ordinary website while the visit runs beside it', async () => {
    let release: (() => void) | undefined
    const { handler, run, screens } = rig({ run: async (host) => { await new Promise<void>((resolve) => { release = resolve }); host.plain(); return { outcome: 'plain', why: 'denied' } } })
    expect(await handler(details(), CONTINUE)).toBe(CONTINUE)
    await vi.waitFor(() => { expect(run).toHaveBeenCalled() })
    // The visit has not ended, and nothing was done to the tab.
    expect(screens.calls).toEqual([])
    release?.()
    await vi.waitFor(() => { expect(screens.calls).toEqual(['end']) })
  })

  it('reloads the tab as the app when the visit lets it in', async () => {
    const { handler, screens } = rig({ run: async (host) => { host.enter(); return { outcome: 'entered', background: Promise.resolve('pinned' as const) } } })
    expect(await handler(details(), CONTINUE)).toBe(CONTINUE)
    await vi.waitFor(() => { expect(screens.calls).toEqual([`navigate:${URL_}`]) })
  })

  it('loads the app at the address the page is at when it is let in, however the page rewrote it while it was asked about', async () => {
    const written = `${ORIGIN}/page?q=typed#results`
    for (const kind of ['entered', 'known', 'settling'] as const) {
      let at = URL_
      const { handler, screens } = rig({
        at: () => at,
        run: async (host) => {
          at = written
          if (kind !== 'entered') return { outcome: kind }
          host.enter()
          return { outcome: 'entered', background: Promise.resolve('pinned' as const) }
        }
      })
      await handler(details(), CONTINUE)
      await vi.waitFor(() => { expect(screens.calls).toEqual([`navigate:${written}`]) })
    }
  })

  it('loads the app at the address the visit began with when the tab shows no address of the origin', async () => {
    for (const options of [{ at: () => '' }, { at: () => 'about:blank' }, { at: () => 'https://other.ipfs.orivon/page?q=typed' }, { destroyed: true }]) {
      const { handler, screens } = rig({ ...options, run: async () => ({ outcome: 'known' }) })
      await handler(details(), CONTINUE)
      await vi.waitFor(() => { expect(screens.calls).toEqual([`navigate:${URL_}`]) })
    }
  })

  it('loads the app at the address the visit began with until its own document has committed: the tab still shows the page before it', async () => {
    const { handler, screens, page } = rig({ commits: false, at: () => `${ORIGIN}/before`, run: async () => ({ outcome: 'known' }) })
    await handler(details(), CONTINUE)
    await vi.waitFor(() => { expect(screens.calls).toEqual([`navigate:${URL_}`]) })
    await vi.waitFor(() => { expect(page.listenerCount('did-navigate')).toBe(0) })
  })

  it('leaves the page where it is when the visit ends with the app not opened', async () => {
    const { handler, screens } = rig({ run: async (host) => { host.end(); return { outcome: 'blocked', differing: [] } } })
    expect(await handler(details(), CONTINUE)).toBe(CONTINUE)
    await vi.waitFor(() => { expect(screens.calls).toEqual(['end']) })
  })

  it('ends its screens and goes nowhere when the visit was a duplicate of one already asking in the tab, or was dismissed this run', async () => {
    for (const outcome of ['duplicate', 'later'] as const) {
      const { handler, screens } = rig({ run: async () => ({ outcome }) })
      expect(await handler(details(), CONTINUE)).toBe(CONTINUE)
      await vi.waitFor(() => { expect(screens.calls).toEqual(['end']) })
    }
  })

  it('goes into the app when another tab finished the visit first, and leaves a plain website when it was refused there', async () => {
    for (const outcome of ['known', 'settling'] as const) {
      const rigged = rig({ run: async () => ({ outcome }) })
      expect(await rigged.handler(details(), CONTINUE)).toBe(CONTINUE)
      await vi.waitFor(() => { expect(rigged.screens.calls).toEqual([`navigate:${URL_}`]) })
    }
    const declined = rig({ run: async () => ({ outcome: 'declined' }) })
    expect(await declined.handler(details(), CONTINUE)).toBe(CONTINUE)
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(declined.screens.calls).toEqual([])
  })

  it('leaves the page an ordinary website when the visit itself fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { handler } = rig({ run: async () => { throw new Error('boom') } })
    expect(await handler(details(), CONTINUE)).toBe(CONTINUE)
    await vi.waitFor(() => { expect(error).toHaveBeenCalled() })
    error.mockRestore()
  })

  it('asks as the origin of the request, with the address being opened', async () => {
    const { handler, run } = rig()
    await handler(details(), CONTINUE)
    await vi.waitFor(() => { expect(run).toHaveBeenCalled() })
    expect(run.mock.calls[0]!.slice(0, 2)).toEqual([ORIGIN, URL_])
    expect(run.mock.calls[0]![4]).toBeInstanceOf(AbortSignal)
  })

  it('follows the tab before the origin is looked up, and asks nothing of a tab that already left', async () => {
    const { handler, screens, run } = rig()
    screens.moved = () => true
    await handler(details(), CONTINUE)
    await vi.waitFor(() => { expect(screens.calls).toEqual(['end']) })
    expect(run).not.toHaveBeenCalled()
  })
})

describe('what the visit is told of the page the question is put on', () => {
  const GIVEN = { capabilities: ['id' as const], codes: [] }

  it('confirms the grants for the integration that served it unchecked, as the asking tab shows it', async () => {
    uncheckedRowShown.mockResolvedValueOnce('p0123456789ab')
    let done = false
    const { handler, contents } = rig({ run: async (host) => { await (await host.uncheckedPage?.())?.(GIVEN); done = true; return { outcome: 'plain', why: 'website' } } })
    await handler(details(), CONTINUE)
    await vi.waitFor(() => { expect(done).toBe(true) })
    expect(uncheckedRowShown).toHaveBeenLastCalledWith(ORIGIN, contents.id)
    expect(confirmGiven).toHaveBeenCalledExactlyOnceWith(ORIGIN, 'p0123456789ab', GIVEN)
  })

  it('has nothing to confirm for any other page, nor for a tab that is gone', async () => {
    for (const destroyed of [false, true]) {
      let answer: unknown = 'not asked'
      const { handler } = rig({ destroyed, run: async (host) => { answer = await host.uncheckedPage?.(); return { outcome: 'plain', why: 'website' } } })
      await handler(details(), CONTINUE)
      await vi.waitFor(() => { expect(answer).toBeUndefined() })
    }
  })
})
