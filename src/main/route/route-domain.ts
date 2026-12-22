// What the Settings page may ask about tunnels: one row for each tunnel, whether a tunnel answers, which sites and apps have a setting or storage of their own, and clearing a website's own storage.
// The page sends a tunnel's key and no address: what is tested is the tunnel the registry or the saved setting holds, against a destination fixed here, so a page cannot make main connect anywhere it
// chooses. An origin it names is checked as the canonical origin of an address, and only a website that has storage of its own can be cleared.
import { createSocks5Provider } from '../../broker/route/socks5.js'
import type { Socks5Probe } from '../../broker/route/socks5-probe.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import { BROWSER_SCOPE, entriesOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import type { SubsystemContext } from '../registry.js'
import type { ShellServices } from '../shell/shell-services.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-render.js'
import { parseProxyAddress } from '../settings/proxy-checks.js'
import { defaultTunnelRow, kindOfTunnelId } from '../integrations/builtins/tunnels.js'
import type { IntegrationTunnelEndpoint } from './integration-tunnel-server.js'
import type { NymTestResult, NymState } from './nym-status.js'
import type { RouteSwitch } from './route-switch.js'
import type { TunnelKind } from './route-state.js'
import { SOCKS5_KEY, defaultTunnelOfBuild, tunnelKeyOf } from './tunnel-keys.js'
import type { TunnelState, TunnelView } from './tunnel-view.js'

/** A tunnel as the pages draw it. */
export interface TunnelDescription extends TunnelView {
  /** The row of the registry that stands for it, whose page in Integrations is its own; absent for a tunnel that has no row. */
  readonly row?: string
  /** Installed from a site: it is asked about before it becomes the default tunnel. */
  readonly installed: boolean
  readonly isDefault: boolean
  /** While it is failing: how many connections in a row it did not carry. */
  readonly strikes?: number
}

export interface TunnelFacts {
  readonly rows: () => readonly IntegrationEntry[]
  readonly healthOf?: (entry: IntegrationEntry) => IntegrationHealth
  /** The `network.route.proxy` setting as saved. */
  readonly proxy: () => string
  /** The `network.route.kind` setting as saved. */
  readonly kind: () => TunnelKind
  /** How many connections the tunnel integration of `principal` carries now. */
  readonly connections?: (principal: string) => number
  /** The state of a tunnel the browser's own build runs, which has no health of its row to read. */
  readonly builtIn?: (key: TunnelKind) => { readonly state: TunnelState, readonly reason?: string, readonly connections: number } | undefined
  /** The keys a site, an app or a tab is set to: one with no tunnel is listed as missing. */
  readonly referenced?: () => readonly TunnelKind[]
}

/** How the state of the tunnel the build runs itself reads on a page. */
const BUILT_IN_STATE: Readonly<Record<NymState['state'], TunnelState>> = { off: 'idle', idle: 'idle', connecting: 'connecting', ready: 'ready', failed: 'failing', unavailable: 'off' }

/** The facts from the live browser, read at each ask: one that is not there yet (the routes, the hosts) reads as nothing. */
export function tunnelFactsFor (ctx: Pick<SubsystemContext, 'integrations' | 'integrationHealth' | 'integrationHost' | 'routes'>, settings: ShellServices['settings']): TunnelFacts {
  return {
    rows: () => ctx.integrations?.entries() ?? [],
    healthOf: (row) => ctx.integrationHealth?.healthOf(row) ?? { status: 'working' },
    proxy: () => settings.get('network.route.proxy'),
    kind: () => settings.get('network.route.kind'),
    connections: (principal) => ctx.integrationHost?.tunnelConnections(principal) ?? 0,
    builtIn: (key) => {
      const built = ctx.routes?.nym
      if (key !== defaultTunnelOfBuild() || built === undefined) return undefined
      const now = built.state()
      return { state: BUILT_IN_STATE[now.state], ...('reason' in now && now.reason !== undefined ? { reason: now.reason } : {}), connections: built.tunnels().ready }
    }
  }
}

/** The name of a tunnel whose row is gone: the browser keeps no name of one. */
export const GONE_NAME = 'A tunnel that was removed'

type Status = Pick<TunnelDescription, 'state' | 'reason' | 'connections' | 'strikes'>

function statusOf (row: IntegrationEntry, key: TunnelKind, facts: TunnelFacts): Status {
  if (row.state === 'off') return { state: 'off', connections: 0 }
  if (key === SOCKS5_KEY) return { state: facts.proxy().trim() === '' ? 'no-address' : 'idle', connections: 0 }
  if (row.builtIn) return facts.builtIn?.(key) ?? { state: 'idle', connections: 0 }
  const health = facts.healthOf?.(row)
  const connections = row.principal === undefined ? 0 : facts.connections?.(row.principal) ?? 0
  switch (health?.status) {
    case 'failing': return { state: 'failing', reason: health.reason, strikes: health.strikes, connections }
    case 'off': case 'needs-ok': return { state: 'off', ...(health.reason === undefined ? {} : { reason: health.reason }), connections }
    case 'needs-setup': return { state: 'missing', reason: health.reason, connections }
    case 'starting': return { state: 'connecting', connections }
    default: return { state: connections > 0 ? 'ready' : 'idle', connections }
  }
}

/** Every tunnel there is a row for, the default first, and one `missing` for a key something is set to that has none. */
export function describeTunnels (facts: TunnelFacts): readonly TunnelDescription[] {
  const entries = facts.rows()
  const chosen = facts.kind()
  const defaultId = defaultTunnelRow(entries, chosen)?.id
  const listed = entriesOf(entries, 'tunnel', BROWSER_SCOPE).flatMap((row): TunnelDescription[] => {
    const key = row.builtIn ? kindOfTunnelId(row.id) : row.principal === undefined ? undefined : tunnelKeyOf(row.principal)
    if (key === undefined) return []
    return [{ key, name: row.name, row: row.id, installed: !row.builtIn, isDefault: row.id === defaultId, ...(row.origin === undefined ? {} : { from: formatOriginForDisplay(row.origin) }), ...statusOf(row, key, facts) }]
  })
  const known = new Set(listed.map((tunnel) => tunnel.key))
  const gone = [...new Set([...(defaultId === undefined ? [chosen] : []), ...facts.referenced?.() ?? []])].filter((key) => !known.has(key))
  const missing = gone.map((key): TunnelDescription => ({ key, name: GONE_NAME, installed: true, isDefault: defaultId === undefined && key === chosen, state: 'missing', connections: 0 }))
  return [...listed, ...missing].sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
}

/** The installed tunnels in use: the default one, and each a site, an app or a tab is set to (`used`). */
export function tunnelsInUse (tunnels: readonly TunnelDescription[], used: readonly TunnelKind[]): readonly TunnelDescription[] {
  return tunnels.filter((tunnel) => tunnel.installed && (tunnel.isDefault || used.includes(tunnel.key)))
}

/**
 * The tunnels as a report states them. A tunnel is named only as the build knows it: by name when a package of the build carries it (`carried`, by the site it came from) or the build runs it, `proxy` for the
 * person's own address, and `installed` for any other: never by the site it came from or what it says of itself.
 */
export function tunnelReadingsOf (tunnels: readonly TunnelDescription[], carried: (origin: string | undefined) => boolean): ReadonlyArray<{ readonly id: string, readonly on: boolean, readonly state: string, readonly connections: number, readonly strikes: number }> {
  return tunnels.map((tunnel) => ({
    id: tunnel.key === SOCKS5_KEY ? 'proxy' : !tunnel.installed || carried(tunnel.from) ? tunnel.name : 'installed',
    on: tunnel.state !== 'off' && tunnel.state !== 'missing',
    state: tunnel.state,
    connections: tunnel.connections,
    strikes: tunnel.strikes ?? 0
  }))
}

/** Where a tunnel's test connects: one address everybody knows, so the test says whether the tunnel carries a connection and nothing about the person. */
const TEST_DESTINATION = { host: 'example.com', port: 443 } as const
/** How long a test waits, as long as a tunnel's own slowest open. */
const TEST_TIMEOUT_MS = 70_000

export type TunnelTestReply = { readonly tunnel: true, readonly ok: boolean }

/** Opens one connection through an installed tunnel's own server and closes it. */
export async function testInstalled (endpoint: () => Promise<IntegrationTunnelEndpoint>, connect: typeof createSocks5Provider = createSocks5Provider): Promise<TunnelTestReply> {
  try {
    const { port, secret } = await endpoint()
    const provider = connect({ host: '127.0.0.1', port, credentials: { userId: 'settings-test', password: secret }, timeoutMs: TEST_TIMEOUT_MS })
    const socket = await provider.connect(TEST_DESTINATION.host, TEST_DESTINATION.port, AbortSignal.timeout(TEST_TIMEOUT_MS))
    socket.destroy()
    return { tunnel: true, ok: true }
  } catch {
    return { tunnel: true, ok: false }
  }
}

export interface RouteDomainDeps extends TunnelFacts {
  readonly probe: (target: { readonly host: string, readonly port: number }) => Promise<Socks5Probe>
  readonly nym: { readonly state: () => NymState, readonly test: () => Promise<NymTestResult> }
  readonly routeSwitch: Pick<RouteSwitch, 'rows' | 'removeSiteStorage'>
  /** Where the server of an installed tunnel listens, starting it if need be. */
  readonly endpoint?: ((principal: string) => Promise<IntegrationTunnelEndpoint>) | undefined
  /** Whether the settings file could not be used, so the whole browser was put on the tunnel until the person says otherwise. */
  readonly settingsUnreadable?: () => boolean
  /** Whether this window is held to Nym (a private window that always goes through it): the person's own proxy is not tested from it. */
  readonly heldToTunnel?: () => boolean
}

export type ProxyTestReply = Socks5Probe | { readonly ok: false, readonly reason: 'no-proxy' } | ({ readonly nym: true } & NymTestResult)

/**
 * Whether a tunnel answers: the built-in one is brought up, and the person's proxy is sent a SOCKS5 greeting at the address saved in the settings.
 * No caller names an address, so a page cannot make main connect anywhere it chooses. Shared by the Settings page and the tunnel menu.
 */
export async function testTunnel (kind: 'nym' | 'socks5', deps: Pick<RouteDomainDeps, 'proxy' | 'probe' | 'nym' | 'heldToTunnel'>): Promise<ProxyTestReply> {
  if (kind === 'nym') return { nym: true, ...await deps.nym.test() }
  if (deps.heldToTunnel?.() === true) return { ok: false, reason: 'no-proxy' }
  const target = parseProxyAddress(deps.proxy())
  return target === undefined ? { ok: false, reason: 'no-proxy' } : await deps.probe(target)
}

/** What the page is sent on request. */
export interface TunnelsView {
  readonly tunnels: readonly TunnelDescription[]
  /** The settings file could not be used and the whole browser is on the tunnel for that reason. */
  readonly unreadable?: boolean
}

export function routeDomain (deps: RouteDomainDeps): InternalDomain {
  const referenced = (): readonly TunnelKind[] => deps.routeSwitch.rows().flatMap((row) => row.entry === undefined || row.entry === 'off' ? [] : [row.entry])
  const tunnels = (): readonly TunnelDescription[] => describeTunnels({ ...deps, referenced })
  return {
    pages: ['settings'],
    handle: async (command): Promise<ProxyTestReply | TunnelTestReply | TunnelsView | { rows: ReturnType<RouteSwitch['rows']> } | { ok: boolean } | undefined> => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as { type?: unknown, origin?: unknown, kind?: unknown }
      switch (request.type) {
        case 'status':
          return { tunnels: tunnels(), unreadable: deps.settingsUnreadable?.() === true }
        // The tunnel asked about, or the default one when the page names none that is listed.
        case 'test': {
          const listed = tunnels()
          const tunnel = listed.find((each) => each.key === request.kind) ?? listed.find((each) => each.isDefault)
          if (tunnel === undefined || tunnel.state === 'off' || tunnel.state === 'missing') return undefined
          if (!tunnel.installed) return await testTunnel(tunnel.key === SOCKS5_KEY ? 'socks5' : 'nym', deps)
          const principal = deps.rows().find((row) => row.id === tunnel.row && row.type === 'tunnel')?.principal
          const endpoint = deps.endpoint
          return principal === undefined || endpoint === undefined ? undefined : await testInstalled(async () => await endpoint(principal))
        }
        case 'list':
          return { rows: deps.routeSwitch.rows() }
        case 'removeStorage': {
          if (typeof request.origin !== 'string' || originFromUrl(request.origin) !== request.origin) return { ok: false }
          try {
            return { ok: await deps.routeSwitch.removeSiteStorage(request.origin) }
          } catch (error) {
            console.error('[route] could not remove a website\'s own storage:', error)
            return { ok: false }
          }
        }
        default:
          return undefined
      }
    }
  }
}
