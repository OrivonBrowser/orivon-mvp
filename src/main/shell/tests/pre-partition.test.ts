import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path, and an `ipfs://` address is served while the IPFS package's claim is in the address table.
beforeEach(() => { routeDomains('eth'); claimIpfsAndSwarm() })
afterEach(() => { routeNothing(); releaseSchemes() })

// A link or redirect into an address served from the cache moves the tab to that address's
// partition before anything commits; every other navigation is left to run.

const repartitionView = vi.fn()
vi.mock('../tab-parking.js', () => ({ repartitionView }))
const partitionChanged = vi.fn()
const partitionAfterFileBlock = vi.fn()
const appTabFlagGained = vi.fn(() => false)
vi.mock('../tab-partition.js', () => ({ partitionChanged, partitionAfterFileBlock, appTabFlagGained }))
const isNavigationHeld = vi.fn(() => false)
vi.mock('../navigation-hold.js', () => ({ isNavigationHeld }))
const referrerOfInitiator = vi.fn((..._args: unknown[]): { url: string, policy: string } | undefined => undefined)
const startedWithoutBody = vi.fn((..._args: unknown[]) => false)
const submitsForm = vi.fn((..._args: unknown[]) => false)
vi.mock('../initiator-referrer.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../initiator-referrer.js')>(), referrerOfInitiator, startedWithoutBody, submitsForm }))
const formNotSent = vi.fn()
const runsAsWebsite = vi.fn((_origin: string) => true)
vi.mock('../app-session.js', () => ({ runsAsWebsite }))

const { repartitionBeforeCommit, repartitionOnFileBlock } = await import('../pre-partition.js')
const { setSiteRoutes } = await import('../../route/site-routes.js')

function rig (record: Record<string, unknown> = {}, contents: Record<string, unknown> = {}) {
  const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false, getURL: () => 'https://page.example/', ...contents }) as unknown as WebContents & EventEmitter
  const view = {}
  const tab = { view, partition: undefined, isDashboardTab: false, internalPage: null, host: { broker: undefined }, ...record }
  let on = true
  repartitionBeforeCommit(wc, 'tab-1', tab as never, () => on)
  const fire = (name: 'will-navigate' | 'will-redirect', extra: Record<string, unknown> = {}) => {
    const event = { url: 'https://app.eth/', isMainFrame: true, defaultPrevented: false, preventDefault: vi.fn(), ...extra }
    wc.emit(name, event)
    return event
  }
  return { fire, tab, hide: () => { on = false } }
}

beforeEach(() => { formNotSent.mockReset(); submitsForm.mockReset().mockReturnValue(false); setSiteRoutes(undefined); referrerOfInitiator.mockReset().mockReturnValue(undefined); repartitionView.mockReset(); partitionChanged.mockReset(); partitionAfterFileBlock.mockReset(); appTabFlagGained.mockReset().mockReturnValue(false); startedWithoutBody.mockReset().mockReturnValue(false); runsAsWebsite.mockReset().mockReturnValue(true); isNavigationHeld.mockReset().mockReturnValue(false) })

/** The page the navigation started from, which a test of its own names. */
const ANY_PAGE = expect.toSatisfy(() => true)

describe('repartitionBeforeCommit', () => {
  it.each(['will-navigate', 'will-redirect'] as const)('stops a main-frame %s into a cache-served partition and loads it there', async (name) => {
    partitionChanged.mockReturnValue({ to: 'persist:app-1' })
    const { fire } = rig()
    const event = fire(name)
    expect(event.preventDefault).toHaveBeenCalled()
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', 'persist:app-1', false, undefined, true, ANY_PAGE)
  })

  it('names the page that navigated for the load that stands in for its navigation, through a redirect too', async () => {
    partitionChanged.mockReturnValue(undefined)
    const r = rig()
    r.fire('will-navigate', { url: 'https://hop.example/', initiator: { url: 'https://a.eth/page', parent: null } })
    partitionChanged.mockReturnValue({ to: 'persist:app-1' })
    r.fire('will-redirect')
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', 'persist:app-1', false, undefined, true, 'https://a.eth/page')
  })

  describe('the referrer of the navigation it stops', () => {
    const top = { url: 'https://a.eth/page', parent: null }

    it('loads the address with the referrer the initiating page would have sent', async () => {
      partitionChanged.mockReturnValue({ to: 'persist:app-1' })
      referrerOfInitiator.mockReturnValue({ url: 'https://a.eth/page', policy: 'default' })
      rig().fire('will-navigate', { initiator: top })
      await new Promise((resolve) => setImmediate(resolve))
      expect(referrerOfInitiator).toHaveBeenCalledWith(expect.anything(), 'https://a.eth/page', 'https://app.eth/')
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', 'persist:app-1', false, { url: 'https://a.eth/page', policy: 'default' }, true, ANY_PAGE)
    })

    it('works the referrer out after the event, not inside it', () => {
      partitionChanged.mockReturnValue({ to: 'persist:app-1' })
      rig().fire('will-navigate', { initiator: top })
      expect(referrerOfInitiator).not.toHaveBeenCalled()
    })

    it.each([
      ['a frame inside the page', { initiator: { url: 'https://a.eth/frame', parent: {} } }],
      ['no frame', { initiator: null }],
      ['an event that names none', {}]
    ])('asks about no initiating document when %s started it', async (_label, extra) => {
      partitionChanged.mockReturnValue({ to: 'persist:app-1' })
      rig().fire('will-navigate', extra)
      await new Promise((resolve) => setImmediate(resolve))
      expect(referrerOfInitiator).toHaveBeenCalledWith(expect.anything(), undefined, 'https://app.eth/')
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', 'persist:app-1', false, undefined, true, ANY_PAGE)
    })

    it('sends none with a redirect, whose response may have set a policy of its own', async () => {
      partitionChanged.mockReturnValue({ to: 'persist:app-1' })
      rig().fire('will-redirect', { initiator: top })
      await new Promise((resolve) => setImmediate(resolve))
      expect(referrerOfInitiator).toHaveBeenCalledWith(expect.anything(), undefined, 'https://app.eth/')
    })

    it('does not load the address when the tab\'s view was replaced before the turn it moves in', async () => {
      partitionChanged.mockReturnValue({ to: 'persist:app-1' })
      const r = rig()
      r.fire('will-navigate', { initiator: top })
      r.tab.view = {}
      await new Promise((resolve) => setImmediate(resolve))
      expect(repartitionView).not.toHaveBeenCalled()
    })
  })

  it.each(['ipfs://app.eth/', 'ipns://app.eth/'])('stops a link written as %s and loads the address it is served at', async (shown) => {
    partitionChanged.mockReturnValue({ to: 'persist:app-1' })
    const { fire } = rig()
    const event = fire('will-navigate', { url: shown })
    expect(event.preventDefault).toHaveBeenCalled()
    expect(partitionChanged).toHaveBeenCalledWith('https://app.eth/', undefined, undefined)
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', 'persist:app-1', false, undefined, true, ANY_PAGE)
  })

  it('leaves a navigation that stays in the tab\'s partition, or leaves for the open web', () => {
    partitionChanged.mockReturnValue(undefined)
    expect(rig().fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    partitionChanged.mockReturnValue({ to: undefined })
    expect(rig().fire('will-navigate').preventDefault).not.toHaveBeenCalled()
  })

  describe('an app that runs in the session the tab is in, reached by a view built without the app-tab flag', () => {
    const top = { url: 'https://a.eth/page', parent: null }
    const reportedAsGet = (): void => { startedWithoutBody.mockReturnValue(true) }

    it('stops a main-frame navigation the page reported as a plain GET and rebuilds the view in the same session before the app commits', async () => {
      partitionChanged.mockReturnValue(undefined)
      appTabFlagGained.mockReturnValue(true)
      reportedAsGet()
      const { fire } = rig({ partition: 'persist:profile' })
      const event = fire('will-navigate', { initiator: top })
      expect(event.preventDefault).toHaveBeenCalled()
      expect(startedWithoutBody).toHaveBeenCalledWith(expect.anything(), 'https://a.eth/page', 'https://app.eth/')
      await new Promise((resolve) => setImmediate(resolve))
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', 'persist:profile', false, undefined, true, ANY_PAGE)
    })

    it.each([
      ['a form post, which a re-issue would send as a GET without its body', 'will-navigate'],
      ['a redirect, whose method is not visible here', 'will-redirect']
    ] as const)('lets %s run, for the view to be rebuilt once it has committed', (_what, name) => {
      partitionChanged.mockReturnValue(undefined)
      appTabFlagGained.mockReturnValue(true)
      startedWithoutBody.mockReturnValue(false)
      const event = rig({ partition: 'persist:profile' }).fire(name, { initiator: top })
      expect(event.preventDefault).not.toHaveBeenCalled()
      expect(repartitionView).not.toHaveBeenCalled()
    })

    it('lets a navigation run that the page did not report, and one into an app with a partition of its own', () => {
      partitionChanged.mockReturnValue(undefined)
      appTabFlagGained.mockReturnValue(true)
      startedWithoutBody.mockReturnValue(false)
      expect(rig().fire('will-navigate').preventDefault).not.toHaveBeenCalled()
      reportedAsGet()
      runsAsWebsite.mockReturnValue(false)
      expect(rig().fire('will-navigate', { initiator: top }).preventDefault).not.toHaveBeenCalled()
    })

    it('loads the address with the referrer the initiating page would have sent', async () => {
      partitionChanged.mockReturnValue(undefined)
      appTabFlagGained.mockReturnValue(true)
      reportedAsGet()
      referrerOfInitiator.mockReturnValue({ url: 'https://a.eth/page', policy: 'default' })
      rig().fire('will-navigate', { initiator: top })
      await new Promise((resolve) => setImmediate(resolve))
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', undefined, false, { url: 'https://a.eth/page', policy: 'default' }, true, ANY_PAGE)
    })

    it('leaves a view that already carries the flag, and a move to a plain website, to run', () => {
      partitionChanged.mockReturnValue(undefined)
      appTabFlagGained.mockReturnValue(false)
      reportedAsGet()
      expect(rig().fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    })
  })

  describe('a move to the shared session from a session that sends the address differently', () => {
    const differs = (): void => { setSiteRoutes({ profileFor: () => undefined, sentLikeItsOwn: () => false }) }

    it.each(['will-navigate', 'will-redirect'] as const)('stops a main-frame %s and loads the address in the shared session, so its first request is not committed in the direct profile', async (name) => {
      differs()
      partitionChanged.mockReturnValue({ to: undefined })
      const { fire } = rig({ partition: 'persist:direct-profile' })
      const event = fire(name, { url: 'https://news.example/' })
      expect(event.preventDefault).toHaveBeenCalled()
      await new Promise((resolve) => setImmediate(resolve))
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://news.example/', undefined, false, undefined, true, ANY_PAGE)
    })

    it('leaves it to run when the session sends the address as the shared one would', () => {
      setSiteRoutes({ profileFor: () => undefined, sentLikeItsOwn: () => true })
      partitionChanged.mockReturnValue({ to: undefined })
      expect(rig({ partition: 'persist:direct-profile' }).fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    })

    it('does not wait for the session to move a link out of an integration dashboard\'s sealed one, which answers no network', () => {
      setSiteRoutes({ profileFor: () => undefined, sentLikeItsOwn: () => true })
      partitionChanged.mockReturnValue({ to: undefined })
      const { fire } = rig({ partition: 'persist:dashboard-x', isDashboardTab: true, dashboardUrl: 'https://dash.eth/home.html' })
      expect(fire('will-navigate').preventDefault).toHaveBeenCalled()
    })

    it('leaves a tab in a temporary routed session where it is', () => {
      differs()
      partitionChanged.mockReturnValue({ to: undefined })
      expect(rig({ partition: 'orivon-route-tab-abc' }).fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    })
  })

  describe('a tab in the sealed session of an integration dashboard', () => {
    const dashboard = { isDashboardTab: true, dashboardUrl: 'https://dash.eth/home.html', partition: 'persist:dashboard-abc' }

    it.each(['will-navigate', 'will-redirect'] as const)('stops a main-frame %s to a site of the shared session even when that session would send it the same, and loads it there', async (name) => {
      setSiteRoutes({ profileFor: () => undefined, sentLikeItsOwn: () => true })
      partitionChanged.mockReturnValue({ to: undefined })
      const event = rig(dashboard).fire(name, { url: 'https://away.eth/index.html' })
      expect(event.preventDefault).toHaveBeenCalled()
      await new Promise((resolve) => setImmediate(resolve))
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://away.eth/index.html', undefined, false, undefined, true, ANY_PAGE)
    })

    it('moves to the partition of an app the link leads to', async () => {
      partitionChanged.mockReturnValue({ to: 'persist:app-1' })
      expect(rig(dashboard).fire('will-navigate').preventDefault).toHaveBeenCalled()
      await new Promise((resolve) => setImmediate(resolve))
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://app.eth/', 'persist:app-1', false, undefined, true, ANY_PAGE)
    })

    it('leaves a link that stays in the session of the dashboard', () => {
      partitionChanged.mockReturnValue(undefined)
      expect(rig(dashboard).fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    })
  })

  it('ignores a subframe, an already prevented navigation, a held one and a tab that is not showing', () => {
    partitionChanged.mockReturnValue({ to: 'persist:app-1' })
    const r = rig()
    expect(r.fire('will-navigate', { isMainFrame: false }).preventDefault).not.toHaveBeenCalled()
    expect(r.fire('will-navigate', { defaultPrevented: true }).preventDefault).not.toHaveBeenCalled()
    isNavigationHeld.mockReturnValue(true)
    expect(r.fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    isNavigationHeld.mockReturnValue(false)
    r.hide()
    expect(r.fire('will-navigate').preventDefault).not.toHaveBeenCalled()
  })

  it('leaves the dashboard and an internal page alone', () => {
    partitionChanged.mockReturnValue({ to: 'persist:app-1' })
    expect(rig({ isDashboardTab: true }).fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    expect(rig({ internalPage: 'settings' }).fire('will-navigate').preventDefault).not.toHaveBeenCalled()
  })

  it('moves the new-tab page for a redirect, which is its typed address\'s own first request: `ipfs://<cid>` redirects from the scheme\'s endpoint to the CID\'s origin, whose entry may keep it off the shared session', async () => {
    partitionChanged.mockReturnValue({ to: 'persist:direct-profile' })
    const event = rig({ isDashboardTab: true }).fire('will-redirect', { url: 'https://cid.ipfs.orivon/' })
    expect(event.preventDefault).toHaveBeenCalled()
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://cid.ipfs.orivon/', 'persist:direct-profile', false, undefined, true, ANY_PAGE)
  })

  describe('a tab with a tunnel choice', () => {
    it('asks for the move with the tab\'s choice, so a link or redirect into a website without an entry still lands in the tunnel\'s profile', async () => {
      partitionChanged.mockReturnValue({ to: 'persist:proxy-profile' })
      const { fire } = rig({ partition: 'persist:proxy-profile', tunnelChoice: 'socks5' })
      fire('will-navigate', { url: 'https://nowhere.example/' })
      expect(partitionChanged).toHaveBeenCalledWith('https://nowhere.example/', 'persist:proxy-profile', 'socks5')
    })

    it('does not leave the new-tab page alone: its first address is a first request, and is moved before it commits', async () => {
      partitionChanged.mockReturnValue({ to: 'persist:tunnel-profile' })
      const { fire } = rig({ isDashboardTab: true, tunnelChoice: 'nym' })
      const event = fire('will-navigate', { url: 'https://news.example/' })
      expect(event.preventDefault).toHaveBeenCalled()
      await new Promise((resolve) => setImmediate(resolve))
      expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), 'https://news.example/', 'persist:tunnel-profile', false, undefined, true, ANY_PAGE)
    })

    it('still leaves an internal page alone', () => {
      partitionChanged.mockReturnValue({ to: 'persist:tunnel-profile' })
      expect(rig({ internalPage: 'settings', tunnelChoice: 'nym' }).fire('will-navigate').preventDefault).not.toHaveBeenCalled()
    })
  })

  it('does not load the address when the tab\'s view was replaced before the turn ended', async () => {
    partitionChanged.mockReturnValue({ to: 'persist:app-1' })
    const r = rig()
    r.fire('will-navigate')
    r.tab.view = {}
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).not.toHaveBeenCalled()
  })
})

describe('repartitionOnFileBlock', () => {
  const FILE = 'file:///home/u/app/index.html'

  function blockRig (record: Record<string, unknown> = {}) {
    const wc = Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as WebContents & EventEmitter
    const tab = { view: {}, partition: 'persist:orivon-local-files', isDashboardTab: false, internalPage: null, ...record }
    let on = true
    repartitionOnFileBlock(wc, 'tab-1', tab as never, () => on)
    return { fail: (code = -20, url = FILE, isMainFrame = true) => wc.emit('did-fail-load', {}, code, 'blocked', url, isMainFrame), hide: () => { on = false }, tab }
  }

  it('moves the tab to the session the file belongs in, after the event, and loads it there', async () => {
    partitionAfterFileBlock.mockReturnValue({ to: 'persist:local-abc' })
    const { fail } = blockRig()

    fail()
    expect(repartitionView).not.toHaveBeenCalled()
    await new Promise((resolve) => setImmediate(resolve))

    expect(partitionAfterFileBlock).toHaveBeenCalledWith(FILE, -20, true, 'persist:orivon-local-files')
    expect(repartitionView).toHaveBeenCalledWith('tab-1', expect.anything(), FILE, 'persist:local-abc')
  })

  it('does nothing when the rule says the tab is where the file belongs', async () => {
    partitionAfterFileBlock.mockReturnValue(undefined)
    blockRig().fail()
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).not.toHaveBeenCalled()
  })

  it('leaves a tab that is not showing, the dashboard and an internal page alone', async () => {
    partitionAfterFileBlock.mockReturnValue({ to: 'persist:local-abc' })
    const hidden = blockRig()
    hidden.hide()
    hidden.fail()
    blockRig({ isDashboardTab: true }).fail()
    blockRig({ internalPage: 'settings' }).fail()
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).not.toHaveBeenCalled()
  })

  it('does not load the file when the tab\'s view was replaced before the turn ended', async () => {
    partitionAfterFileBlock.mockReturnValue({ to: 'persist:local-abc' })
    const r = blockRig()
    r.fail()
    r.tab.view = {}
    await new Promise((resolve) => setImmediate(resolve))
    expect(repartitionView).not.toHaveBeenCalled()
  })
})

describe('a posted form that cannot go with the tab to its new session', () => {
  const posted = (): ReturnType<typeof rig> => { submitsForm.mockReturnValue(true); return rig({ host: { broker: undefined, formNotSent } }) }

  it.each([['into another session', 'persist:app-1'], ['back to the shared one', undefined]])('is said to the person, on a move %s', (_name, to) => {
    partitionChanged.mockReturnValue({ to })
    posted().fire('will-navigate')
    expect(formNotSent).toHaveBeenCalledOnce()
  })

  it('is not said of a form that stays in its session, a plain link, or a redirect', () => {
    partitionChanged.mockReturnValue(undefined)
    posted().fire('will-navigate')
    partitionChanged.mockReturnValue({ to: 'persist:app-1' })
    posted().fire('will-redirect')
    submitsForm.mockReturnValue(false)
    rig({ host: { broker: undefined, formNotSent } }).fire('will-navigate')
    expect(formNotSent).not.toHaveBeenCalled()
  })

  it('is not said of a tab held in its session, whose form goes to a shared address from where it is', () => {
    partitionChanged.mockReturnValue({ to: undefined })
    submitsForm.mockReturnValue(true)
    const partition = 'persist:app-routed'
    const held = rig({ partition, heldRoute: { origin: 'https://app.example', partition }, host: { broker: undefined, formNotSent } })
    held.fire('will-navigate')
    expect(formNotSent).not.toHaveBeenCalled()
  })

  it('is not said of a popup that keeps its opener, which goes to a shared address in the session it is in', () => {
    partitionChanged.mockReturnValue({ to: undefined })
    submitsForm.mockReturnValue(true)
    const popup = rig({ partition: 'persist:app-1', host: { broker: undefined, formNotSent } }, { opener: { url: 'https://app.example/' } })
    popup.fire('will-navigate')
    expect(formNotSent).not.toHaveBeenCalled()
  })
})
