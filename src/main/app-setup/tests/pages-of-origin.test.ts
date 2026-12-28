import { afterEach, describe, expect, it, vi } from 'vitest'

const { served, contents, DEFAULT_SESSION, sessions } = vi.hoisted(() => ({
  served: new Set<string>(),
  contents: [] as Array<{ id: number, session: unknown, url: string, isDestroyed: () => boolean, getURL: () => string, mainFrame?: { processId: number, origin?: string }, opener?: object | null }>,
  DEFAULT_SESSION: { name: 'default' },
  sessions: new Map<string, { name: string }>()
}))
vi.mock('../../../loader/electron/serve.js', () => ({ isOriginServedFromCacheSync: (origin: string) => served.has(origin) }))
vi.mock('electron', () => ({
  session: {
    defaultSession: DEFAULT_SESSION,
    fromPartition: (name: string) => { let found = sessions.get(name); if (found === undefined) sessions.set(name, found = { name }); return found }
  },
  webContents: { getAllWebContents: () => contents }
}))

const hosts = vi.hoisted(() => new Set<number>())
vi.mock('../../integration-host/host-view.js', () => ({ isIntegrationHost: (found: { id: number }) => hosts.has(found.id) }))

const { blankPagesOf, pagesInProcesses, pagesOfOrigin, processOf } = await import('../pages-of-origin.js')
const { partitionFor } = await import('../../../broker/grants/origin-hash.js')
const { setSiteRoutes } = await import('../../route/site-routes.js')
const { session } = await import('electron')
const { forgetOpenedByPage, noteOpenedByPage } = await import('../../shell/opened-by-page.js')

const KEPT = 'https://kept.eth'
const PLAIN = 'https://app.example'

function page (id: number, home: unknown, url: string, destroyed = false, processId: number | undefined = undefined): number {
  contents.push({ id, session: home, url, isDestroyed: () => destroyed, getURL: () => url, ...(processId === undefined ? {} : { mainFrame: { processId } }) })
  return id
}
const ids = (origin: string): number[] => pagesOfOrigin(origin).map((found) => (found as unknown as { id: number }).id)

afterEach(() => { contents.length = 0; served.clear(); sessions.clear(); hosts.clear(); setSiteRoutes(undefined) })

describe('the pages of an allowed app a block must stop', () => {
  it('are, for an app that runs where websites run, every page at the origin in any session', () => {
    served.add(KEPT)
    page(1, DEFAULT_SESSION, `${KEPT}/a`)
    page(2, session.fromPartition('persist:tunnel-profile'), `${KEPT}/popup`)
    page(3, session.fromPartition(partitionFor(KEPT)), `${KEPT}/old`)
    page(4, DEFAULT_SESSION, 'https://other.eth/')
    page(5, DEFAULT_SESSION, `${KEPT}/gone`, true)
    page(6, DEFAULT_SESSION, 'about:blank')
    expect(ids(KEPT)).toEqual([1, 2, 3])
  })

  it('are, for an app with a partition of its own, the pages in it whatever they show, and the pages at the origin elsewhere', () => {
    served.add(PLAIN)
    page(1, session.fromPartition(partitionFor(PLAIN)), 'about:blank')
    page(2, DEFAULT_SESSION, `${PLAIN}/x`)
    page(3, DEFAULT_SESSION, 'https://other.example/')
    expect(ids(PLAIN)).toEqual([1, 2])
  })

  it('are the pages at the origin when it is no longer served, and never make a partition for an origin that has none', () => {
    page(1, DEFAULT_SESSION, `${PLAIN}/x`)
    expect(ids(PLAIN)).toEqual([1])
    expect(sessions.has(partitionFor(PLAIN))).toBe(false)
  })

  it('leave out the hidden documents an integration\'s host runs in, which show the origin\'s address and are not pages a person has open', () => {
    served.add(KEPT)
    page(1, DEFAULT_SESSION, `${KEPT}/a`)
    hosts.add(page(2, session.fromPartition('persist:integration-0123'), `${KEPT}/.orivon-integration/component.html`))
    expect(ids(KEPT)).toEqual([1])
  })
})

describe('the pages that share a renderer process', () => {
  it('are every live page, of any origin or session, whose main frame runs in one of the processes', () => {
    page(1, DEFAULT_SESSION, `${KEPT}/a`, false, 7)
    page(2, DEFAULT_SESSION, 'about:blank', false, 7)
    page(3, session.fromPartition('persist:tunnel-profile'), 'https://sub.kept.eth/', false, 7)
    page(4, DEFAULT_SESSION, 'https://other.eth/', false, 8)
    page(5, DEFAULT_SESSION, `${KEPT}/gone`, true, 7)
    page(6, DEFAULT_SESSION, `${KEPT}/no-frame`)
    expect(pagesInProcesses(new Set([7])).map((found) => (found as unknown as { id: number }).id)).toEqual([1, 2, 3])
    expect(pagesInProcesses(new Set([7, 8])).map((found) => (found as unknown as { id: number }).id)).toEqual([1, 2, 3, 4])
    expect(pagesInProcesses(new Set())).toEqual([])
  })

  it('leave out the hidden documents an integration\'s host runs in', () => {
    page(1, DEFAULT_SESSION, `${KEPT}/a`, false, 7)
    hosts.add(page(2, session.fromPartition('persist:integration-0123'), `${KEPT}/.orivon-integration/component.html`, false, 7))
    expect(pagesInProcesses(new Set([7])).map((found) => (found as unknown as { id: number }).id)).toEqual([1])
  })

  it('read a page\'s process from its main frame, and read none for a page whose frame cannot be read', () => {
    page(1, DEFAULT_SESSION, `${KEPT}/a`, false, 7)
    const unreadable = { mainFrame: { get processId (): number { throw new Error('Render frame was disposed') } } }
    expect(processOf(contents[0] as never)).toBe(7)
    expect(processOf(unreadable as never)).toBeUndefined()
  })
})

describe('the pages that show no address of their own', () => {
  it('are the popups whose main frame runs as the origin: none that show a web address, and no view a tab parked', () => {
    const at = (id: number, url: string, origin: string, opener: object | null = {}): void => { contents.push({ id, session: DEFAULT_SESSION, url, isDestroyed: () => false, getURL: () => url, mainFrame: { processId: id, origin }, opener }) }
    at(1, 'about:blank', KEPT)
    at(2, `blob:${KEPT}/6f1c`, KEPT)
    at(3, 'about:blank', PLAIN)
    at(4, `${KEPT}/a`, KEPT)
    at(6, 'about:blank', KEPT, null)
    page(5, DEFAULT_SESSION, 'about:blank')
    expect(blankPagesOf(KEPT).map((found) => (found as unknown as { id: number }).id)).toEqual([1, 2])
    // One that cut its link to the page that opened it is still a popup, until a tab parks the view.
    const cut = contents[4] as never
    noteOpenedByPage(cut)
    expect(blankPagesOf(KEPT).map((found) => (found as unknown as { id: number }).id)).toEqual([1, 2, 6])
    forgetOpenedByPage(cut)
    expect(blankPagesOf(KEPT).map((found) => (found as unknown as { id: number }).id)).toEqual([1, 2])
  })
})
