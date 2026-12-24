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
import { KEPT_AFTER_END_MS, recordLoadProgress } from '../load-progress-store.js'
import { pageActivities } from '../page-activity.js'
import { loadingScreenOverlay, REOPENED_WITHIN_MS } from '../loading-screen-overlay.js'

const { slotClosed, hasAsk } = vi.hoisted(() => ({ slotClosed: vi.fn(), hasAsk: vi.fn(() => false) }))
vi.mock('../../overlays/tab-slots.js', () => ({ slotClosed, hasAsk }))

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

/** A cover that has nothing of the load to draw but what goes on now: the page is being opened. */
const OPENING = { steps: { ended: 'loaded', steps: [expect.objectContaining({ by: 'Orivon', label: 'Opening the page', state: 'running' })] } }

/** `front` is the tab the window shows: a cover is only ever shown over the tab in front. */
function rig (): { handler: ReturnType<typeof loadingScreenOverlay.attach>, close: ReturnType<typeof vi.fn>, send: ReturnType<typeof vi.fn>, window: unknown, front: { id: string | null } } {
  const close = vi.fn()
  const send = vi.fn()
  const front: { id: string | null } = { id: 'tab-1' }
  const window = { tabs: { getState: () => ({ activeTabId: front.id }) } }
  return { handler: loadingScreenOverlay.attach({ window, close, send } as unknown as OverlayWindow), close, send, window, front }
}

/** Teaches the shared address module which scheme each name lives under, and tells whoever listens. */
function learn (known: Record<string, string>): void {
  ADDRESSES.learnSchemes((name) => known[name])
  announceNameSchemeChange()
}

/** The claims of `ipfs://` and `ipns://` the IPFS package's reader makes and the one of `bzz://` the Swarm package's makes, with the words their declarations give the loading screen: the schemes are served while they are claimed. */
const withWords = (claims: readonly SchemeClaim[], words: { readonly title: string, readonly detail?: string } | undefined): SchemeClaim[] =>
  claims.map((claim) => ({ ...claim, ...(words === undefined ? {} : { loadingScreen: words }) }))
const CLAIMS = [...withWords(ipfsClaims(), IPFS_DECLARATION.loadingScreen), ...withWords(swarmClaims(false), SWARM_PROTOCOL_DECLARATION.loadingScreen)]

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth'); ADDRESSES.claimSchemes(CLAIMS) })
afterEach(() => { ADDRESSES.learnSchemes(() => undefined); ADDRESSES.claimSchemes([]); routeNothing() })

describe('the loading-screen overlay', () => {
  it('is a cover over the page area that never takes focus and only a tab switch closes', () => {
    expect(loadingScreenOverlay).toMatchObject({
      name: 'loading-screen', placement: { kind: 'pane' }, surface: 'page', focus: 'never', layer: 'cover', keep: 'warm',
      closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false }
    })
  })

  it('says what the protocol says and the address as the person reads it', () => {
    const { handler, close } = rig()
    expect(handler.show?.({ url: `https://${CID}.ipfs.orivon/docs/` })).toEqual({
      title: 'Loading from IPFS',
      detail: 'Every block is checked against its content address before it is shown.',
      address: `ipfs://${CID}/docs/`,
      busy: true,
      by: 'IPFS',
      steps: expect.objectContaining(OPENING.steps)
    })
    expect(close).not.toHaveBeenCalled()
  })

  it('words the load of a scheme an integration serves under its name, with its own words or a plain Loading', () => {
    const { handler } = rig()
    ADDRESSES.claimSchemes([
      ...CLAIMS,
      { scheme: 'mynet', followsNames: false, loadingScreen: { title: 'Reading a contract', detail: 'Asking the chain' }, by: { row: 'pmynet', name: 'My network' } },
      { scheme: 'bare', followsNames: false, by: { row: 'pbare', name: 'Bare' } }
    ])
    try {
      expect(handler.show?.({ url: 'https://hello.mynet.orivon/page' })).toEqual({ title: 'Reading a contract', detail: 'Asking the chain', address: 'mynet://hello/page', busy: true, by: 'My network', steps: expect.objectContaining(OPENING.steps) })
      expect(handler.show?.({ url: 'https://mynet.orivon/Hello/page' })).toMatchObject({ address: 'mynet://Hello/page', by: 'My network' })
      expect(handler.show?.({ url: 'https://hello.bare.orivon/' })).toEqual({ title: 'Loading', detail: '', address: 'bare://hello/', busy: true, by: 'Bare', steps: expect.objectContaining(OPENING.steps) })
      expect(handler.show?.({ url: `https://${CID}.ipfs.orivon/` })).toMatchObject({ title: 'Loading from IPFS', by: 'IPFS' })
    } finally {
      ADDRESSES.claimSchemes(CLAIMS)
    }
  })

  it('cuts a long address', () => {
    const { handler } = rig()
    const view = handler.show?.({ url: `https://${CID}.ipfs.orivon/${'x'.repeat(1000)}` }) as { address: string }
    expect(view.address).toHaveLength(200)
  })

  it('closes and shows nothing for a payload that is not exactly one address string', () => {
    const { handler, close } = rig()
    const good = `https://${CID}.ipfs.orivon/`
    const payloads = [undefined, null, 'str', 7, [], {}, { url: 7 }, { url: good, extra: 1 }, { url: good + 'x'.repeat(5000) }, { url: good, startedAt: '10' }, { url: good, startedAt: Number.NaN }, { url: good, startedAt: -1 }, { url: good, route: 'tor' }, { url: good, route: 7 }, { url: good, route: undefined }, { url: good, startedAt: Infinity }, { url: good, page: -1 }, { url: good, page: 1.5 }, { url: good, page: '1' }, { url: good, startedAt: 1, extra: 1 }]
    for (const payload of payloads) {
      expect(handler.show?.(payload), JSON.stringify(payload)).toBeUndefined()
    }
    expect(close).toHaveBeenCalledTimes(payloads.length)
  })

  it('takes the time the navigation started beside the address', () => {
    const { handler, close } = rig()
    expect(handler.show?.({ url: `https://${CID}.ipfs.orivon/`, startedAt: 1_700_000_000_000 })).toMatchObject({ title: 'Loading from IPFS' })
    expect(close).not.toHaveBeenCalled()
  })

  it('says what the caller says for an address no protocol has a screen for, and whether anything is still moving', () => {
    const { handler, close } = rig()
    const url = 'https://example.com/app'
    expect(handler.show?.({ url, text: { title: 'Setting up Ledger', detail: 'Checking its files.', busy: true } })).toEqual({
      title: 'Setting up Ledger', detail: 'Checking its files.', address: url, busy: true
    })
    expect(handler.show?.({ url, text: { title: 'Ledger was not opened', detail: '', busy: false } })).toMatchObject({ busy: false })
    expect(close).not.toHaveBeenCalled()
  })

  it('closes for explicit text that is not exactly a title, a detail and a flag, or is too long', () => {
    const { handler, close } = rig()
    const url = 'https://example.com/app'
    const bad = [{ title: 1, detail: '', busy: true }, { title: 't', busy: true }, { title: 't', detail: '', busy: 'yes' }, { title: 't', detail: '', busy: true, extra: 1 }, { title: 't'.repeat(500), detail: '', busy: true }, { title: 't', detail: 'd'.repeat(2000), busy: true }, null, 'x']
    for (const text of bad) expect(handler.show?.({ url, text }), JSON.stringify(text)).toBeUndefined()
    expect(close).toHaveBeenCalledTimes(bad.length)
  })

  it('closes and shows nothing for an address no protocol words a screen for', () => {
    const { handler, close } = rig()
    expect(handler.show?.({ url: 'https://example.com/' })).toBeUndefined()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('takes no command and tells the slot when it closes', () => {
    const { handler, window } = rig()
    expect(handler.request({ type: 'anything' })).toBeUndefined()
    handler.closed?.('tab-switch')
    expect(slotClosed).toHaveBeenCalledWith(window, 'loading-screen', 'tab-switch')
  })

  describe('for a .eth name', () => {
    it('words the screen neutrally and shows the plain origin until a network is learned for the name', () => {
      const { handler } = rig()
      expect(handler.show?.({ url: 'https://name.eth/docs/' })).toMatchObject({ title: 'Loading', address: 'name.eth/docs/' })
    })

    it('words the screen for the learned network and shows the address under its scheme', () => {
      learn({ 'name.eth': 'bzz' })
      const { handler } = rig()
      expect(handler.show?.({ url: 'https://name.eth/docs/' })).toMatchObject({ title: 'Loading from Swarm', address: 'bzz://name.eth/docs/' })
    })

    it('words the screen again, title and address, when a network is learned while it shows', () => {
      const { handler, send } = rig()
      handler.show?.({ url: 'https://name.eth/docs/' })
      expect(send).not.toHaveBeenCalled()
      learn({ 'name.eth': 'bzz' })
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenLastCalledWith({ type: 'view', view: expect.objectContaining({ title: 'Loading from Swarm', address: 'bzz://name.eth/docs/', busy: true }) })
      learn({ 'name.eth': 'ipfs' })
      expect(send).toHaveBeenLastCalledWith({ type: 'view', view: expect.objectContaining({ title: 'Loading from IPFS', address: 'ipfs://name.eth/docs/' }) })
    })

    it('keeps the words a caller brought, and redraws only the address, when a network is learned', () => {
      const { handler, send } = rig()
      const text = { title: 'Setting up Ledger', detail: 'Checking its files.', busy: false }
      handler.show?.({ url: 'https://name.eth/', text })
      learn({ 'name.eth': 'bzz' })
      expect(send).toHaveBeenLastCalledWith({ type: 'view', view: { ...text, address: 'bzz://name.eth/' } })
    })

    it('words again whatever address was shown last, and stops listening once it closes', () => {
      const { handler, send } = rig()
      handler.show?.({ url: 'https://one.eth/' })
      handler.show?.({ url: 'https://two.eth/' })
      learn({ 'one.eth': 'bzz', 'two.eth': 'ipfs' })
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenLastCalledWith({ type: 'view', view: expect.objectContaining({ address: 'ipfs://two.eth/' }) })
      handler.closed?.('tab-switch')
      learn({ 'two.eth': 'bzz' })
      expect(send.mock.calls.slice(1)).toEqual([[{ type: 'stop' }]])
    })

    it('says nothing when it was refused, or is disposed', () => {
      const { handler, send } = rig()
      handler.show?.({ url: 'https://example.com/' })
      handler.show?.({ url: 'https://name.eth/' })
      handler.disposed?.()
      learn({ 'name.eth': 'bzz' })
      expect(send).not.toHaveBeenCalled()
    })
  })

  describe('following the steps of the load', () => {
    beforeEach(() => { vi.useFakeTimers() })
    afterEach(() => { vi.useRealTimers() })

    /** A show, and the turn after it in which a report may be sent. */
    const showing = (handler: ReturnType<typeof rig>['handler'], payload: unknown): unknown => {
      const view = handler.show?.(payload)
      vi.advanceTimersByTime(0)
      return view
    }
    const labelOf = (n: number): string => `bafyfollow${String(n)}`
    const hostOf = (n: number): string => `${labelOf(n)}.ipfs.orivon`
    const urlOf = (n: number, path = '/docs/'): string => `https://${hostOf(n)}${path}`
    const steps = (startedAt: number, over: Partial<LoadSteps> = {}): LoadSteps => ({
      startedAt,
      steps: [{ stage: 'name', by: 'Orivon', label: 'Reading the address', state: 'done', startedMs: 0, endedMs: 5 }, { stage: 'content', by: "Orivon's IPFS node", label: 'Loading the content', state: 'running', startedMs: 5 }],
      ...over
    })

    it('tells its page it stopped when the cover closes, so a view kept hidden does not go on counting, and tells it nothing once disposed', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(16) })
      handler.closed?.('tab-switch')
      expect(send).toHaveBeenLastCalledWith({ type: 'stop' })
      expect(send).toHaveBeenCalledTimes(1)
      const other = rig()
      showing(other.handler, { url: urlOf(17) })
      other.handler.disposed?.()
      expect(other.send).not.toHaveBeenCalled()
    })

    it('says the page is being opened before the verifier host has said anything, then sends each report of the load of the address it shows', () => {
      const { handler, send } = rig()
      expect(showing(handler, { url: urlOf(1) })).toMatchObject(OPENING)
      recordLoadProgress(hostOf(1), `https://${hostOf(1)}`, 'direct', steps(1000))
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(1000) })
      recordLoadProgress(hostOf(1), `https://${hostOf(1)}`, 'direct', steps(1000, { steps: [] }))
      expect(send).toHaveBeenCalledTimes(2)
    })

    it('sends what the store holds once the show is out, so a warm page has no steps of an earlier load before it', async () => {
      recordLoadProgress(hostOf(2), `https://${hostOf(2)}`, 'direct', steps(2000))
      const { handler, send } = rig()
      expect(showing(handler, { url: urlOf(2) })).toMatchObject({ title: 'Loading from IPFS' })
      expect(send).not.toHaveBeenCalled()
      await Promise.resolve()
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(2000) })
    })

    it('keeps the one subscription when the same load is shown again, and moves to the host of a newer navigation', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(3, '/') })
      showing(handler, { url: urlOf(3, '/other.html') })
      recordLoadProgress(hostOf(3), `https://${hostOf(3)}`, 'direct', steps(3000))
      expect(send).toHaveBeenCalledTimes(1)
      showing(handler, { url: urlOf(4) })
      recordLoadProgress(hostOf(3), `https://${hostOf(3)}`, 'direct', steps(3001))
      expect(send).toHaveBeenCalledTimes(1)
      recordLoadProgress(hostOf(4), `https://${hostOf(4)}`, 'direct', steps(4000))
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(4000) })
    })

    it('drops the steps of the load it left, so a newer navigation never shows the older one', async () => {
      recordLoadProgress(hostOf(5), `https://${hostOf(5)}`, 'direct', steps(5000))
      const { handler, send } = rig()
      showing(handler, { url: urlOf(5) })
      await Promise.resolve()
      expect(send).toHaveBeenCalledTimes(1)
      expect(showing(handler, { url: urlOf(6) })).toMatchObject(OPENING)
      await Promise.resolve()
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('listens for the route of the tab it covers: the same name opened over another route is another load', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(16), route: 'nym' })
      recordLoadProgress(hostOf(16), `https://${hostOf(16)}`, 'direct', steps(16_000))
      expect(send).not.toHaveBeenCalled()
      recordLoadProgress(hostOf(16), `https://${hostOf(16)}`, 'socks5', steps(16_000))
      expect(send).not.toHaveBeenCalled()
      recordLoadProgress(hostOf(16), `https://${hostOf(16)}`, 'nym', steps(16_000))
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('follows the direct route when the ask names none', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(17) })
      recordLoadProgress(hostOf(17), `https://${hostOf(17)}`, 'nym', steps(17_000))
      expect(send).not.toHaveBeenCalled()
      recordLoadProgress(hostOf(17), `https://${hostOf(17)}`, 'direct', steps(17_000))
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('treats the same address shown again over another route as another load', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(18), startedAt: 1, route: 'direct' })
      recordLoadProgress(hostOf(18), `https://${hostOf(18)}`, 'direct', steps(18_000))
      expect(send).toHaveBeenCalledTimes(1)
      showing(handler, { url: urlOf(18), startedAt: 1, route: 'nym' })
      recordLoadProgress(hostOf(18), `https://${hostOf(18)}`, 'direct', steps(18_001))
      expect(send).toHaveBeenCalledTimes(1)
      recordLoadProgress(hostOf(18), `https://${hostOf(18)}`, 'nym', steps(18_002))
      expect(send).toHaveBeenCalledTimes(2)
    })

    it('listens for the partition of the page it loads: the same name opened by another page is another load', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(7) })
      recordLoadProgress(hostOf(7), 'https://other.example', 'direct', steps(7000))
      expect(send).not.toHaveBeenCalled()
    })

    it('stops listening once it closes or is disposed, and never listens for words a caller brought', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(8) })
      handler.closed?.('tab-switch')
      recordLoadProgress(hostOf(8), `https://${hostOf(8)}`, 'direct', steps(8000))
      showing(handler, { url: urlOf(9) })
      handler.disposed?.()
      recordLoadProgress(hostOf(9), `https://${hostOf(9)}`, 'direct', steps(9000))
      showing(handler, { url: urlOf(10), text: { title: 'Setting up Ledger', detail: '', busy: true } })
      recordLoadProgress(hostOf(10), `https://${hostOf(10)}`, 'direct', steps(10_000))
      expect(send.mock.calls).toEqual([[{ type: 'stop' }]])
    })

    it('ignores a load that ended before the navigation it covers, and takes the first that started with it', async () => {
      recordLoadProgress(hostOf(13), `https://${hostOf(13)}`, 'direct', steps(9000, { ended: 'loaded' }))
      const { handler, send } = rig()
      expect(showing(handler, { url: urlOf(13), startedAt: 10_000 })).toMatchObject(OPENING)
      await Promise.resolve()
      expect(send).not.toHaveBeenCalled()
      recordLoadProgress(hostOf(13), `https://${hostOf(13)}`, 'direct', steps(10_000))
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(10_000) })
    })

    it('follows a load still running that began before the navigation, since the document is served from it, and its end', async () => {
      recordLoadProgress(hostOf(19), `https://${hostOf(19)}`, 'direct', steps(9000))
      const { handler, send } = rig()
      expect(showing(handler, { url: urlOf(19), startedAt: 10_000 })).toMatchObject(OPENING)
      await Promise.resolve()
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(9000) })
      recordLoadProgress(hostOf(19), `https://${hostOf(19)}`, 'direct', steps(9000, { ended: 'loaded' }))
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: expect.objectContaining({ ended: 'loaded', steps: expect.arrayContaining([expect.objectContaining({ label: 'Reading the page' })]) }) })
    })

    it('keeps the steps on screen when the same address is shown for a newer navigation while its load goes, and follows that load to its end', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(14), startedAt: 1000 })
      recordLoadProgress(hostOf(14), `https://${hostOf(14)}`, 'direct', steps(1100))
      expect(send).toHaveBeenCalledTimes(1)
      expect(showing(handler, { url: urlOf(14), startedAt: 5000 })).toMatchObject({ steps: steps(1100) })
      expect(send).toHaveBeenCalledTimes(1)
      recordLoadProgress(hostOf(14), `https://${hostOf(14)}`, 'direct', steps(1100, { ended: 'loaded' }))
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: expect.objectContaining({ startedAt: 1100, ended: 'loaded' }) })
    })

    it('keeps the steps of a load that ended on screen when the same address is shown for a newer navigation, until that navigation\'s load reports', async () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(20), startedAt: 1000 })
      recordLoadProgress(hostOf(20), `https://${hostOf(20)}`, 'direct', steps(1500, { ended: 'loaded' }))
      expect(send).toHaveBeenCalledTimes(1)
      expect(showing(handler, { url: urlOf(20), startedAt: 5000 })).toMatchObject({ steps: expect.objectContaining({ startedAt: 1500, ended: 'loaded' }) })
      await Promise.resolve()
      expect(send).toHaveBeenCalledTimes(1)
      recordLoadProgress(hostOf(20), `https://${hostOf(20)}`, 'direct', steps(5100))
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(5100) })
    })

    it('keeps the steps on screen across the endpoint a typed address leaves from, which reads as the same site', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(23), startedAt: 1000 })
      recordLoadProgress(hostOf(23), `https://${hostOf(23)}`, 'direct', steps(1100))
      expect(send).toHaveBeenCalledTimes(1)
      expect(showing(handler, { url: `https://ipfs.orivon/${labelOf(23)}/`, startedAt: 5000 })).toMatchObject({ address: `ipfs://${labelOf(23)}/`, steps: steps(1100) })
      expect(showing(handler, { url: urlOf(23, '/'), startedAt: 5000 })).toMatchObject({ steps: steps(1100) })
      recordLoadProgress(hostOf(23), `https://${hostOf(23)}`, 'direct', steps(5100))
      expect(send).toHaveBeenCalledTimes(2)
      expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(5100) })
    })

    it('does not keep the steps across the endpoint for another site, or over another route', () => {
      const { handler } = rig()
      showing(handler, { url: urlOf(25), startedAt: 1000 })
      recordLoadProgress(hostOf(25), `https://${hostOf(25)}`, 'direct', steps(1100))
      expect(showing(handler, { url: `https://ipfs.orivon/${labelOf(26)}/`, startedAt: 5000 })).toMatchObject(OPENING)
      showing(handler, { url: urlOf(25), startedAt: 6000 })
      recordLoadProgress(hostOf(25), `https://${hostOf(25)}`, 'direct', steps(6100))
      expect(showing(handler, { url: `https://ipfs.orivon/${labelOf(25)}/`, startedAt: 7000, route: 'nym' })).toMatchObject(OPENING)
    })

    it('does not show the failed end of the load it followed once a newer navigation covers: that load was aborted', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(24), startedAt: 1000 })
      recordLoadProgress(hostOf(24), `https://${hostOf(24)}`, 'direct', steps(1100))
      showing(handler, { url: urlOf(24), startedAt: 5000 })
      recordLoadProgress(hostOf(24), `https://${hostOf(24)}`, 'direct', steps(1100, { ended: 'failed' }))
      expect(send).toHaveBeenCalledTimes(1)
      recordLoadProgress(hostOf(24), `https://${hostOf(24)}`, 'direct', steps(5100))
      expect(send).toHaveBeenCalledTimes(2)
    })

    it('shows no steps again for a newer navigation when none had been told, and takes the load that started with it', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(21), startedAt: 1000 })
      expect(showing(handler, { url: urlOf(21), startedAt: 5000 })).toMatchObject(OPENING)
      recordLoadProgress(hostOf(21), `https://${hostOf(21)}`, 'direct', steps(5100))
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('never takes the steps of an earlier load as its own once the cover closed for longer than the window: the next cover starts from the page being opened', async () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(22), startedAt: 1000 })
      recordLoadProgress(hostOf(22), `https://${hostOf(22)}`, 'direct', steps(1100, { ended: 'loaded' }))
      handler.closed?.('tab-switch')
      vi.advanceTimersByTime(REOPENED_WITHIN_MS)
      expect(showing(handler, { url: urlOf(22), startedAt: 5000 })).toMatchObject(OPENING)
      await Promise.resolve()
      expect(send.mock.calls.filter(([event]) => (event as { type: string }).type === 'steps')).toHaveLength(1)
    })

    describe('a cover shown again after it closed', () => {
      const stepsToldBy = (send: ReturnType<typeof rig>['send']): number[] =>
        send.mock.calls.map(([event]) => event as { type: string, steps?: LoadSteps }).filter((event) => event.type === 'steps').map((event) => event.steps!.startedAt)
      /** A cover over `url` that drew the steps of a load that ended well, and closed. */
      const drewAndClosed = (handler: ReturnType<typeof rig>['handler'], n: number): void => {
        showing(handler, { url: urlOf(n), startedAt: 1000 })
        recordLoadProgress(hostOf(n), `https://${hostOf(n)}`, 'direct', steps(1100, { ended: 'loaded' }))
        handler.closed?.('request')
      }

      it('starts from the steps it drew, at once, when it is for the same tab, site and route within the window, and follows the new load', async () => {
        const { handler, send } = rig()
        drewAndClosed(handler, 30)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS - 1)
        expect(showing(handler, { url: urlOf(30), startedAt: 5000 })).toMatchObject({ steps: expect.objectContaining({ startedAt: 1100, ended: 'loaded' }) })
        await Promise.resolve()
        recordLoadProgress(hostOf(30), `https://${hostOf(30)}`, 'direct', steps(5100))
        expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(5100) })
      })

      it('keeps the steps across the endpoint a typed address leaves from, which reads as the same site', () => {
        const { handler } = rig()
        drewAndClosed(handler, 31)
        expect(showing(handler, { url: `https://ipfs.orivon/${labelOf(31)}/`, startedAt: 5000 })).toMatchObject({ address: `ipfs://${labelOf(31)}/`, steps: expect.objectContaining({ startedAt: 1100 }) })
      })

      it('starts from the page being opened past the window, and drops what it kept then', () => {
        const { handler } = rig()
        drewAndClosed(handler, 32)
        expect(vi.getTimerCount()).toBe(1)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS)
        expect(vi.getTimerCount()).toBe(0)
        expect(showing(handler, { url: urlOf(32), startedAt: 5000 })).toMatchObject(OPENING)
      })

      it('starts from the page being opened for another site, and uses up what was kept', () => {
        const { handler } = rig()
        drewAndClosed(handler, 33)
        expect(showing(handler, { url: urlOf(34), startedAt: 5000 })).toMatchObject(OPENING)
        handler.closed?.('request')
        expect(showing(handler, { url: urlOf(33), startedAt: 6000 })).toMatchObject(OPENING)
      })

      it('starts from the page being opened for another route', () => {
        const { handler } = rig()
        drewAndClosed(handler, 40)
        expect(showing(handler, { url: urlOf(40), startedAt: 5000, route: 'nym' })).toMatchObject(OPENING)
      })

      it('starts from the page being opened for words a caller brought, and leaves what was kept for the cover that follows', () => {
        const { handler } = rig()
        drewAndClosed(handler, 41)
        expect(showing(handler, { url: urlOf(41), text: { title: 'Setting up', detail: '', busy: true }, startedAt: 5000 })).not.toHaveProperty('steps')
        handler.closed?.('request')
        expect(showing(handler, { url: urlOf(41), startedAt: 6000 })).toMatchObject({ steps: expect.objectContaining({ startedAt: 1100 }) })
      })

      it('keeps one entry for each tab: another tab starts from the page being opened and leaves the first tab\'s steps for it', () => {
        const { handler, front } = rig()
        drewAndClosed(handler, 35)
        front.id = 'tab-2'
        expect(showing(handler, { url: urlOf(35), startedAt: 5000 })).toMatchObject(OPENING)
        handler.closed?.('tab-switch')
        expect(vi.getTimerCount()).toBe(1)
        drewAndClosed(handler, 36)
        expect(vi.getTimerCount()).toBe(2)
        drewAndClosed(handler, 42)
        expect(vi.getTimerCount()).toBe(2)
        front.id = 'tab-1'
        expect(showing(handler, { url: urlOf(35), startedAt: 6000 })).toMatchObject({ steps: expect.objectContaining({ startedAt: 1100 }) })
        expect(vi.getTimerCount()).toBe(1)
      })

      it('keeps nothing of a cover that drew no steps, or of one with words, or for a window with no tab in front', () => {
        const { handler, front } = rig()
        showing(handler, { url: urlOf(37), startedAt: 1000 })
        handler.closed?.('request')
        showing(handler, { url: urlOf(37), text: { title: 'Setting up', detail: '', busy: true }, startedAt: 2000 })
        handler.closed?.('request')
        front.id = null
        drewAndClosed(handler, 37)
        expect(vi.getTimerCount()).toBe(0)
      })

      it('lets go of everything it kept when the overlay is disposed', () => {
        const { handler } = rig()
        drewAndClosed(handler, 38)
        handler.disposed?.()
        expect(vi.getTimerCount()).toBe(0)
      })

      it('never takes an earlier visit\'s ended load for the new navigation\'s own: only the load it showed is told again', async () => {
        const { handler, send } = rig()
        drewAndClosed(handler, 39)
        recordLoadProgress(hostOf(39), `https://${hostOf(39)}`, 'direct', steps(2000, { ended: 'loaded' }))
        expect(showing(handler, { url: urlOf(39), startedAt: 5000 })).toMatchObject({ steps: expect.objectContaining({ startedAt: 1100 }) })
        await Promise.resolve()
        expect(stepsToldBy(send)).not.toContain(2000)
        recordLoadProgress(hostOf(39), `https://${hostOf(39)}`, 'direct', steps(5100))
        expect(stepsToldBy(send).at(-1)).toBe(5100)
      })
    })

    describe('a cover with words that replaces one still up with steps', () => {
      const words = { title: 'Setting up', detail: '', busy: true }
      const stepsToldBy = (send: ReturnType<typeof rig>['send']): number[] =>
        send.mock.calls.map(([event]) => event as { type: string, steps?: LoadSteps }).filter((event) => event.type === 'steps').map((event) => event.steps!.startedAt)
      /** A cover over `url` that drew the steps of a load that ended well, and the words of a sheet shown over it while it is still up. */
      const drewAndWordedOver = (handler: ReturnType<typeof rig>['handler'], n: number): void => {
        showing(handler, { url: urlOf(n), startedAt: 1000 })
        recordLoadProgress(hostOf(n), `https://${hostOf(n)}`, 'direct', steps(1100, { ended: 'loaded' }))
        expect(showing(handler, { url: urlOf(n), text: words })).not.toHaveProperty('steps')
      }
      const parked = { steps: expect.objectContaining({ startedAt: 1100, ended: 'loaded' }) }

      it('parks the steps with no clock while the words are up, and the cover without words after their close starts from them at once and follows the new load', async () => {
        const { handler, send } = rig()
        drewAndWordedOver(handler, 50)
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS * 12)
        handler.closed?.('request')
        expect(vi.getTimerCount()).toBe(1)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS - 1)
        expect(showing(handler, { url: urlOf(50), startedAt: 5000 })).toMatchObject(parked)
        expect(vi.getTimerCount()).toBe(0)
        await Promise.resolve()
        recordLoadProgress(hostOf(50), `https://${hostOf(50)}`, 'direct', steps(5100))
        expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(5100) })
      })

      it('starts the cover without words that replaces the words while they are up from the parked steps, however long they were up', async () => {
        const { handler, send } = rig()
        drewAndWordedOver(handler, 51)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS * 12)
        expect(showing(handler, { url: urlOf(51), startedAt: 5000 })).toMatchObject(parked)
        expect(vi.getTimerCount()).toBe(0)
        await Promise.resolve()
        recordLoadProgress(hostOf(51), `https://${hostOf(51)}`, 'direct', steps(5100))
        expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: steps(5100) })
      })

      it('keeps the steps through words replaced by other words, and counts the window from the close of the last', () => {
        const { handler } = rig()
        drewAndWordedOver(handler, 52)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS * 3)
        showing(handler, { url: urlOf(52), text: { title: 'Ledger was not opened', detail: '', busy: false } })
        vi.advanceTimersByTime(REOPENED_WITHIN_MS * 3)
        expect(vi.getTimerCount()).toBe(0)
        handler.closed?.('request')
        vi.advanceTimersByTime(REOPENED_WITHIN_MS - 1)
        expect(showing(handler, { url: urlOf(52), startedAt: 5000 })).toMatchObject(parked)
      })

      it('starts from the page being opened past the window counted from the words cover\'s close, and drops what it parked then', () => {
        const { handler } = rig()
        drewAndWordedOver(handler, 53)
        handler.closed?.('request')
        vi.advanceTimersByTime(REOPENED_WITHIN_MS)
        expect(vi.getTimerCount()).toBe(0)
        expect(showing(handler, { url: urlOf(53), startedAt: 5000 })).toMatchObject(OPENING)
      })

      it('starts from the page being opened for another site, and uses up what was parked, whether the words are still up or not', () => {
        const { handler } = rig()
        drewAndWordedOver(handler, 54)
        expect(showing(handler, { url: urlOf(55), startedAt: 5000 })).toMatchObject(OPENING)
        handler.closed?.('request')
        expect(showing(handler, { url: urlOf(54), startedAt: 6000 })).toMatchObject(OPENING)
        drewAndWordedOver(handler, 56)
        handler.closed?.('request')
        expect(showing(handler, { url: urlOf(57), startedAt: 7000 })).toMatchObject(OPENING)
        handler.closed?.('request')
        expect(showing(handler, { url: urlOf(56), startedAt: 8000 })).toMatchObject(OPENING)
      })

      it('starts from the page being opened for another route', () => {
        const { handler } = rig()
        drewAndWordedOver(handler, 58)
        handler.closed?.('request')
        expect(showing(handler, { url: urlOf(58), startedAt: 5000, route: 'nym' })).toMatchObject(OPENING)
      })

      it('keeps one entry for each tab: the steps are the first tab\'s, and another tab starts from the page being opened', () => {
        const { handler, front } = rig()
        drewAndWordedOver(handler, 59)
        front.id = 'tab-2'
        handler.closed?.('tab-switch')
        expect(showing(handler, { url: urlOf(59), startedAt: 5000 })).toMatchObject(OPENING)
        handler.closed?.('tab-switch')
        front.id = 'tab-1'
        expect(showing(handler, { url: urlOf(59), startedAt: 6000 })).toMatchObject(parked)
      })

      it('parks nothing for words that replaced no steps: no cover, a cover that drew none, or other words', () => {
        const { handler } = rig()
        showing(handler, { url: urlOf(60), text: words })
        handler.closed?.('request')
        expect(vi.getTimerCount()).toBe(0)
        showing(handler, { url: urlOf(60), startedAt: 1000 })
        showing(handler, { url: urlOf(60), text: words })
        showing(handler, { url: urlOf(60), text: { ...words, busy: false } })
        handler.closed?.('request')
        expect(vi.getTimerCount()).toBe(0)
        expect(showing(handler, { url: urlOf(60), startedAt: 5000 })).toMatchObject(OPENING)
      })

      it('starts the window when words a caller brought are refused and the cover closes, with nothing else to start it', () => {
        const { handler, close } = rig()
        drewAndWordedOver(handler, 61)
        expect(handler.show?.({ url: urlOf(61), text: { title: 'x' } })).toBeUndefined()
        expect(close).toHaveBeenCalledTimes(1)
        expect(vi.getTimerCount()).toBe(1)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS)
        expect(vi.getTimerCount()).toBe(0)
        expect(showing(handler, { url: urlOf(61), startedAt: 5000 })).toMatchObject(OPENING)
      })

      it('holds the window again when the words are shown again, which is when the person comes back to the tab', () => {
        const { handler } = rig()
        drewAndWordedOver(handler, 62)
        handler.closed?.('tab-switch')
        expect(vi.getTimerCount()).toBe(1)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS - 1)
        showing(handler, { url: urlOf(62), text: words })
        expect(vi.getTimerCount()).toBe(0)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS * 12)
        handler.closed?.('request')
        expect(vi.getTimerCount()).toBe(1)
        vi.advanceTimersByTime(REOPENED_WITHIN_MS - 1)
        expect(showing(handler, { url: urlOf(62), startedAt: 5000 })).toMatchObject(parked)
      })

      it('leaves the window of a cover that closed running while words are up: only what words replaced waits for them', () => {
        const { handler } = rig()
        showing(handler, { url: urlOf(63), startedAt: 1000 })
        recordLoadProgress(hostOf(63), `https://${hostOf(63)}`, 'direct', steps(1100, { ended: 'loaded' }))
        handler.closed?.('request')
        showing(handler, { url: urlOf(63), text: words })
        vi.advanceTimersByTime(REOPENED_WITHIN_MS)
        expect(vi.getTimerCount()).toBe(0)
        handler.closed?.('request')
        expect(showing(handler, { url: urlOf(63), startedAt: 5000 })).toMatchObject(OPENING)
      })

      it('lets go of what it parked when the overlay is disposed, with the words up or closed', () => {
        const { handler } = rig()
        drewAndWordedOver(handler, 64)
        handler.disposed?.()
        expect(vi.getTimerCount()).toBe(0)
        expect(showing(handler, { url: urlOf(64), startedAt: 5000 })).toMatchObject(OPENING)
        handler.closed?.('request')
        drewAndWordedOver(handler, 65)
        handler.closed?.('request')
        handler.disposed?.()
        expect(vi.getTimerCount()).toBe(0)
        expect(showing(handler, { url: urlOf(65), startedAt: 5000 })).toMatchObject(OPENING)
      })

      it('drops steps parked while they went on once the store holds nothing of that load, so no step is shown going for ever', () => {
        const { handler, send } = rig()
        const other = `parked-elsewhere-${String(67)}.ipfs.orivon`
        showing(handler, { url: urlOf(67), startedAt: 1000 })
        recordLoadProgress(hostOf(67), `https://${hostOf(67)}`, 'direct', steps(1100))
        showing(handler, { url: urlOf(67), text: words })
        recordLoadProgress(hostOf(67), `https://${hostOf(67)}`, 'direct', steps(1100, { ended: 'loaded' }))
        vi.advanceTimersByTime(KEPT_AFTER_END_MS)
        recordLoadProgress(other, `https://${other}`, 'direct', steps(1100))
        send.mockClear()
        showing(handler, { url: urlOf(67), startedAt: 200_000 })
        expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: expect.objectContaining(OPENING.steps) })
      })

      it('never takes an earlier visit\'s ended load for the new navigation\'s own: only the load it parked is told again', async () => {
        const { handler, send } = rig()
        drewAndWordedOver(handler, 66)
        handler.closed?.('request')
        recordLoadProgress(hostOf(66), `https://${hostOf(66)}`, 'direct', steps(2000, { ended: 'loaded' }))
        expect(showing(handler, { url: urlOf(66), startedAt: 5000 })).toMatchObject(parked)
        await Promise.resolve()
        expect(stepsToldBy(send)).not.toContain(2000)
        recordLoadProgress(hostOf(66), `https://${hostOf(66)}`, 'direct', steps(5100))
        expect(stepsToldBy(send).at(-1)).toBe(5100)
      })
    })

    it('keeps the cutoff of the navigation when a redirect asks again for the same load', () => {
      const { handler, send } = rig()
      showing(handler, { url: urlOf(15), startedAt: 7000 })
      showing(handler, { url: urlOf(15, '/after-redirect'), startedAt: 7000 })
      recordLoadProgress(hostOf(15), `https://${hostOf(15)}`, 'direct', steps(7050))
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('follows a .eth name under its own host, and says the page is being read once the load ended well', () => {
      const { handler, send } = rig()
      showing(handler, { url: 'https://follow.eth/docs/' })
      recordLoadProgress('follow.eth', 'https://follow.eth', 'direct', steps(11_000, { ended: 'loaded', steps: [{ stage: 'content', by: 'IPFS', label: 'Loading the content', state: 'done', startedMs: 5, endedMs: 400 }] }))
      expect(send).toHaveBeenLastCalledWith({
        type: 'steps',
        steps: expect.objectContaining({ steps: [expect.objectContaining({ state: 'done' }), { stage: 'page', by: 'Orivon', label: 'Reading the page', state: 'running', startedMs: 400, detail: 'The page is here; reading which files it needs' }] })
      })
    })

    it('shows a name of a namespace an installed integration brought the plain Loading, and follows its load', () => {
      routeDomains('sol')
      const { handler, send } = rig()
      expect(showing(handler, { url: 'https://site.sol/' })).toMatchObject({ title: 'Loading', detail: '', address: 'site.sol', busy: true })
      recordLoadProgress('site.sol', 'https://site.sol', 'direct', steps(12_000))
      expect(send).toHaveBeenCalledTimes(1)
    })
  })
})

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
    learn({ 'name.eth': 'bzz' })
    expect(send).toHaveBeenCalledWith({ type: 'view', view: expect.objectContaining({ detail: connecting }) })
    expect(lineOf()).toBe(connecting)
    announceNodeStarting('swarm-node', false, SWARM_READS)
    expect(send).toHaveBeenLastCalledWith({ type: 'steps', steps: expect.anything() })
    expect(lineOf()).not.toBe(connecting)
  })
})
