import { describe, expect, it } from 'vitest'
import { blankPagesRunningAs, createBusy, openViewsOf, runningWorkersOf } from '../site-busy.js'
import type { ViewLike } from '../site-busy.js'

const ORIGIN = 'https://site.example'
const view = (url: string, destroyed = false): ViewLike & { tag?: string } => ({ isDestroyed: () => destroyed, getURL: () => url })

describe('openViewsOf', () => {
  it('counts the pages of the origin, whatever path they are on', () => {
    expect(openViewsOf(ORIGIN, [view(`${ORIGIN}/a`), view(`${ORIGIN}/b?x=1`), view('https://other.example/')], [])).toBe(2)
  })

  it('does not count a destroyed view, a page of another origin or an address with no origin', () => {
    expect(openViewsOf(ORIGIN, [view(`${ORIGIN}/`, true), view('https://site.example.evil/'), view('about:blank'), view('orivon://settings/apps')], [])).toBe(0)
  })

  it('counts a local file by its own key', () => {
    expect(openViewsOf('file:///home/me/a.html', [view('file:///home/me/a.html')], [])).toBe(1)
  })

  it('skips a view an ignored predicate names, and only that one', () => {
    const hidden = view(`${ORIGIN}/`)
    const shown = view(`${ORIGIN}/page`)
    expect(openViewsOf(ORIGIN, [hidden, shown], [(contents) => contents === hidden])).toBe(1)
    expect(openViewsOf(ORIGIN, [hidden], [() => false, (contents) => contents === hidden])).toBe(0)
  })
})

describe('runningWorkersOf', () => {
  it('counts the workers whose scope is on the origin', () => {
    expect(runningWorkersOf(ORIGIN, { 1: { scope: `${ORIGIN}/` }, 2: { scope: `${ORIGIN}/app/` }, 3: { scope: 'https://other.example/' } })).toBe(2)
  })

  it('counts none for an empty list', () => {
    expect(runningWorkersOf(ORIGIN, {})).toBe(0)
  })
})

describe('busy', () => {
  const idle = { views: () => [] as ViewLike[], ignoredViews: [], sleepingTabUrls: () => [] as string[], runningWorkers: async () => ({}), storageDocumentOpen: () => false }

  it('is null when nothing uses the site', async () => {
    expect(await createBusy(idle)(ORIGIN)).toBeNull()
  })

  it('is background when only a worker runs', async () => {
    expect(await createBusy({ ...idle, runningWorkers: async () => ({ 7: { scope: `${ORIGIN}/` } }) })(ORIGIN)).toBe('background')
  })

  it('is copying while a storage document is open, and open before it when a page is open too', async () => {
    const copying = { ...idle, storageDocumentOpen: (origin: string) => origin === ORIGIN }
    expect(await createBusy(copying)(ORIGIN)).toBe('copying')
    expect(await createBusy({ ...copying, views: () => [view(`${ORIGIN}/`)] })(ORIGIN)).toBe('open')
  })

  it('is open for a page, even with a worker running, and null for another origin', async () => {
    const busy = createBusy({ ...idle, views: () => [view(`${ORIGIN}/`)], runningWorkers: async () => ({ 7: { scope: `${ORIGIN}/` } }) })
    expect(await busy(ORIGIN)).toBe('open')
    expect(await busy('https://other.example')).toBeNull()
  })

  it('is open for a sleeping tab of the site, which loads its page again when it wakes, and null for a sleeping tab of another origin', async () => {
    const busy = createBusy({ ...idle, sleepingTabUrls: () => [`${ORIGIN}/page`, 'https://other.example/'] })
    expect(await busy(ORIGIN)).toBe('open')
    expect(await busy('https://third.example')).toBeNull()
  })

  it('does not call a site open for a view an added predicate skips', async () => {
    const hidden = view(`${ORIGIN}/`)
    expect(await createBusy({ ...idle, views: () => [hidden], ignoredViews: [(contents) => contents === hidden] })(ORIGIN)).toBeNull()
  })
})

describe('blankPagesRunningAs', () => {
  const page = (url: string, origin: string, destroyed = false) => ({ isDestroyed: () => destroyed, getURL: () => url, mainFrame: { origin } })

  it('is the pages with no web address of their own that run as the origin, the ignored ones left out', () => {
    const popup = page('about:blank', ORIGIN)
    const hidden = page('', ORIGIN)
    const views = [popup, hidden, page('about:blank', 'null'), page('about:blank', 'https://other.example'), page(`${ORIGIN}/a`, ORIGIN), page('about:blank', ORIGIN, true)]
    expect(blankPagesRunningAs(ORIGIN, views, [(view) => view === hidden])).toEqual([popup])
  })
})
