import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { SWARM_PROTOCOL_DECLARATION } from '../../../packages/swarm/integration/declaration.js'
import { swarmClaims } from '../../../packages/swarm/reader/tests/host-world.test-helpers.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import type { SchemeClaim } from '../../../protocols/scheme-claims.js'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import { announceNameSchemeChange } from '../../verifier/name-scheme-events.js'
import { announceNodeStarting } from '../../verifier/node-signals.js'
import { recordLoadProgress } from '../load-progress-store.js'
import { pageActivities } from '../page-activity.js'
import { loadingScreenOverlay } from '../loading-screen-overlay.js'

// What the overlay says with no word of the verifier host: of the page the tab is loading, and of a node that is still starting.

const { hasAsk } = vi.hoisted(() => ({ hasAsk: vi.fn(() => false) }))
vi.mock('../../overlays/tab-slots.js', () => ({ slotClosed: vi.fn(), hasAsk }))

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

/** `front` is the tab the window shows: a cover is only ever shown over the tab in front. */
function rig (): { handler: ReturnType<typeof loadingScreenOverlay.attach>, close: ReturnType<typeof vi.fn>, send: ReturnType<typeof vi.fn>, window: unknown, front: { id: string | null } } {
  const close = vi.fn()
  const send = vi.fn()
  const front: { id: string | null } = { id: 'tab-1' }
  const window = { tabs: { getState: () => ({ activeTabId: front.id }) } }
  return { handler: loadingScreenOverlay.attach({ window, close, send } as unknown as OverlayWindow), close, send, window, front }
}

/** The claims of `ipfs://` and `ipns://` the IPFS package's reader makes and the one of `bzz://` the Swarm package's makes, with the words their declarations give the loading screen: the schemes are served while they are claimed. */
const withWords = (claims: readonly SchemeClaim[], words: { readonly title: string, readonly detail?: string } | undefined): SchemeClaim[] =>
  claims.map((claim) => ({ ...claim, ...(words === undefined ? {} : { loadingScreen: words }) }))
const CLAIMS = [...withWords(ipfsClaims(), IPFS_DECLARATION.loadingScreen), ...withWords(swarmClaims(false), SWARM_PROTOCOL_DECLARATION.loadingScreen)]

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth'); ADDRESSES.claimSchemes(CLAIMS) })
afterEach(() => { ADDRESSES.learnSchemes(() => undefined); ADDRESSES.claimSchemes([]); routeNothing() })

const SWARM_READS = { network: 'Swarm', schemes: ['bzz:'] }

describe('what the screen says of the page itself', () => {
  const PAGE = 31
  const ORIGIN = `https://${CID}.ipfs.orivon`
  beforeEach(() => { vi.useFakeTimers({ now: 10_000 }); pageActivities.begin(PAGE, `${ORIGIN}/`) })
  afterEach(() => { pageActivities.forget(PAGE); hasAsk.mockReturnValue(false); vi.useRealTimers() })

  const linesOf = (send: ReturnType<typeof rig>['send']): Array<string | undefined> => send.mock.calls.map(([event]) => event as { type: string, steps?: LoadSteps }).filter((event) => event.type === 'steps').map((event) => event.steps?.steps.at(-1)?.detail)
  const open = (): ReturnType<typeof rig> => {
    const made = rig()
    made.handler.show?.({ url: `${ORIGIN}/`, startedAt: 10_000, page: PAGE })
    vi.advanceTimersByTime(0)
    pageActivities.asked(PAGE, { id: 1, url: `${ORIGIN}/`, resourceType: 'mainFrame' })
    vi.advanceTimersByTime(100)
    return made
  }
  const file = (id: number, path: string): void => { pageActivities.asked(PAGE, { id, url: `${ORIGIN}${path}`, resourceType: 'script' }) }

  it('moves from the page being asked for to its files and its code, with nothing said by the verifier host: an app is served without it', () => {
    const { handler, send } = open()
    pageActivities.arrived(PAGE)
    file(2, '/a.js')
    file(3, '/b.js')
    vi.advanceTimersByTime(100)
    pageActivities.ended(PAGE, 2, { status: 200, bytes: 1024 })
    vi.advanceTimersByTime(100)
    pageActivities.ended(PAGE, 3, { status: 200, bytes: 1024 })
    vi.advanceTimersByTime(100)
    expect(linesOf(send)).toEqual([
      'Asked for the page; waiting for the first answer',
      '0 of 2 files in; fetching /a.js',
      '1 of 2 files in (1 KB); fetching /b.js',
      'All 2 files are in (2 KB); running its code'
    ])
    handler.disposed?.()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('tells a burst of requests once, and nothing twice', () => {
    const { handler, send } = open()
    const before = linesOf(send).length
    pageActivities.arrived(PAGE)
    for (let n = 2; n < 40; n++) file(n, `/${String(n)}.js`)
    vi.advanceTimersByTime(100)
    expect(linesOf(send).slice(before)).toEqual(['0 of 38 files in; fetching /2.js'])
    handler.closed?.('request')
    file(50, '/late.js')
    vi.advanceTimersByTime(5_000)
    expect(linesOf(send)).toHaveLength(before + 1)
  })

  it('says the page waits for an answer while a question is open over it, and goes on when it closes', () => {
    const { handler, send } = open()
    pageActivities.arrived(PAGE)
    vi.advanceTimersByTime(100)
    hasAsk.mockReturnValue(true)
    vi.advanceTimersByTime(1_000)
    expect(linesOf(send).at(-1)).toBe('The page goes on once you answer the question above')
    hasAsk.mockReturnValue(false)
    vi.advanceTimersByTime(1_000)
    expect(linesOf(send).at(-1)).toBe('The page is here; reading which files it needs')
    handler.disposed?.()
  })

  it('never goes on showing the files of the load before once the page is loaded again', () => {
    const { handler, send } = open()
    pageActivities.arrived(PAGE)
    file(2, '/a.js')
    pageActivities.ended(PAGE, 2, { status: 200, bytes: 1024 })
    recordLoadProgress(`${CID}.ipfs.orivon`, ORIGIN, 'direct', { startedAt: 10_010, ended: 'loaded', steps: [{ stage: 'page', by: 'IPFS', label: 'Fetching the page', state: 'done', startedMs: 0, endedMs: 40 }], files: { asked: 1, served: 1, failed: 0, bytes: 1024 } })
    vi.advanceTimersByTime(100)
    expect(linesOf(send).at(-1)).toContain('running its code')
    vi.advanceTimersByTime(2_000)
    pageActivities.begin(PAGE, `${ORIGIN}/`, 'checked')
    const again = handler.show?.({ url: `${ORIGIN}/`, startedAt: Date.now(), page: PAGE }) as { steps: LoadSteps }
    expect(again.steps.steps.map((step) => step.label)).toEqual(['Fetching the page', 'Opening the app'])
    handler.disposed?.()
  })
})

describe('the loading screen while a node is starting', () => {
  afterEach(() => { announceNodeStarting('swarm-node', false, SWARM_READS) })

  it('says Orivon is connecting to Swarm over an address that node serves, until it is ready', () => {
    const { handler, send } = rig()
    const lineOf = (): string | undefined => send.mock.calls.map(([event]) => event as { type: string, steps?: LoadSteps }).filter((event) => event.type === 'steps').at(-1)?.steps?.steps.at(-1)?.detail
    const connecting = 'Orivon is connecting to Swarm to fetch this site.'
    handler.show?.({ url: 'https://name.eth/' })
    announceNodeStarting('swarm-node', true, SWARM_READS)
    expect(lineOf()).not.toBe(connecting)
    ADDRESSES.learnSchemes((name) => name === 'name.eth' ? 'bzz' : undefined)
    announceNameSchemeChange()
    expect(send).toHaveBeenCalledWith({ type: 'view', view: expect.objectContaining({ detail: connecting }) })
    expect(lineOf()).toBe(connecting)
    announceNodeStarting('swarm-node', false, SWARM_READS)
    expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: expect.anything() })
    expect(lineOf()).not.toBe(connecting)
  })
})
