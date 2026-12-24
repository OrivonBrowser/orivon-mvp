// What the Settings page may ask about the apps: every app the broker knows, with a switch per capability
// it declares (the rows the key popup shows), what each has stored, whether the identity key is kept, and
// switching one capability, picked path, approved device or kind of link it was chosen to open. The
// requests are data from a document, so each field is checked here, and a switch reaches the broker only
// through `./app-switches.ts` and the permissions controller.
import { originFromUrl } from '../../broker/policy/origin.js'
import { isCapabilityKind } from '../../broker/policy/request-grant.js'
import { BARE_WORKER } from '../consent/bare-worker-words.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import { ADDRESSES } from '../../protocols/address.js'
import type { DeviceRows } from '../devices/hid-rows.js'
import type { RouteState } from '../route/route-hub.js'
import { isKnownTunnel } from '../route/tunnel-keys.js'
import { isOffered } from './tunnel-views.js'
import type { TunnelKind } from '../route/route-state.js'
import type { SchemeChoices } from '../scheme-routing/scheme-choices.js'
import type { SiteSettingsController } from '../site-settings/site-settings-controller.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { budgetChangeOf, throughChangeOf } from '../standards/budget-rows.js'
import type { BudgetSettings, ThroughSettings } from '../standards/budget-rows.js'
import type { PermissionsController } from './permissions.js'
import type { AppSwitches } from './app-switches.js'
import type { TunnelView } from '../route/tunnel-view.js'
import { orivonStorageFor } from './site-data-runner.js'

interface AppsRequest {
  readonly type?: unknown
  readonly origin?: unknown
  readonly capability?: unknown
  readonly on?: unknown
  readonly patterns?: unknown
  readonly pickId?: unknown
  readonly key?: unknown
  readonly scheme?: unknown
  readonly kind?: unknown
  readonly code?: unknown
  readonly group?: unknown
  readonly dailyBudget?: unknown
}

/** A tunnel an app can be sent through, by its key. */
export type AppTunnel = TunnelKind

/** Why an app cannot be sent through a tunnel now. */
export type AppTunnelBlock = 'no-proxy' | 'no-integration' | 'not-cached' | 'off' | 'missing'

/** What an app's card needs to show and move the choice of the tunnel its traffic goes through: the same choice the tunnel menu has. */
export interface AppRoutes {
  /** What the app's route is doing: `off` for an app that is not routed. */
  readonly stateOf: (origin: string) => RouteState
  /** The tunnel the app goes through now, or null when it goes through none. */
  readonly kindOf: (origin: string) => AppTunnel | null
  /** Whether the list of routed apps could not be read, so every app is routed (or stopped) until it is mended. */
  readonly unreadable: () => boolean
  /** Why the app cannot be sent through `kind` now (it can always be given up), or undefined when it can. */
  readonly blockedFor: (origin: string, kind: AppTunnel) => AppTunnelBlock | undefined
  /** The tunnels the card lists: every one offered, then the app's own when that is off or missing (`tunnelViews`). */
  readonly tunnels: (via: AppTunnel | null) => readonly TunnelView[]
  /** Resolves once the app's sessions follow the choice, so the card is not told it is made while they are still direct. */
  readonly set: (origin: string, kind: AppTunnel | null) => Promise<void> | void
}

export interface AppsDeps {
  readonly permissions: Pick<PermissionsController, 'list' | 'revokePickedPath'>
  /** The capability rows of each app, and the switch that moves one. */
  readonly switches: AppSwitches
  readonly userDataPath: string
  /** The USB devices the person approved for each app (ADR-0068). */
  readonly devices: Pick<DeviceRows, 'rows' | 'forget'>
  /** What the person answered each app for a website's permissions (ADR-0133): listed in its Web3sites panel, beside its own. */
  readonly answers?: Pick<SiteSettingsController, 'rowsFor' | 'set'>
  /** The kinds of link each app was chosen to open (d-0596). */
  readonly links: Pick<SchemeChoices, 'schemesOf' | 'get' | 'forget'>
  readonly identity: () => Promise<'keychain' | 'session-only' | 'not-started'>
  /** The per-app network route (ADR-0080). */
  readonly routes: AppRoutes
  /** The bundle kept on this device for an app, or null when none is kept. Read from disk: it never opens the app's partition. */
  readonly keptOffline: (origin: string) => Promise<{ readonly version: string, readonly pinnedAt: number } | null>
  /** The icon history remembers for the site at an address, as a data URL, or null (also when history is not remembering). */
  readonly iconFor: (address: string) => string | null
  /** The name a kept bundle's manifest gives the site (read from disk, no partition), or null when it has none to show. */
  readonly keptName: (origin: string) => Promise<string | null>
  /** Every origin with a kept bundle, read once per list. */
  readonly pinnedOrigins: () => Promise<readonly string[]>
  /** The metered groups each app holds, with today's use, and the change of a daily budget. Without it the section shows no limits. */
  readonly budgets?: BudgetSettings
  /** What each site used through the integrations that spend a metered group for it, against the figure it is held to, and the change of that figure. Without it the section shows no such lines. */
  readonly throughBudgets?: ThroughSettings
  /** Called after a picked path was taken away, which the key counts: the chrome then asks main for the key again. */
  readonly changed?: () => void
}

/** The origin a request names, or null when it is not the canonical origin of an address. */
export function originOf (value: unknown): string | null {
  return typeof value === 'string' && originFromUrl(value) === value ? value : null
}

/** The patterns a row offered, or null when the field is not a short list of strings. */
function patternsOf (value: unknown): readonly string[] | null {
  return Array.isArray(value) && value.length <= MAX_PATTERNS && value.every((item) => typeof item === 'string') ? value as string[] : null
}

/** The most patterns a manifest may declare for one capability (`manifest.ts`), so a longer list is not a row Orivon drew. */
const MAX_PATTERNS = 256

/** Why each listed tunnel cannot be chosen for the app now, for the options of its card. */
function blockedKinds (routes: AppRoutes, origin: string, tunnels: readonly TunnelView[]): Partial<Record<AppTunnel, AppTunnelBlock>> {
  const blocked: Partial<Record<AppTunnel, AppTunnelBlock>> = {}
  for (const { key, state } of tunnels) {
    const why = state === 'off' || state === 'missing' ? state : routes.blockedFor(origin, key)
    if (why !== undefined) blocked[key] = why
  }
  return blocked
}

/** What the card of an app is told about its tunnel: what the route is doing, the tunnel it uses, the tunnels it lists and why one cannot be chosen. */
function routeOf (routes: AppRoutes, origin: string): { state: RouteState, via: AppTunnel | null, blocked: Partial<Record<AppTunnel, AppTunnelBlock>>, unreadable: boolean, tunnels: readonly TunnelView[] } {
  const via = routes.kindOf(origin)
  const tunnels = routes.tunnels(via)
  return { state: routes.stateOf(origin), via, blocked: blockedKinds(routes, origin, tunnels), unreadable: routes.unreadable(), tunnels }
}

/** What a row says of the site beyond its name: the bundle kept offline, the address as the address bar shows it, and its remembered icon. */
async function shownFor (deps: AppsDeps, origin: string): Promise<{ keptOffline: Awaited<ReturnType<AppsDeps['keptOffline']>>, display: string, icon: string | null }> {
  return { keptOffline: await deps.keptOffline(origin), display: formatOriginForDisplay(origin), icon: deps.iconFor(ADDRESSES.displayOrigin(origin)) }
}

export function appsDomain (deps: AppsDeps): InternalDomain {
  return {
    pages: ['settings'],
    handle: async (command) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as AppsRequest
      switch (request.type) {
        case 'list': {
          const listed = await deps.permissions.list()
          // An app that holds nothing and remembers a refusal is on the card list too, though the grant list leaves it out.
          const { budgets, throughBudgets } = deps
          const idle = await (budgets === undefined && throughBudgets === undefined
            ? deps.switches.idleApps(new Set(listed.map((app) => app.origin)))
            : deps.switches.idleApps(new Set(listed.map((app) => app.origin)), (origin) => (budgets?.rowsFor(origin).length ?? 0) > 0 || (throughBudgets?.rowsFor(origin).length ?? 0) > 0))
          const known = new Set([...listed.map((app) => app.origin), ...idle.map((app) => app.origin)])
          // A kept bundle with no grant and no remembered refusal is still a site the person has: it must not vanish from the list.
          const pinnedOnly = (await deps.pinnedOrigins()).filter((origin) => !known.has(origin))
          const kept = await Promise.all(pinnedOnly.map(async (origin) => ({ origin, appName: (await deps.keptName(origin)) ?? origin })))
          const apps = [...listed, ...[...idle, ...kept].map(({ origin, appName }) => ({ origin, appName, rows: [], pickedPathRows: [] }))]
          const withStorage = await Promise.all(apps.map(async ({ rows: _held, ...app }) => ({ ...app, ...await shownFor(deps, app.origin), capabilityRows: await deps.switches.rowsFor(app.origin), ...(deps.budgets === undefined ? {} : { budgets: deps.budgets.rowsFor(app.origin) }), ...(deps.throughBudgets === undefined ? {} : { throughBudgets: deps.throughBudgets.rowsFor(app.origin) }), deviceRows: deps.devices.rows(app.origin), linkSchemes: deps.links.schemesOf(app.origin), siteRows: deps.answers?.rowsFor(app.origin).filter((row) => row.value !== 'default').map(({ kind, label, value }) => ({ kind, label, value })) ?? [], route: routeOf(deps.routes, app.origin), storage: await orivonStorageFor(deps.userDataPath, app.origin, undefined, undefined) })))
          return { apps: withStorage, identity: await deps.identity() }
        }
        case 'setCapability': {
          const origin = originOf(request.origin)
          if (origin === null || typeof request.capability !== 'string' || !(isCapabilityKind(request.capability) || request.capability === BARE_WORKER) || typeof request.on !== 'boolean') return { ok: false }
          const shown = request.on ? patternsOf(request.patterns) : []
          if (shown === null) return { ok: false }
          const result = await deps.switches.set(origin, request.capability, request.on, shown)
          // 'stale': the manifest changed since the row was drawn, so the page draws it again before asking.
          return result === 'ok' ? { ok: true } : { ok: false, reason: result }
        }
        case 'revokePickedPath': {
          const origin = originOf(request.origin)
          if (origin === null || typeof request.pickId !== 'string' || request.pickId === '') return { ok: false }
          await deps.permissions.revokePickedPath(origin, request.pickId)
          deps.changed?.()
          return { ok: true }
        }
        case 'forgetDevice': {
          const origin = originOf(request.origin)
          if (origin === null || typeof request.key !== 'string' || request.key === '') return { ok: false }
          return { ok: deps.devices.forget(origin, request.key) }
        }
        case 'forgetAnswer': {
          const origin = originOf(request.origin)
          if (origin === null) return { ok: false }
          return { ok: deps.answers?.set(origin, request.kind, 'default') === true }
        }
        case 'forgetLink': {
          const origin = originOf(request.origin)
          if (origin === null || typeof request.scheme !== 'string' || deps.links.get(request.scheme) !== origin) return { ok: false }
          const done = deps.links.forget(request.scheme)
          // A file of the registry that cannot be used refuses the change: the page says so in main's words, not with a bare refusal.
          return typeof done === 'object' ? { ok: false, reason: 'list-unreadable', detail: done.refused } : { ok: done }
        }
        case 'setBudget': {
          // The page names a site, a module's code, a group and a number; nothing else decides a budget, and the broker checks the number again.
          const origin = originOf(request.origin)
          const change = budgetChangeOf(request)
          if (origin === null || change === null || deps.budgets === undefined) return { ok: false }
          try {
            return { ok: deps.budgets.set(origin, change) }
          } catch (error) {
            console.error('[apps] a daily budget could not be changed:', error)
            return { ok: false }
          }
        }
        case 'setBudgetThrough': {
          // The page names a site, the metered group's code and group, and a number; the integration is main's to find, and no limit is no answer here.
          const origin = originOf(request.origin)
          const change = throughChangeOf(request)
          if (origin === null || change === null || deps.throughBudgets === undefined) return { ok: false }
          try {
            return { ok: deps.throughBudgets.set(origin, change) }
          } catch (error) {
            console.error('[apps] a site\'s figure through an integration could not be changed:', error)
            return { ok: false }
          }
        }
        case 'setRoute': {
          const origin = originOf(request.origin)
          const kind = request.kind
          if (origin === null || (kind !== null && !isKnownTunnel(kind))) return { ok: false }
          // A tunnel needs to be on, the person's proxy needs an address, and the app has to be held in the cache; giving one up never waits on either.
          if (kind !== null && (deps.routes.blockedFor(origin, kind) !== undefined || !isOffered(deps.routes.tunnels(kind), kind))) return { ok: false }
          // A choice that could not be kept is reported, never shown as made.
          try {
            await deps.routes.set(origin, kind)
          } catch (error) {
            console.error('[apps] a route could not be switched:', error)
            return { ok: false }
          }
          return { ok: true }
        }
        default:
          return undefined
      }
    }
  }
}
