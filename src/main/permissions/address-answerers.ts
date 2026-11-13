import { profileForTab, tabChoiceOfContents, type TabTunnelChoice } from '../route/tab-tunnel.js'
import { kindOfProfile, type Profile } from '../route/site-partition.js'
import { NAME_ROUTER, type DecisionRoute } from '../../protocols/name-router.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { SubsystemContext } from '../registry.js'

/** The route of a website on no tunnel: the name front carries the sessions that follow the system, and asks the chain on the host's own road (`ask-route.ts`). */
const FOLLOWS_SYSTEM = Object.freeze({ route: undefined })

/** What `addressAnswerersOf` reads, each answer asked when used. */
export interface AddressAnswererDeps {
  /** The rows the name router holds as having answered `host` with an address on `route` (`NameRouter.answeredBy`). */
  readonly answeredBy: (host: string, route: DecisionRoute) => readonly string[]
  readonly entries: () => readonly Pick<IntegrationEntry, 'id' | 'name'>[]
  /** The route the front that carries `origin`'s requests asks on, undefined when that front decides no host. */
  readonly askRouteOf: (origin: string) => { readonly route: DecisionRoute } | undefined
  /** The profile the website's own route entry calls for (`RouteHub.profileFor`). */
  readonly profileFor: (origin: string) => Profile | undefined
  readonly isApp: (origin: string) => boolean
  /** The tunnel choice of the tab showing web contents `webContentsId` (`tabChoiceOfContents`). */
  readonly choiceOfContents: (webContentsId: number) => TabTunnelChoice | undefined
}

/**
 * The integrations that answered the host of a page with the address of its server, as the tab asked: each decision is filed under the route
 * of the front that carried the request. A tab with no tunnel choice is carried by its website's front, or by the name front of the sessions that
 * follow the system when the website is on no tunnel; a tab with one by the profile that choice gives the website. An installed app and a page the direct profile carries have no front that decides a host, so they name none.
 */
export function addressAnswerersOf (deps: AddressAnswererDeps): (origin: string, webContentsId?: number) => readonly { readonly row: string, readonly name: string }[] {
  return (origin, webContentsId) => {
    let host: string
    try {
      const url = new URL(origin)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return []
      host = url.hostname
    } catch {
      return []
    }
    if (host === '' || deps.isApp(origin)) return []
    const route = routeOf(deps, origin, webContentsId === undefined ? undefined : deps.choiceOfContents(webContentsId))
    if (route === null) return []
    const rows = deps.answeredBy(host, route)
    if (rows.length === 0) return []
    const names = new Map(deps.entries().map((entry) => [entry.id, entry.name]))
    return rows.map((row) => ({ row, name: names.get(row) ?? row }))
  }
}

/** The route the page's decisions are filed under, or null when the front that carries it files none. */
function routeOf (deps: AddressAnswererDeps, origin: string, choice: TabTunnelChoice | undefined): DecisionRoute | null {
  if (choice === undefined) {
    const asks = deps.askRouteOf(origin)
    return asks === undefined ? null : asks.route
  }
  const profile = profileForTab(choice, origin, deps.profileFor(origin))
  if (profile === 'direct') return null
  return profile === undefined ? undefined : kindOfProfile(profile)
}

/** `addressAnswerersOf` over the browser's name router, its registry and its routes, each read when used so the order the subsystems start in does not matter. */
export function addressAnswerersFor (ctx: Pick<SubsystemContext, 'integrations' | 'routes'>): ReturnType<typeof addressAnswerersOf> {
  return addressAnswerersOf({
    answeredBy: (host, route) => NAME_ROUTER.answeredBy(host, route),
    entries: () => ctx.integrations?.entries() ?? [],
    askRouteOf: (origin) => ctx.routes?.hub.isRouted(origin) === true ? ctx.routes.hub.askRouteOf(origin) : FOLLOWS_SYSTEM,
    profileFor: (origin) => ctx.routes?.hub.profileFor(origin),
    isApp: (origin) => ctx.routes?.hub.isApp(origin) === true,
    choiceOfContents: tabChoiceOfContents
  })
}
