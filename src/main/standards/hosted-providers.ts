// Wires the providers of integrations that run in a host of their own, as a page or as a component: one channel hub over the
// integration host's pool, the broker's doors for an integration's principal and the router, and the factory the registry's table
// asks for the provider of an installed row.
import { offeringSite } from '../../integrations/claimed-schemes.js'
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { Integration } from '../../contracts/index.js'
import { hostCodesOf, isWalletDeclaration, providesOf, usesOf } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { allowedTabChoice } from '../route/site-routes.js'
import type { TunnelKind } from '../route/route-state.js'
import { choiceOfPage, tabKindShowing, tunnelForTab } from '../route/tab-tunnel.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import { hostedSiteOf, keepsThrough, unowedPartitionOf } from './hosted-partition.js'
import { createChannelHub } from '../integration-host/channel-hub.js'
import { fileLedger } from '../integration-host/forget-ledger.js'
import { setForgetOwedReader } from '../diagnostics/forget-owed-hook.js'
import { createForgetSender } from '../integration-host/forget-sender.js'
import type { ForgetSender } from '../integration-host/forget-sender.js'
import { forgetEvents } from '../verifier/forget-events.js'
import { retiredSpaces } from '../verifier/retired-spaces.js'
import type { ChannelHub } from '../integration-host/channel-hub.js'
import type { EndedIds } from '../integration-host/forget-ids.js'
import type { HostLogSink } from '../integration-host/channel.js'
import { hostLabel, labelledSink } from '../integration-host/host-label.js'
import { integrationNotOff } from '../integration-host/integration-off.js'
import { agentsOn } from '../integrations/agent-switch.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { declaresListener, reachesNode, runsPrograms } from '../integrations/declared-sockets.js'
import { ANSWERS_ON_CALL_ROUTE, opensConnection } from '../integrations/reach-tables.js'
import type { SubsystemContext } from '../registry.js'
import { nodesMayServeTunnelSites } from '../verifier/node-route.js'
import { accountDoor } from '../wallet/account-door-seat.js'
import { createAgentCounts } from '../agent-floor/counts.js'
import { createAgentGate } from '../agent-floor/gate.js'
import { agentAsks, agentReads, modeOf, seatAgentFloors, setMode } from '../agent-floor/seat.js'
import { decodeFacts } from './builtin-decoders.js'
import { serveRoute, servedTunnel } from './serve-check.js'
import type { ServeCheckDeps } from './serve-check.js'
import { originOf } from './builtin-providers/environment.js'
import { TUNNEL_HOLDS } from '../integration-host/tunnel-holds.js'
import { firstAnswering, followedCodeOf } from './followed-code.js'
import { createIntegrationProvider } from './integration-provider.js'
import type { IntegrationProviderOptions } from './integration-provider.js'
import { onlyReads } from './only-reads.js'
import type { CodeProvider, ServedParties } from './standard-router.js'
import type { StandardsService } from './standards-service.js'

export interface HostedProviders {
  /** The provider of an installed row that runs as a page or a component in its own host, or undefined for any other row. */
  readonly providerFor: (entry: IntegrationEntry) => CodeProvider | undefined
  readonly hub: ChannelHub
}

const hubs = new WeakMap<StandardsService, ChannelHub>()
const made = new WeakMap<StandardsService, HostedProviders>()

const senders = new WeakMap<StandardsService, ForgetSender>()

/**
 * The sender of what the browser retired to the hosts started for `standards`: a removal tells it the integration is gone, so nothing is owed to it any more. `owes` is read by tests alone: the browser's own refusal
 * of a stamp still owed is `unowedPartitionOf`, which asks the sender directly.
 */
export const hostedForgetsOf = (standards: StandardsService): Pick<ForgetSender, 'released' | 'owes'> | undefined => senders.get(standards)

/** The channels of the hosts started for `standards`: an install tests a node through one, and a test build asks a host directly rather than through the router. */
export const hostedChannelsOf = (standards: StandardsService): Pick<ChannelHub, 'channelFor' | 'expecting' | 'openGui'> | undefined => hubs.get(standards)

/** What the bookkeeping of the spaces handed to hosts is wired from (`hosted-wiring.ts`): the sender that tells a host what was retired, and the names of the spaces a call is kept in. */
export interface HostedWiring {
  readonly partitionOf?: IntegrationProviderOptions['partitionOf']
  /** Names the id of the site a call serves for the host that answers it (`IntegrationProviderOptions.siteIdFor`). */
  readonly siteIdFor?: IntegrationProviderOptions['siteIdFor']
  /** The ids a Delete ended, which the sender of every retirement tells beside the stamps (`createForgetSender`). */
  readonly siteIds?: EndedIds
  readonly spacesFile?: string
  readonly replaceSalt?: () => void
}

/**
 * The providers of `standards`, made on the first ask and the same ones after: the install of the packages a build carries tests each node in a host, through this hub, before
 * the rest of the start has wired the standards, and the wiring then takes the hub that test used, so one host is never reached through two hubs. The ask that makes them gives the
 * `wiring` they are made with, so it is the same whichever ask comes first.
 */
export function hostedProvidersOf (ctx: SubsystemContext, standards: StandardsService, wiring: HostedWiring = {}): HostedProviders {
  const held = made.get(standards)
  if (held !== undefined) return held
  const created = createHostedProviders(ctx, standards, undefined, wiring.partitionOf, wiring.spacesFile, wiring.replaceSalt, wiring.siteIdFor, wiring.siteIds)
  made.set(standards, created)
  return created
}

/** For each module code a declaration provides, the groups of functions the codes it names cover: a profile covers fewer than its module. */
export function groupsProvided (provided: readonly string[], view: Pick<StandardRegistryView, 'groupsFor'>): Readonly<Record<string, readonly string[]>> {
  const byModule = new Map<string, Set<string>>()
  for (const code of provided) {
    const module = moduleCodeOf(code)
    if (module === undefined) continue
    const groups = byModule.get(module) ?? new Set<string>()
    for (const group of view.groupsFor(code)) groups.add(group)
    byModule.set(module, groups)
  }
  return Object.fromEntries([...byModule].map(([module, groups]) => [module, [...groups]]))
}

/**
 * What the route hub says of whom a call serves, for the checks that keep a read on the route of the party it serves: whether `origin` is an
 * installed app the person routed, and the tunnel a website has of its own. Read at each call, as the routes are published after the standards.
 */
export function servedByRoutes (ctx: Pick<SubsystemContext, 'routes'>): Pick<ServeCheckDeps, 'routedApp' | 'siteTunnel'> {
  return {
    routedApp: (origin) => ctx.routes?.hub.isApp(origin) === true && ctx.routes.hub.isRouted(origin),
    siteTunnel: (origin) => { const profile = ctx.routes?.hub.profileFor(origin); return profile === 'direct' ? undefined : profile }
  }
}

/** What the checks of a call read: the route hub, the registry's rows to tell a network node's host from any other, and the integrations a site runs for itself. */
type RouteReads = Pick<SubsystemContext, 'routes'> & Partial<Pick<SubsystemContext, 'integrations' | 'onTheFly'>>

/**
 * The tunnel choice a call follows: that of the page it serves. What a site's own integration asks with no page behind it follows the tunnel its site is shown or was last opened through (`tabKindShowing`): it is
 * the site's code, running for the site's open pages alone, and would otherwise ask directly for a site that is only open in a tunnel. An installed integration has a route of its own.
 */
function choiceServed (ctx: RouteReads, parties: ServedParties): TabTunnelChoice | undefined {
  if (parties.sender !== undefined) return allowedTabChoice(choiceOfPage(parties.sender))
  const root = (parties.onBehalfOf ?? parties.caller) as Principal
  const site = ctx.onTheFly?.runningOf(root)?.origin
  return site === undefined ? undefined : tabKindShowing(site)
}

/** The checks of a call that serves `parties`: a page in a tunnel is served through it, whatever entry the website has of its own and whatever its tab shows by now, so they follow the page the call serves. */
function callChecks (ctx: RouteReads, ownTunnel: ServeCheckDeps['ownTunnel'], parties: ServedParties, mustBeGated?: ServeCheckDeps['mustBeGated']): ServeCheckDeps {
  const choice = choiceServed(ctx, parties)
  return { ...servedByRoutes(ctx), ownTunnel, ...(mustBeGated === undefined ? {} : { mustBeGated }), siteTunnel: (origin) => tunnelForTab(choice, origin, ctx.routes?.hub.profileFor(origin)), nodeRoute: (principal) => nodeRouteOf(ctx, principal) }
}

/** The route of the nodes setting for `principal`, when it is the host of a network node: what its own-behalf calls, and the calls made inside them, are served on (`ServeCheckDeps.nodeRoute`); undefined for any other principal. */
function nodeRouteOf (ctx: RouteReads, principal: string): { readonly tunnel: TunnelKind | undefined } | undefined {
  const isNode = (ctx.integrations?.entries() ?? []).some((entry) => entry.principal === principal && entry.type === 'network-node')
  return isNode ? { tunnel: ctx.routes?.hub.hostKindBySetting(principal) } : undefined
}

/**
 * The tunnel whose instance must answer a call that serves `parties`, or undefined for the host whose own requests leave by `ownTunnel`. Throws `unavailable` when no host can (`serveRoute`).
 */
function routeOfCall (ctx: RouteReads, ownTunnel: ServeCheckDeps['ownTunnel'], parties: ServedParties, mustBeGated?: ServeCheckDeps['mustBeGated']): TunnelKind | undefined {
  return serveRoute(callChecks(ctx, ownTunnel, parties, mustBeGated), parties)
}

/**
 * The tunnel the own host of `principal` counts as being on: the one the person's setting puts it on, and only while the entry of its site says the same. A call the host makes on its own behalf is routed
 * by its callee from the entry of the host's site alone, never by what the whole browser put the host on, so a host on a tunnel by that alone has no tunnel here: a call that serves the tunnel goes to an
 * instance on it, or to no host. A network node (`isNode`) is on the route of the person's setting for nodes, which is no site's entry, and it declares what its sockets are for: it keeps the setting's route.
 */
function ownTunnelOf (ctx: Pick<SubsystemContext, 'routes'>, principal: string, isNode = false): TunnelKind | undefined {
  const own = ctx.routes?.hub.hostKindBySetting(principal)
  if (isNode) return own
  const origin = originOf(principal as Principal)
  return own !== undefined && origin !== undefined && servedByRoutes(ctx).siteTunnel(origin) === own ? own : undefined
}

/**
 * What an own host that answers a call is held to once the call serves a tunnel (`IntegrationProviderOptions.holding`): the call is a hold on the host for as long as it lasts, and a move of the host's route ends the host.
 * Asked only for a call `serves` left to the own host, whose route is then the one the call serves.
 */
function holdsCall (ctx: RouteReads, principal: Principal): NonNullable<IntegrationProviderOptions['holding']> {
  return (parties, moved) => servedTunnel(callChecks(ctx, () => undefined, parties), parties) === undefined ? undefined : TUNNEL_HOLDS.begin(principal, moved)
}

/**
 * Whether a call that serves a website on `tunnel` must go to an instance of a declaration whose reach `reaches` answers: the own host's loopback is open and an instance's is gated, so a declaration that reaches a program on this
 * computer is not answered by its own host for a tunnel the nodes do not serve (`nodesMayServeTunnelSites`), even when that host leaves by it.
 */
const gatedFor = (reaches: () => boolean): NonNullable<ServeCheckDeps['mustBeGated']> => (tunnel) => reaches() && !nodesMayServeTunnelSites(tunnel)

/**
 * What a site's own integration (`onTheFly`) is held to: it runs for its site alone, on the route its site leaves by, and has no instance on another. A call that serves a website on a tunnel that route is not
 * (the website's own, or a tab's choice) is refused `unavailable` before the host is asked, so the router's walk goes on to a provider that has an instance, and nothing it opens leaves from this computer. `reachesAProgram` says
 * whether the declaration it runs reaches a program on this computer (`reachesNode` of `declared-sockets.ts`, read at each call, and true while it is not known): such an integration has no instance whose loopback is gated either,
 * so a call that serves a tunnel the nodes do not serve is refused even for the tunnel its own host leaves by.
 */
export function ownRouteOnly (ctx: RouteReads, principal: Principal, reachesAProgram: () => boolean, say: (line: string) => void): Pick<IntegrationProviderOptions, 'serves' | 'holding'> {
  const mustBeGated = gatedFor(reachesAProgram)
  const serves = (parties: ServedParties): TunnelKind | undefined => {
    let route: TunnelKind | undefined
    try {
      route = routeOfCall(ctx, () => ownTunnelOf(ctx, principal), parties, mustBeGated)
    } catch (error) {
      say(`[integration-host] ${principal} was not asked for a call it cannot serve: the call serves an app routed through a tunnel, or websites on two tunnels`)
      throw error
    }
    if (route === undefined) return undefined
    say(`[integration-host] ${principal} was not asked for a call in the ${route} tunnel: it runs for its site alone, so it has no instance on that tunnel`)
    throw fail('unavailable', 'it runs for its site alone, so it has no instance on that tunnel')
  }
  return { serves, holding: holdsCall(ctx, principal) }
}

/**
 * Which host of a hosted integration answers a call, and whom it may answer. Every row that opens a connection of its own is looked at, whatever its type: the sockets it opens leave by its own host's route
 * (`RouteHub.hostKindOf`, which follows a proxy of the system for a node), but the check counts only on the person's setting (`RouteHub.hostKindBySetting`) and, for a row that is not a node, on its site's own entry agreeing
 * with it (`ownTunnelOf`), since a proxy may go before the call ends and the host would then leave directly. So a website on a tunnel of its own, or in a tab with a tunnel choice, is answered by an instance of the host on that tunnel's route when the setting puts the host elsewhere, and a routed app is not served at all. An integration that opens no connection of its own (`opensConnection`) has no socket to route: what it reads it reads through the
 * providers of the codes it uses, and each nested call it makes while serving a call carries that call's parties, tab and tunnel (`nested` in `standards/call-context.ts`, which the channel and the hosted provider
 * keep), so each of those providers checks the same website. It is served whoever asks, as is one that sends nothing out and calls no other code.
 * A type whose call carries what a website's person looked up (`ANSWERS_ON_CALL_ROUTE`: a name resolver, a protocol, a data-gathering source) is looked at as soon as it calls a code, and its own host never answers a call in a tunnel: a
 * call it makes on its own behalf is not nested and carries no tunnel, and the callee picks the route of that call from the caller's own site, which is not the tunnel's. Its instance on the tunnel answers, whose own calls carry the tunnel.
 * A call a network node's host makes on its own behalf, or inside a call another node asked on its own behalf, is routed by the callee on the person's setting for nodes (`nodeRouteOf`) of the node that asked first, not by an entry of its site.
 * A declaration that reaches a program on this computer (`reachesNode`) is answered by an instance, never by the own host, for a website on a tunnel the nodes do not serve (`nodesMayServeTunnelSites`): the own host's
 * loopback is open and an instance's is gated. Where it has no instance (a node) the call is refused.
 * A node that declares `tunnelOnly` answers only a call that serves a tunnel: a call that serves none is refused here, before the host is asked, so the router's walk goes on to the next node and nothing reaches the servers it reads.
 * What the route decided is said once in the log (Rule 19): the instance that answered, or why no host could.
 */
function checkFor (ctx: RouteReads, entry: IntegrationEntry, declaration: Integration, say: (line: string) => void): Pick<IntegrationProviderOptions, 'serves' | 'holding'> {
  const opens = opensConnection({ type: entry.type, declaration })
  const onCallRoute = ANSWERS_ON_CALL_ROUTE.has(entry.type)
  const tunnelOnly = declaration.type === 'network-node' && declaration.tunnelOnly === true
  // Any type that opens a connection of its own is looked at, whichever kind it is: what it opens leaves by its host's route. A type whose call carries what a website's person looked up is looked at as soon as it calls a code too.
  if (!opens && !tunnelOnly && !(onCallRoute && usesOf(declaration).length > 0)) return {}
  // A host that answers names is never counted as leaving by a tunnel, whatever its route: a request it makes on its own behalf carries no tunnel, and a node it calls takes the route of the resolver's own
  // site, which is not the route the host leaves by when that is the whole browser's tunnel. Every call that serves a tunnel goes to its instance, whose own requests carry the tunnel (`ChannelDeps.route`).
  // The setting, and for a row that is not a node its site's own entry agreeing with it: a host on the tunnel only because a proxy applies would leave directly when the proxy goes, in the middle of a call that serves a website on that tunnel.
  const ownTunnel = (): TunnelKind | undefined => entry.principal === undefined || onCallRoute ? undefined : ownTunnelOf(ctx, entry.principal, entry.type === 'network-node')
  const who = entry.principal ?? entry.id
  // A node (a page that declares a port to listen on) has one route and no instance on another: a call that needs one is refused here, before the node is asked.
  const oneRoute = declaresListener(declaration)
  // A program opens connections of its own, on no route of the browser's, so no call that serves a tunnel is answered by a declaration that runs one.
  const program = runsPrograms(declaration)
  // The own host connects to a local port that no route holds; an instance does not, on a tunnel the nodes do not serve. A declaration that reaches a program on this computer is answered by the instance for a website of such a
  // tunnel even when its own host leaves by that tunnel, or refused where it has no instance (a node).
  const mustBeGated = gatedFor(() => reachesNode(declaration))
  return {
    ...(entry.principal === undefined ? {} : { holding: holdsCall(ctx, entry.principal) }),
    serves: (parties) => {
      if (program && servedTunnel(callChecks(ctx, () => undefined, parties), parties) !== undefined) {
        say(`[integration-host] ${who} was not asked for a call in a tunnel: it runs a program, which leaves by no route of the browser`)
        throw fail('unavailable', 'it runs a program on this computer, which no tunnel holds')
      }
      let route: TunnelKind | undefined
      try {
        route = routeOfCall(ctx, ownTunnel, parties, mustBeGated)
      } catch (error) {
        say(`[integration-host] ${who} was not asked for a call it cannot serve: the call serves an app routed through a tunnel, or websites on two tunnels`)
        throw error
      }
      if (tunnelOnly && servedTunnel(callChecks(ctx, () => undefined, parties), parties) === undefined) {
        say(`[integration-host] ${who} was not asked for a call that serves no tunnel: it declares that it answers only a call in a tunnel`)
        throw fail('unavailable', 'it answers only a call that serves a tunnel')
      }
      if (route !== undefined && oneRoute) {
        say(`[integration-host] ${who} was not asked for a call in the ${route} tunnel: it declares a port to listen on, so it has one route and no instance on that tunnel`)
        throw fail('unavailable', 'it declares a port to listen on, so it has one route')
      }
      if (route !== undefined) say(`[integration-host] ${who} answers a call in the ${route} tunnel from its instance on that tunnel: ${onCallRoute ? 'its own host answers no call in a tunnel' : `its own host leaves ${ownTunnel() === undefined ? 'directly' : `by the ${String(ownTunnel())} tunnel`}`}`)
      return route
    }
  }
}

/** What the provider of an integration that runs in a host of its own is wired from: everything is read when used, so the order the subsystems start in does not matter. */
export function createHostedProviders (ctx: SubsystemContext, standards: StandardsService, sink: HostLogSink = (message, level) => { if (level === 'log') console.log(message); else console.warn(message) }, partitionOf?: IntegrationProviderOptions['partitionOf'], spacesFile?: string, replaceSalt?: () => void, siteIdFor?: IntegrationProviderOptions['siteIdFor'], siteIds?: EndedIds): HostedProviders {
  // The hub, its failure logs and the strikes say their lines through this: a private session's carry the host's label, never the site that offered it.
  const log = labelledSink(sink, ctx.privateSession)
  const rows = (principal: string): readonly IntegrationEntry[] => (ctx.integrations?.entries() ?? []).filter((entry) => entry.principal === principal)
  // What an integration did that the standard does not allow counts against it; the hosts' lifetime is published after the standards, so it is read here.
  const strike = (principal: string, reason: string): void => {
    const lifetime = ctx.integrationHost?.lifetime
    if (lifetime === undefined) log(`[integration-host] ${principal}: ${reason}`)
    else lifetime.strike(principal, 'malformed', reason)
  }
  // The floors of an AI agent: what the registry says a principal is decides whether its calls ask the person, never anything the host says of itself.
  const counts = createAgentCounts()
  const gate = createAgentGate({
    view: standards.view,
    agentNamed: (principal) => {
      const row = rows(principal).find((entry) => entry.type === 'ai-agent')
      if (row === undefined) return undefined
      const site = offeringSite(row)
      return { name: row.name, ...(site === undefined ? {} : { site }) }
    },
    asks: agentAsks,
    now: Date.now,
    decode: (decoder, payload) => decodeFacts(decoder, payload),
    counts,
    // The person's choice, read at each call from the store the agent panel seats: until it is seated every agent is in Manual.
    modes: { modeOf, switchTo: (principal, mode) => setMode(principal, mode, 'plan-card').ok }
  })
  seatAgentFloors({ gate, counts })
  // Where the spaces handed to the hosts are written down, so a space handed in an earlier run is told of when it is retired later; none in a private session, which keeps nothing. A clear a quit cut short is finished
  // here, before any call is answered: `replaceSalt` replaces the salt every stamp is made with.
  const forgets = createForgetSender(spacesFile === undefined ? undefined : fileLedger(spacesFile, (line) => { log(line) }), (line) => { log(line) }, replaceSalt, siteIds)
  // What was handed is recorded first, so a space handed and retired before this listened is owed to the integrations it was handed to. A page load through a reader keeps what it reads under the space, so a space
  // it hands is one the reader may hold data under, for the site it names and on the host that answers.
  // What is still owed to the hosts is stated in the bug report as counts (`orivon://report`).
  setForgetOwedReader(forgets.owing)
  retiredSpaces.listenHanded((principal, space, to) => { forgets.handed(principal as Principal, space, { keeping: true, ...(to.site === undefined ? {} : { site: to.site }), ...(to.route === undefined ? {} : { route: to.route }) }) })
  retiredSpaces.listen((spaces) => forgets.retired(spaces), (spaces) => forgets.owesAsleep(spaces))
  // Clearing cached data replaces the salt every stamp is made with: every space handed before it did is retired, so what a host kept under one is dropped and none is left under a stamp nothing asks again.
  // The clear is marked when it begins, before the salt is replaced: a quit between that and the end still owes every host the clear at the next start.
  forgetEvents.onClearing(() => { forgets.markClear() })
  // The stamps the clear retires are the ones named before its salt was replaced, told in the turn it was and not after the wait for the verifier host to exit, so a call named in that wait keeps its stamp.
  forgetEvents.onSaltReplaced(() => { forgets.saltReplaced() })
  forgetEvents.onCleared(() => { forgets.retiredAll() })
  // What the route decided for a call is said once, not at every call.
  const told = new Set<string>()
  const said = (line: string): void => {
    if (told.has(line)) return
    told.add(line)
    log(line, 'log')
  }
  const hub = createChannelHub({
    forgets,
    start: async (principal, route) => {
      if (ctx.integrationHost !== undefined) return await ctx.integrationHost.start(principal, route)
      // No pool to decide and log: the refusal is told here.
      log(`[integration-host] ${hostLabel(principal, ctx.privateSession)}: its host was not started (unknown): the pool of hosts is not published yet`)
      return { ok: false, reason: 'unknown' }
    },
    principalOfPort: (port) => ctx.integrationHost?.principalOfPort(port),
    routeOfPort: (port) => ctx.integrationHost?.routeOfPort(port),
    broker: () => ctx.broker?.use,
    router: () => standards.useRouter,
    answersOnCallRoute: (principal) => rows(principal).some((entry) => ANSWERS_ON_CALL_ROUTE.has(entry.type)),
    nodeRoute: (principal) => nodeRouteOf(ctx, principal)?.tunnel,
    declared: (principal) => {
      const declaration = rows(principal)[0]?.declaration
      // An integration its site runs for itself has no row: what it declares is what the site's files held when its host started.
      return declaration === undefined ? ctx.onTheFly?.declaredOf(principal) : { provides: hostCodesOf(declaration), uses: usesOf(declaration).map((use) => use.code) }
    },
    registry: standards.view,
    mayRun: (principal) => integrationNotOff(ctx.integrations?.entries() ?? [], principal, agentsOn()),
    strike: (principal, reason) => { strike(principal, reason) },
    backgroundEnded: (principal, failure) => { ctx.integrationHost?.lifetime.backgroundEnded(principal, failure) },
    lacks: (principal, code, missing) => { ctx.integrationHost?.lifetime.noteLack(principal, code, missing) },
    condition: (principal, id, words, standing) => { ctx.integrationHost?.lifetime.report(principal, id, words, standing === true) },
    report: (principal, facts, detail) => { ctx.integrationHost?.lifetime.reportFacts(principal, facts, detail) },
    accountDoor,
    agent: (principal) => gate.isAgent(principal)
      ? {
          mode: () => modeOf(principal),
          declare: async (steps, declaresUse, signal) => { await gate.declare(principal, steps, declaresUse, signal) },
          admit: async (call) => { await gate.admit({ principal, ...call }) },
          reads: async (call) => { await agentReads()?.admitCall(principal, call) },
          asked: (call) => { agentReads()?.asked(principal, call) },
          heard: (call, value) => agentReads()?.heard(principal, call, value) ?? value
        }
      : undefined,
    log,
    privateSession: ctx.privateSession
  })
  hubs.set(standards, hub)
  senders.set(standards, forgets)
  ctx.integrationHost?.onFork(hub.attach)
  // What a component's host document is to provide: the functions of the groups the browser does not answer itself.
  ctx.integrationHost?.functionsFrom((code) => {
    const own = (standards.view.describe(code)?.groups ?? []).filter((group) => !group.coreAnswered).map((group) => group.id)
    return standards.view.functionsFor(code, own)
  })
  return {
    hub,
    providerFor (entry) {
      const { declaration, principal } = entry
      const hosting = declaration === undefined ? undefined : effectiveHosting(declaration)
      if (principal === undefined || declaration === undefined || (hosting !== 'page' && hosting !== 'worker' && hosting !== 'component')) return undefined
      // A Crypto and an Address list for the coins the wallet runs never answer a site: the wallet answers it, and asks them through their channel.
      if (isWalletDeclaration(declaration)) return undefined
      const provided = providesOf(declaration)
      const codes = [...new Set(provided.flatMap((code) => moduleCodeOf(code) ?? []))]
      if (codes.length === 0) return undefined
      // A node that declares no server and reads one network code is never shown better connected than the provider that answers that code for the browser.
      const followed = followedCodeOf(declaration, standards.view)
      if (followed === undefined) standards.connectionLevels.unbound(principal)
      else standards.connectionLevels.bound(principal, firstAnswering(standards, followed, principal))
      return createIntegrationProvider({
        principal,
        name: entry.name,
        where: `${hosting === 'page' ? 'a hidden page of' : 'a hidden program of'} ${entry.origin === undefined ? 'its site' : new URL(entry.origin).host}`,
        codes,
        groups: groupsProvided(provided, standards.view),
        onlyReads: onlyReads(declaration, standards.view),
        channelFor: hub.channelFor,
        partiesOf: (context) => standards.router.partiesOf(context),
        ...(partitionOf === undefined ? {} : { partitionOf: unowedPartitionOf(partitionOf, forgets.owes, (line) => { log(line) }), siteOf: hostedSiteOf, handed: (who: Principal, space: string, call: { readonly code: string, readonly writes: boolean, readonly site?: string }, route?: TunnelKind) => { forgets.handed(who, space, { keeping: keepsThrough(call), ...(call.site === undefined ? {} : { site: call.site }), ...(route === undefined ? {} : { route }) }) } }),
        // A component's host is handed none yet, so it is recorded for no id it cannot read.
        ...(siteIdFor === undefined || hosting === 'component' ? {} : { siteIdFor }),
        ...checkFor(ctx, entry, declaration, said),
        registry: standards.view,
        strike: (who, reason) => { strike(who, reason) }
      })
    }
  }
}
