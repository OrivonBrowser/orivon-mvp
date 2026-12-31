import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { SWARM_PROTOCOL_DECLARATION } from '../../../packages/swarm/integration/declaration.js'
import { loadTarget } from '../../browsing/load-target.js'
import { typedAddress } from '../../browsing/typed-address.js'
import { setSiteRoutes } from '../../route/site-routes.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import { gatewayRedirectFor } from '../../name-gateways/gateway-rule.js'
import { partitionChanged, partitionForTab } from '../../shell/tab-partition.js'
import { claimPackageSchemes, fixtureProtocol } from '../../verifier/tests/package-claims.js'
import { planFetch, planHop } from '../plan.js'
import type { PlanDeps } from '../plan.js'
import { GATEWAY_TABLE } from '../../name-gateways/gateway-table.js'
// The gateways in force for this file: the two a name resolver of `.eth` lists.
GATEWAY_TABLE.set([{ host: 'eth.limo', namespace: '.eth' }, { host: 'eth.link', namespace: '.eth' }])

// THE GUARD OF THE RULE THAT `orivon.fetch` DECIDES NOTHING A TAB DECIDES DIFFERENTLY. Each input is run through the tab's own handlers (the address bar's `navigateTab` for typed text, the
// served-address handler and the pre-commit redirect check for a link or a redirect), with the tab's own records and a tunnel choice, and through `planFetch` and `planHop` with the real
// functions; what the tab loads and the session it moves to must be what the read plans. A change that makes the two read an address differently fails here, so fetch follows the tab with
// no edit of its own. Only what a read never sends differs: a fragment, and an address the written-address fence refuses (listed beside each table).
const { repartitionForTarget, repartitionView } = vi.hoisted(() => ({ repartitionForTarget: vi.fn((_id: string, _record: unknown, _target: string) => false), repartitionView: vi.fn() }))
vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: (host: string) => host === 'dev.eth' }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: (host: string) => host.endsWith('.alt') }))
vi.mock('../../shell/tab-factory.js', () => ({ BLANK_URL: 'about:blank' }))
vi.mock('../../shell/load-in-tab.js', () => ({ repartitionForTarget }))
vi.mock('../../shell/tab-view.js', () => ({ EXIT_FULLSCREEN_WORLD_ID: 1001 }))
vi.mock('../../shell/tab-parking.js', () => ({ repartitionView }))
vi.mock('../../shell/navigation-hold.js', () => ({ isNavigationHeld: () => false, refuseHeldNavigation: vi.fn() }))
vi.mock('../../shell/initiator-referrer.js', async (importOriginal) => ({ ...await importOriginal<typeof import('../../shell/initiator-referrer.js')>(), referrerOfInitiator: () => undefined, startedWithoutBody: () => false }))
vi.mock('../../shell/app-session.js', () => ({ runsAsWebsite: () => false, appSessionPartition: () => undefined }))

const { openWebContent } = await import('../../startup/web-ready.js')
const { navigateTab } = await import('../../shell/tab-navigation.js')
const { loadServedAddresses } = await import('../../shell/served-address.js')
const { repartitionBeforeCommit } = await import('../../shell/pre-partition.js')
// Web pages may load: tab-navigation-web-ready.test.ts is the one that holds the gate shut.
openWebContent()
type Env = Parameters<typeof navigateTab>[0]

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const HASH = '1234567890abcdef'.repeat(4)
/** A partition no address maps to, so the tab always has to move and says where. */
const SENTINEL = 'persist:a-session-no-address-maps-to'
const search = (query: string): string => `https://search.example/?q=${encodeURIComponent(query)}`
const CHOICES: ReadonlyArray<TabTunnelChoice | undefined> = [undefined, 'nym', 'direct', 'socks5']
const GATEWAYS: ReadonlyArray<[string, ((url: string) => string | undefined) | undefined]> = [
  ['no gateway', undefined],
  ['the setting off', (url) => gatewayRedirectFor({ get: () => false }, url, () => true)],
  ['the setting on', (url) => gatewayRedirectFor({ get: () => true }, url, () => true)]
]

/** What a read never sends is left out of what the tab loads: the fragment. */
const withoutFragment = (url: string): string => { const parsed = new URL(url); parsed.hash = ''; return parsed.href }
// The schemes the browser knows besides its own: none, or the three the IPFS and Swarm packages' rows and a fixture's row claim as a running browser claims them (`ipfs` and `bzz` are the packages', not the browser's).
let release: (() => void) | undefined
const claim = (on: boolean): void => { release?.(); release = on ? claimPackageSchemes(IPFS_DECLARATION, SWARM_PROTOCOL_DECLARATION, fixtureProtocol('fixproto')) : undefined }
const CLAIMS = [['no scheme claimed', false], ['the ipfs, bzz and fixproto schemes claimed', true]] as const
const depsFor = (choice: TabTunnelChoice | undefined, gateway: PlanDeps['gateway']): PlanDeps => ({ typedAddress, loadTarget, partitionForTab, gateway, choice })

beforeEach(() => { setSiteRoutes({ profileFor: () => undefined }); repartitionForTarget.mockClear(); repartitionView.mockClear() })
afterEach(() => { setSiteRoutes(undefined); claim(false) })

/** The address a tab with `choice` loads for `raw` typed into its address bar, and the session its view moves to for it. */
function tabTypes (raw: string, choice: TabTunnelChoice | undefined, gatewayTarget: ((url: string) => string | undefined) | undefined): { target: string, partition: string | undefined } {
  repartitionForTarget.mockClear()
  const record = { view: { webContents: { isDestroyed: () => false, getURL: () => '', loadURL: vi.fn(async (_url: string) => {}) } }, partition: SENTINEL, tunnelChoice: choice, host: { broker: undefined } }
  const env = { record: () => record, liveWebContents: () => undefined, openInternal: vi.fn(), viewSource: vi.fn(() => true), searchUrl: search, ...(gatewayTarget === undefined ? {} : { gatewayTarget }) } as unknown as Env
  navigateTab(env, 'tab-1', raw)
  const target = repartitionForTarget.mock.calls[0]?.[2] ?? ''
  return { target, partition: partitionChanged(target, SENTINEL, choice)?.to }
}

describe.each(CLAIMS)('what a read loads for typed text, with %s', (_label, claimed) => {
  // What the tab opens and a read refuses as written: this computer, credentials, a port the engine does not take.
  const FENCED = ['localhost:3000', 'http://127.0.0.1/', 'https://user@example.com/', 'https://example.com:8443/', 'https://192.168.1.1/']
  // What the tab turns into a search or a blank page, which a read never searches for or opens.
  const NOT_AN_ADDRESS = ['two words', '? example.com', 'javascript:alert(1)', 'data:text/html,x', 'file:///etc/passwd', '   ']
  const OPENED = [
    'vitalik.eth', 'https://vitalik.eth/x', 'name.alt', 'dev.eth', 'example.com', 'http://example.com',
    'vitalik.eth.limo', 'https://vitalik.eth.limo/page?q=1#f', 'https://vitalik.eth.link/', 'https://example.com/a?b=1#c', 'example.com/path'
  ]
  // An address of a scheme a row claims: the tab loads it while the row claims it, and searches for the text when none does; a read cannot search, so it says the scheme may yet be served.
  const SCHEME_ADDRESSES = [`ipfs://${CID}/a`, 'ipfs://vitalik.eth/', `bzz://${HASH}/`, 'fixproto://hello/']

  describe.each(GATEWAYS)('with %s', (_gateway, gatewayTarget) => {
    describe.each(CHOICES)('in a tab with the tunnel choice %s', (choice) => {
      it.each([...OPENED, ...SCHEME_ADDRESSES])('plans for %j the address the tab loads, in the session the tab moves to', (raw) => {
        claim(claimed)
        const tab = tabTypes(raw, choice, gatewayTarget)
        const planned = planFetch(raw, depsFor(choice, gatewayTarget))
        if (SCHEME_ADDRESSES.includes(raw) && !claimed) {
          // Unclaimed, the tab searches for the text; a read cannot search, and says that a scheme may yet be served.
          expect(tab.target).toBe(search(raw))
          expect(planned).toEqual({ kind: 'unavailable' })
          return
        }
        expect(planned).toEqual({ kind: 'go', url: withoutFragment(tab.target), partition: tab.partition })
      })

      it.each(NOT_AN_ADDRESS)('refuses %j, which the tab searches for or does not open', (raw) => {
        claim(claimed)
        const tab = tabTypes(raw, choice, gatewayTarget)
        expect(tab.target === 'about:blank' || tab.target.startsWith('https://search.example/')).toBe(true)
        expect(planFetch(raw, depsFor(choice, gatewayTarget))).toEqual({ kind: 'invalid' })
      })

      it.each(FENCED)('refuses %j, which the tab opens and a read never sends', (raw) => {
        claim(claimed)
        const tab = tabTypes(raw, choice, gatewayTarget)
        expect(tab.target.startsWith('https://search.example/') || tab.target === 'about:blank').toBe(false)
        expect(planFetch(raw, depsFor(choice, gatewayTarget))).toEqual({ kind: 'invalid' })
      })
    })
  })
})

describe.each(CLAIMS)('what a read loads for a redirect\'s address, with %s', (_label, claimed) => {
  const BASE = 'https://example.com/dir/page'
  const LOCATIONS = [
    '/next', 'next', 'https://example.com/a', 'http://example.com/a', 'https://vitalik.eth/x', 'https://name.alt/x',
    'https://vitalik.eth.limo/page?q=1#f', 'https://vitalik.eth.link/', `https://${CID.slice(0, 20)}.ipfs.orivon/a`, 'https://ipfs.orivon/name/x'
  ]
  // A link or redirect to a scheme a row claims: the tab's handlers load it while the row claims it, and leave it as written when none does.
  const SCHEME_LOCATIONS = [`ipfs://${CID}/a`, 'ipfs://vitalik.eth/p', `bzz://${HASH}/`, 'fixproto://hello/']
  const FENCED = ['http://localhost:3000/', 'https://user:pw@example.com/', 'https://10.0.0.1/', 'http://[::1]/']

  /** What the handlers of a tab load for a link or a redirect to `location`: the address, and the session a redirect moves the tab to. */
  async function tabFollows (location: string, choice: TabTunnelChoice | undefined, gatewayTarget: ((url: string) => string | undefined) | undefined): Promise<{ url: string, partition: string | undefined | 'stays' }> {
    const url = new URL(location, BASE).href
    const wc = Object.assign(new EventEmitter(), { loadURL: vi.fn(async (_url: string) => {}), getURL: () => '' })
    const open = vi.fn()
    loadServedAddresses(wc as never, () => false, gatewayTarget === undefined ? undefined : { target: gatewayTarget, open })
    const event = { url, defaultPrevented: false, preventDefault () { this.defaultPrevented = true } }
    vi.spyOn(console, 'log').mockImplementation(() => {})
    wc.emit('will-navigate', event)
    const loaded = (wc.loadURL.mock.calls[0]?.[0] ?? open.mock.calls[0]?.[0] ?? url) as string

    const checked = Object.assign(new EventEmitter(), { isDestroyed: () => false }) as unknown as WebContents & EventEmitter
    const tab = { view: {}, partition: SENTINEL, tunnelChoice: choice, isDashboardTab: false, internalPage: null, dashboardUrl: undefined, host: { broker: undefined } }
    repartitionBeforeCommit(checked, 'tab-1', tab as never, () => true)
    repartitionView.mockClear()
    checked.emit('will-redirect', { url, isMainFrame: true, defaultPrevented: false, preventDefault: vi.fn() })
    await new Promise((resolve) => { setImmediate(resolve) })
    const moved = repartitionView.mock.calls[0]
    return { url: loaded, partition: moved === undefined ? 'stays' : moved[3] as string | undefined }
  }

  describe.each(GATEWAYS)('with %s', (_gateway, gatewayTarget) => {
    describe.each(CHOICES)('in a tab with the tunnel choice %s', (choice) => {
      it.each([...LOCATIONS, ...SCHEME_LOCATIONS])('plans for %j the address the tab\'s handlers load', async (location) => {
        claim(claimed)
        const tab = await tabFollows(location, choice, gatewayTarget)
        const planned = planHop(location, BASE, depsFor(choice, gatewayTarget))
        if (SCHEME_LOCATIONS.includes(location) && !claimed) {
          expect(tab.url).toBe(location)
          expect(planned).toEqual({ kind: 'unavailable' })
          return
        }
        expect(planned).toEqual({ kind: 'go', url: withoutFragment(tab.url), partition: partitionForTab(withoutFragment(tab.url), choice) })
        // The pre-commit check of a redirect asks no gateway: where the two agree on the address, the session it moves the tab to is the planned one.
        if (gatewayTarget === undefined || gatewayTarget(new URL(location, BASE).href) === undefined) {
          const expected = planned.kind === 'go' ? planned.partition : undefined
          if (tab.partition !== 'stays') expect(tab.partition).toBe(expected)
          else expect(expected).toBeUndefined()
        }
      })

      it.each(FENCED)('refuses %j, which the tab\'s handlers would load and a read never sends', async (location) => {
        claim(claimed)
        expect((await tabFollows(location, choice, gatewayTarget)).url).toBe(new URL(location, BASE).href)
        expect(planHop(location, BASE, depsFor(choice, gatewayTarget))).toEqual({ kind: 'unavailable' })
      })
    })
  })
})
