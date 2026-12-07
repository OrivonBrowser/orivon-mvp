// Wires the providers of integrations that run in a host of their own, as a page or as a component: one channel hub over the
// integration host's pool, the broker's doors for an integration's principal and the router, and the factory the registry's table
// asks for the provider of an installed row.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { Integration } from '../../contracts/index.js'
import { hostCodesOf, isWalletDeclaration, providesOf, usesOf } from '../../integrations/dependency-graph.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { effectiveHosting } from '../../loader/manifest/integrations.js'
import { allowedTabChoice } from '../route/site-routes.js'
import type { TunnelKind } from '../route/route-state.js'
import { tabChoiceOfContents, tunnelForTab } from '../route/tab-tunnel.js'
import { createChannelHub } from '../integration-host/channel-hub.js'
import type { ChannelHub } from '../integration-host/channel-hub.js'
import type { HostLogSink } from '../integration-host/channel.js'
import { hostLabel, labelledSink } from '../integration-host/host-label.js'
import { integrationNotOff } from '../integration-host/integration-off.js'
import { agentsOn } from '../integrations/agent-switch.js'
import { isListedOrigin } from '../integrations/listed-origins.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { declaresListener } from '../integrations/declared-sockets.js'
import { ANSWERS_ON_CALL_ROUTE, opensConnection } from '../integrations/reach-tables.js'
import type { SubsystemContext } from '../registry.js'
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
import type { CodeProvider, ServedParties } from './standard-router.js'
import type { StandardsService } from './standards-service.js'

export interface HostedProviders {
  /** The provider of an installed row that runs as a page or a component in its own host, or undefined for any other row. */
  readonly providerFor: (entry: IntegrationEntry) => CodeProvider | undefined
  readonly hub: ChannelHub
}

const hubs = new WeakMap<StandardsService, ChannelHub>()
const made = new WeakMap<StandardsService, HostedProviders>()

/** The channels of the hosts started for `standards`: an install tests a node through one, and a test build asks a host directly rather than through the router. */
export const hostedChannelsOf = (standards: StandardsService): Pick<ChannelHub, 'channelFor' | 'expecting'> | undefined => hubs.get(standards)

/**
 * The providers of `standards`, made on the first ask and the same ones after: the install of the packages a build carries tests each node in a host, through this hub, before
 * the rest of the start has wired the standards, and the wiring then takes the hub that test used, so one host is never reached through two hubs.
 */
export function hostedProvidersOf (ctx: SubsystemContext, standards: StandardsService): HostedProviders {
  const held = made.get(standards)
  if (held !== undefined) return held
  const created = createHostedProviders(ctx, standards)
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

/** What the checks of a call read: the route hub, and the registry's rows to tell a network node's host from any other. */
type RouteReads = Pick<SubsystemContext, 'routes'> & Partial<Pick<SubsystemContext, 'integrations'>>

/** The checks of a call that serves `parties`: a tab with a tunnel choice sends the website through it, whatever entry the website has of its own, so they follow the tab the call serves. */
function callChecks (ctx: RouteReads, ownTunnel: ServeCheckDeps['ownTunnel'], parties: ServedParties): ServeCheckDeps {
  const choice = parties.sender === undefined ? undefined : allowedTabChoice(tabChoiceOfContents(parties.sender))
  return { ...servedByRoutes(ctx), ownTunnel, siteTunnel: (origin) => tunnelForTab(choice, origin, ctx.routes?.hub.profileFor(origin)), nodeRoute: (principal) => nodeRouteOf(ctx, principal) }
}

/** The route of the nodes setting for `principal`, when it is the host of a network node: what its own-behalf calls, and the calls made inside them, are served on (`ServeCheckDeps.nodeRoute`); undefined for any other principal. */
function nodeRouteOf (ctx: RouteReads, principal: string): { readonly tunnel: TunnelKind | undefined } | undefined {
  const isNode = (ctx.integrations?.entries() ?? []).some((entry) => entry.principal === principal && entry.type === 'network-node')
  return isNode ? { tunnel: ctx.routes?.hub.hostKindBySetting(principal) } : undefined
}

/**
 * The tunnel whose instance must answer a call that serves `parties`, or undefined for the host whose own requests leave by `ownTunnel`. Throws `unavailable` when no host can (`serveRoute`).
 */
function routeOfCall (ctx: RouteReads, ownTunnel: ServeCheckDeps['ownTunnel'], parties: ServedParties): TunnelKind | undefined {
  return serveRoute(callChecks(ctx, ownTunnel, parties), parties)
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
 * What a site's own integration (`onTheFly`) is held to: it runs for its site alone, on the route its site leaves by, and has no instance on another. A call that serves a website on a tunnel that route is not
 * (the website's own, or a tab's choice) is refused `unavailable` before the host is asked, so the router's walk goes on to a provider that has an instance, and nothing it opens leaves from this computer.
 */
export function ownRouteOnly (ctx: RouteReads, principal: Principal, say: (line: string) => void): Pick<IntegrationProviderOptions, 'serves' | 'holding'> {
  const serves = (parties: ServedParties): TunnelKind | undefined => {
    let route: TunnelKind | undefined
    try {
      route = routeOfCall(ctx, () => ownTunnelOf(ctx, principal), parties)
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
 * What the route decided is said once in the log (Rule 19): the instance that answered, or why no host could.
 */
function checkFor (ctx: RouteReads, entry: IntegrationEntry, declaration: Integration, say: (line: string) => void): Pick<IntegrationProviderOptions, 'serves' | 'holding'> {
  const opens = opensConnection({ type: entry.type, declaration })
  const onCallRoute = ANSWERS_ON_CALL_ROUTE.has(entry.type)
  // Any type that opens a connection of its own is looked at, whichever kind it is: what it opens leaves by its host's route. A type whose call carries what a website's person looked up is looked at as soon as it calls a code too.
  if (!opens && !(onCallRoute && usesOf(declaration).length > 0)) return {}
  // A host that answers names is never counted as leaving by a tunnel, whatever its route: a request it makes on its own behalf carries no tunnel, and a node it calls takes the route of the resolver's own
  // site, which is not the route the host leaves by when that is the whole browser's tunnel. Every call that serves a tunnel goes to its instance, whose own requests carry the tunnel (`ChannelDeps.route`).
  // The setting, and for a row that is not a node its site's own entry agreeing with it: a host on the tunnel only because a proxy applies would leave directly when the proxy goes, in the middle of a call that serves a website on that tunnel.
  const ownTunnel = (): TunnelKind | undefined => entry.principal === undefined || onCallRoute ? undefined : ownTunnelOf(ctx, entry.principal, entry.type === 'network-node')
  const who = entry.principal ?? entry.id
  // A node (a page that declares a port to listen on) has one route and no instance on another: a call that needs one is refused here, before the node is asked.
  const oneRoute = declaresListener(declaration)
  return {
    ...(entry.principal === undefined ? {} : { holding: holdsCall(ctx, entry.principal) }),
    serves: (parties) => {
      let route: TunnelKind | undefined
      try {
        route = routeOfCall(ctx, ownTunnel, parties)
      } catch (error) {
        say(`[integration-host] ${who} was not asked for a call it cannot serve: the call serves an app routed through a tunnel, or websites on two tunnels`)
        throw error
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
export function createHostedProviders (ctx: SubsystemContext, standards: StandardsService, sink: HostLogSink = (message, level) => { if (level === 'log') console.log(message); else console.warn(message) }): HostedProviders {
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
    agentNamed: (principal) => rows(principal).find((entry) => entry.type === 'ai-agent')?.name,
    asks: agentAsks,
    now: Date.now,
    decode: (decoder, payload) => decodeFacts(decoder, payload),
    counts,
    // The person's choice, read at each call from the store the agent panel seats: until it is seated every agent is in Manual.
    modes: { modeOf, switchTo: (principal, mode) => setMode(principal, mode, 'plan-card').ok }
  })
  seatAgentFloors({ gate, counts })
  // What the route decided for a call is said once, not at every call.
  const told = new Set<string>()
  const said = (line: string): void => {
    if (told.has(line)) return
    told.add(line)
    log(line, 'log')
  }
  const hub = createChannelHub({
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
    // The one test of "the build carries it" the carried Account label uses: the build's own list of packets pairs the row's origin with a package name.
    carried: (principal) => { const own = rows(principal); return own.length > 0 && own.every((entry) => isListedOrigin(ctx.integrationInstall?.packageNames, entry.origin)) },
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
    log
  })
  hubs.set(standards, hub)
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
      if (principal === undefined || declaration === undefined || (hosting !== 'page' && hosting !== 'component')) return undefined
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
        where: `${hosting === 'component' ? 'a hidden program of' : 'a hidden page of'} ${entry.origin === undefined ? 'its site' : new URL(entry.origin).host}`,
        codes,
        groups: groupsProvided(provided, standards.view),
        channelFor: hub.channelFor,
        partiesOf: (context) => standards.router.partiesOf(context),
        ...checkFor(ctx, entry, declaration, said),
        registry: standards.view,
        strike: (who, reason) => { strike(who, reason) }
      })
    }
  }
}
