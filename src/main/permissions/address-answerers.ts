import { profileForTab, tabChoiceOfContents, type TabTunnelChoice } from '../route/tab-tunnel.js'
import { kindOfProfile, type Profile } from '../route/site-partition.js'
import { NAME_ROUTER, type DecisionRoute, type HostAnswer } from '../../protocols/name-router.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { nodeRowsOf } from '../verifier/name-evidence.js'
import type { NodeRowOf, ResolverRow } from '../verifier/name-evidence.js'
import type { SubsystemContext } from '../registry.js'

/** The route of a website on no tunnel: the name front carries the sessions that follow the system, and asks the chain on the host's own road (`ask-route.ts`). */
const FOLLOWS_SYSTEM = Object.freeze({ route: undefined })

/** What `addressAnswerersOf` reads, each answer asked when used. */
export interface AddressAnswererDeps {
  /** What the name router holds of the answer to `host` on `route` (`NameRouter.answerOf`): the decision, and the rows that gave it when it was an address. */
  readonly answerOf: (host: string, route: DecisionRoute) => HostAnswer
  /** Whether the name router puts `host` on the integration path. */
  readonly onIntegrationPath: (host: string) => boolean
  readonly entries: () => readonly Pick<IntegrationEntry, 'id' | 'name'>[]
  /** The route the front that carries `origin`'s requests asks on, undefined when that front decides no host. */
  readonly askRouteOf: (origin: string) => { readonly route: DecisionRoute } | undefined
  /** The profile the website's own route entry calls for (`RouteHub.profileFor`). */
  readonly profileFor: (origin: string) => Profile | undefined
  readonly isApp: (origin: string) => boolean
  /** The tunnel choice of the tab showing web contents `webContentsId` (`tabChoiceOfContents`). */
  readonly choiceOfContents: (webContentsId: number) => TabTunnelChoice | undefined
  /** What the name router answered for the host of the document the tab `webContentsId` shows at `origin`, as it did when the document's main frame was answered (`DocumentLoads.answerShown`). */
  readonly shownAnswer: (webContentsId: number, origin: string) => HostAnswer | undefined
  /** The registry row of the node a handle on an answer's `provedBy` stands for; absent, every handle is one this browser does not hold. */
  readonly nodeRowOf?: NodeRowOf
}

/** How a page that loaded through an address answer is known not to be held to any integration: `address` when the answer was an address and no row can be named for it, `undecided` when no decision stands to say how the page loaded. */
export type UnprovenAnswer = 'address' | 'undecided'

/** The host of a web origin, or undefined for any other address. */
function webHostOf (origin: string): string | undefined {
  try {
    const url = new URL(origin)
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '' ? url.hostname : undefined
  } catch {
    return undefined
  }
}

/**
 * The answer the page at `origin` was loaded under: the one noted when the tab's document was answered, which stays as long as the document shows whatever the router forgets
 * after, or else what the router holds now for the route of the front that carries the tab. Each decision is filed under the route of that front: a tab with no tunnel choice is
 * carried by its website's front, or by the name front of the sessions that follow the system when the website is on no tunnel; a tab with one by the profile that choice gives the
 * website. An installed app and a page the direct profile carries have no front that decides a host, so they have none.
 */
function answerOfPage (deps: AddressAnswererDeps, origin: string, webContentsId: number | undefined): { readonly host: string, readonly answer: HostAnswer } | undefined {
  const host = webHostOf(origin)
  if (host === undefined || deps.isApp(origin)) return undefined
  const shown = webContentsId === undefined ? undefined : deps.shownAnswer(webContentsId, origin)
  if (shown !== undefined) return { host, answer: shown }
  const route = routeOf(deps, origin, webContentsId === undefined ? undefined : deps.choiceOfContents(webContentsId))
  return route === null ? undefined : { host, answer: deps.answerOf(host, route) }
}

/** The integrations that answered the host of a page with the address of its server, as the tab asked, and for as long as the tab shows that document. */
export function addressAnswerersOf (deps: AddressAnswererDeps): (origin: string, webContentsId?: number) => readonly { readonly row: string, readonly name: string }[] {
  return (origin, webContentsId) => {
    const found = answerOfPage(deps, origin, webContentsId)
    if (found === undefined || found.answer.rows.length === 0) return []
    const names = new Map(deps.entries().map((entry) => [entry.id, entry.name]))
    return found.answer.rows.map((row) => ({ row, name: names.get(row) ?? row }))
  }
}

/**
 * The rows of the nodes the page's address answer was proven through: the nodes the answering resolver's own reads went through, which hold the page to what they are rated at as the
 * resolver's row does, and whichever of them the person put above the others. A node this browser no longer holds is named as one nobody rated, never left out.
 */
export function addressProvedByOf (deps: AddressAnswererDeps): (origin: string, webContentsId?: number) => readonly ResolverRow[] {
  return (origin, webContentsId) => {
    const found = answerOfPage(deps, origin, webContentsId)
    return found?.answer.provedBy === undefined ? [] : nodeRowsOf(found.answer.provedBy, deps.nodeRowOf ?? (() => undefined)) ?? []
  }
}

/**
 * Whether the page on the integration path rests on an answer nothing names, so that it is held to no integration's rating unless it is held as unproven: the address answer
 * that no row is named for, or no decision at all for a name the person's integrations take. A page whose answer is a decision for content or for the engine is neither.
 */
export function unprovenAnswerOf (deps: AddressAnswererDeps): (origin: string, webContentsId?: number) => UnprovenAnswer | undefined {
  return (origin, webContentsId) => {
    const found = answerOfPage(deps, origin, webContentsId)
    if (found === undefined || found.answer.rows.length > 0) return undefined
    if (found.answer.decision === 'address') return 'address'
    return found.answer.decision === undefined && deps.onIntegrationPath(found.host) ? 'undecided' : undefined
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

/** The deps over the browser's name router, its registry and its routes, each read when used so the order the subsystems start in does not matter. `shownAnswer` is what the tabs' documents noted. */
function depsFor (ctx: Pick<SubsystemContext, 'integrations' | 'routes'>, shownAnswer: AddressAnswererDeps['shownAnswer'], nodeRowOf?: NodeRowOf): AddressAnswererDeps {
  return {
    answerOf: (host, route) => NAME_ROUTER.answerOf(host, route),
    onIntegrationPath: (host) => NAME_ROUTER.pathOf(host) === 'integration',
    entries: () => ctx.integrations?.entries() ?? [],
    askRouteOf: (origin) => ctx.routes?.hub.isRouted(origin) === true ? ctx.routes.hub.askRouteOf(origin) : FOLLOWS_SYSTEM,
    profileFor: (origin) => ctx.routes?.hub.profileFor(origin),
    isApp: (origin) => ctx.routes?.hub.isApp(origin) === true,
    choiceOfContents: tabChoiceOfContents,
    shownAnswer,
    ...(nodeRowOf === undefined ? {} : { nodeRowOf })
  }
}

/** `addressAnswerersOf` over the browser's name router, its registry and its routes. */
export function addressAnswerersFor (ctx: Pick<SubsystemContext, 'integrations' | 'routes'>, shownAnswer: AddressAnswererDeps['shownAnswer'] = () => undefined): ReturnType<typeof addressAnswerersOf> {
  return addressAnswerersOf(depsFor(ctx, shownAnswer))
}

/** `addressProvedByOf` over the same, and the node rows the verifier host was told of. */
export function addressProvedByFor (ctx: Pick<SubsystemContext, 'integrations' | 'routes'>, shownAnswer: AddressAnswererDeps['shownAnswer'], nodeRowOf: NodeRowOf): ReturnType<typeof addressProvedByOf> {
  return addressProvedByOf(depsFor(ctx, shownAnswer, nodeRowOf))
}

/** `unprovenAnswerOf` over the same. */
export function unprovenAnswerFor (ctx: Pick<SubsystemContext, 'integrations' | 'routes'>, shownAnswer: AddressAnswererDeps['shownAnswer'] = () => undefined): ReturnType<typeof unprovenAnswerOf> {
  return unprovenAnswerOf(depsFor(ctx, shownAnswer))
}
