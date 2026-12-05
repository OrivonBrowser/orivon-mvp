import { profileForTab, tabChoiceOfContents, type TabTunnelChoice } from '../route/tab-tunnel.js'
import { kindOfProfile, type Profile } from '../route/site-partition.js'
import { NAME_ROUTER, type DecisionRoute, type HostAnswer } from '../../protocols/name-router.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { entryProvides, entryUses } from '../../integrations/dependency-graph.js'
import { satisfiesCode } from '../../broker/policy/standard-code.js'
import type { StandardRegistryView } from '../../standards/registry.js'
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
  /** Whether the row declares a code of a node it reads through (`usesChainNode`); absent, no row does. */
  readonly readsThroughNode?: (row: string) => boolean
}

/** The row an address answer is held to when the resolver that gave it reads through nodes and the answer names none: `node:` with no handle, which no row of the registry or the load order can be, so it is rated as no row is. */
export const UNNAMED_NODES_ROW = 'node:'

/** What the page's trust calls the nodes an address answer was read through when it names none. */
export const UNNAMED_NODES = 'the nodes the name resolver read through, which its answer does not name'

/**
 * Whether the row's declaration uses a code of a node of a chain, the kind of node whose answers a resolver's reads are proved through (`provedBy`): decided from the codes it declares, never
 * from who the row is. With no registry of standards to say which codes are nodes', a row that uses any code may be one.
 */
export function usesChainNode (entry: IntegrationEntry, view: Pick<StandardRegistryView, 'lookup'> | undefined): boolean {
  return entryUses(entry).some(({ code }) => view === undefined || view.lookup(code)?.nodeKind === 'chain')
}

/**
 * Whether the row is itself a node of a chain: it provides a code of one. A resolver that reaches such a row through another code the row provides reads through a node, though the row uses none.
 * With no registry of standards to say which codes are nodes', a row that provides any code may be one.
 */
function providesChainNode (entry: IntegrationEntry, view: Pick<StandardRegistryView, 'lookup'> | undefined): boolean {
  return entryProvides(entry).some((code) => view === undefined || view.lookup(code)?.nodeKind === 'chain')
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
 * resolver's row does, and whichever of them the person put above the others. A node this browser no longer holds is named as one nobody rated, never left out. An address answer that names
 * none, from a row that could have given it and declares a code of a node, is held as one that no node proved (`UNNAMED_NODES_ROW`): the router names an answer's nodes only while the answer it repeats
 * stands, so what it holds never says that a resolver which reads through nodes read through none.
 */
export function addressProvedByOf (deps: AddressAnswererDeps): (origin: string, webContentsId?: number) => readonly ResolverRow[] {
  return (origin, webContentsId) => {
    const found = answerOfPage(deps, origin, webContentsId)
    if (found === undefined) return []
    const { decision, rows, provedBy } = found.answer
    if (provedBy !== undefined && provedBy.length > 0) return nodeRowsOf(provedBy, deps.nodeRowOf ?? (() => undefined)) ?? []
    return decision === 'address' && rows.some((row) => deps.readsThroughNode?.(row) === true) ? [{ row: UNNAMED_NODES_ROW, name: UNNAMED_NODES }] : []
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

/** What the deps read of the app's context: the registry of integrations and the routes, and the registry of standards that says which codes are a node's. */
type AnswererContext = Pick<SubsystemContext, 'integrations' | 'routes'> & Partial<Pick<SubsystemContext, 'standards'>>

/** The deps over the browser's name router, its registry and its routes, each read when used so the order the subsystems start in does not matter. `shownAnswer` is what the tabs' documents noted. */
function depsFor (ctx: AnswererContext, shownAnswer: AddressAnswererDeps['shownAnswer'], nodeRowOf?: NodeRowOf): AddressAnswererDeps {
  return {
    answerOf: (host, route) => NAME_ROUTER.answerOf(host, route),
    onIntegrationPath: (host) => NAME_ROUTER.pathOf(host) === 'integration',
    entries: () => ctx.integrations?.entries() ?? [],
    askRouteOf: (origin) => ctx.routes?.hub.isRouted(origin) === true ? ctx.routes.hub.askRouteOf(origin) : FOLLOWS_SYSTEM,
    profileFor: (origin) => ctx.routes?.hub.profileFor(origin),
    isApp: (origin) => ctx.routes?.hub.isApp(origin) === true,
    choiceOfContents: tabChoiceOfContents,
    shownAnswer,
    ...(nodeRowOf === undefined ? {} : { nodeRowOf }),
    readsThroughNode: readsThroughNodeFor(ctx)
  }
}

/** How many integrations deep a used code is followed to the integrations that provide it: the resolver's providers, theirs, and theirs. */
const MAX_CODE_DEPTH = 3

/**
 * Whether the entry reads through a node of a chain: it uses a code of one itself (`usesChainNode`), or it uses a code that an integration of `entries` provides and that one reads through a
 * node, or is a node itself (it provides a code of one), to `MAX_CODE_DEPTH` integrations deep. A resolver that reads a chain through another integration's code answers from its cache without a node in its own declaration, so its
 * answer is held as the nodes it may have read through are. Decided from the codes the declarations use and provide, never from who a row is; each integration is followed once, so a loop ends.
 * A chain longer than the bound is held as a node read: providers the walk reached and did not look at are not known to read through none. So is a used code that no installed integration
 * provides, optional or not: the resolver's cache may have been filled while a provider that read through a node was installed, and removing it leaves the cache and nothing to look at. A code
 * whose only provider is the integration that uses it is such a code: it names no other integration the walk could look at.
 * What the rule leaves, since it decides from what is installed now: a used code whose only provider is a replacement that reads no node is met, so a cache the removed provider filled while it
 * read through one is not held; and a loop back to the resolver the walk began with is not counted, so a provider the resolver uses, that uses a code only the resolver provides, is not held
 * by it. Nothing in either reads a node as installed now, and an integration of the loop that does is found when the walk reaches it.
 * Such a page is held at Level 2 at most for as long as a use is unmet.
 */
export function readsThroughNodeVia (entry: IntegrationEntry, entries: readonly IntegrationEntry[], view: Pick<StandardRegistryView, 'lookup'> | undefined): boolean {
  const seen = new Set<string>([entry.id])
  let level: readonly IntegrationEntry[] = [entry]
  for (let depth = 0; depth <= MAX_CODE_DEPTH && level.length > 0; depth += 1) {
    // A provider reached through a code it provides is a node when it provides a code of one, whatever it uses; the entry the walk began with is the resolver, never the node it reads.
    if (level.some((each) => usesChainNode(each, view) || (depth >= 1 && providesChainNode(each, view)))) return true
    const next: IntegrationEntry[] = []
    for (const each of level) {
      for (const { code } of entryUses(each)) {
        const providers = entries.filter((provider) => entryProvides(provider).some((provided) => satisfiesCode(provided, code)))
        // A code nobody but the integration that uses it provides is unmet, the resolver the walk began with included: it is no provider to look at, and a cache filled under the code may have come through a node.
        if (providers.every((provider) => provider.id === each.id)) return true
        for (const provider of providers) {
          if (seen.has(provider.id)) continue
          seen.add(provider.id)
          next.push(provider)
        }
      }
    }
    level = next
  }
  return level.length > 0
}

/**
 * Whether the row of the registry reads through a node (`readsThroughNodeVia`), read when asked. A row the registry does not hold reads through none, and is rated as no row is.
 * It is how an answer that names no node is told from one whose resolver reads through none: an address answer (`addressProvedByOf`) and a record (`site-trust-reader.ts`) alike.
 */
export function readsThroughNodeFor (ctx: AnswererContext): (row: string) => boolean {
  return (row) => {
    const entries = ctx.integrations?.entries() ?? []
    const entry = entries.find((each) => each.id === row)
    return entry !== undefined && readsThroughNodeVia(entry, entries, ctx.standards?.view)
  }
}

/** `addressAnswerersOf` over the browser's name router, its registry and its routes. */
export function addressAnswerersFor (ctx: AnswererContext, shownAnswer: AddressAnswererDeps['shownAnswer'] = () => undefined): ReturnType<typeof addressAnswerersOf> {
  return addressAnswerersOf(depsFor(ctx, shownAnswer))
}

/** `addressProvedByOf` over the same, and the node rows the verifier host was told of. */
export function addressProvedByFor (ctx: AnswererContext, shownAnswer: AddressAnswererDeps['shownAnswer'], nodeRowOf: NodeRowOf): ReturnType<typeof addressProvedByOf> {
  return addressProvedByOf(depsFor(ctx, shownAnswer, nodeRowOf))
}

/** `unprovenAnswerOf` over the same. */
export function unprovenAnswerFor (ctx: AnswererContext, shownAnswer: AddressAnswererDeps['shownAnswer'] = () => undefined): ReturnType<typeof unprovenAnswerOf> {
  return unprovenAnswerOf(depsFor(ctx, shownAnswer))
}
