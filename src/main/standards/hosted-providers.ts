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
import { tabChoiceOfContents, tunnelForTab } from '../route/tab-tunnel.js'
import { hostedSiteOf, keepsThrough, unowedPartitionOf } from './hosted-partition.js'
import { createChannelHub } from '../integration-host/channel-hub.js'
import { fileLedger } from '../integration-host/forget-ledger.js'
import { createForgetSender } from '../integration-host/forget-sender.js'
import type { ForgetSender } from '../integration-host/forget-sender.js'
import { forgetEvents } from '../verifier/forget-events.js'
import { retiredSpaces } from '../verifier/retired-spaces.js'
import type { ChannelHub } from '../integration-host/channel-hub.js'
import type { HostLogSink } from '../integration-host/channel.js'
import { hostLabel, labelledSink } from '../integration-host/host-label.js'
import { integrationNotOff } from '../integration-host/integration-off.js'
import { agentsOn } from '../integrations/agent-switch.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { declaresListener, reachesNode } from '../integrations/declared-sockets.js'
import { REACH_CLASS_BY_TYPE, opensConnection } from '../integrations/reach-tables.js'
import type { SubsystemContext } from '../registry.js'
import { nodesMayServeTunnelSites } from '../verifier/node-route.js'
import { accountDoor } from '../wallet/account-door-seat.js'
import { createAgentCounts } from '../agent-floor/counts.js'
import { createAgentGate } from '../agent-floor/gate.js'
import { agentAsks, agentReads, modeOf, seatAgentFloors, setMode } from '../agent-floor/seat.js'
import { decodeFacts } from './builtin-decoders.js'
import { serveRoute } from './serve-check.js'
import type { ServeCheckDeps } from './serve-check.js'
import { firstAnswering, followedCodeOf } from './followed-code.js'
import type { TunnelKind } from '../route/route-state.js'
import { createIntegrationProvider } from './integration-provider.js'
import type { IntegrationProviderOptions } from './integration-provider.js'
import type { CodeProvider } from './standard-router.js'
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
export const hostedChannelsOf = (standards: StandardsService): Pick<ChannelHub, 'channelFor' | 'expecting'> | undefined => hubs.get(standards)

/** What the bookkeeping of the spaces handed to hosts is wired from (`hosted-wiring.ts`): the sender that tells a host what was retired, and the names of the spaces a call is kept in. */
export interface HostedWiring {
  readonly partitionOf?: IntegrationProviderOptions['partitionOf']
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
  const created = createHostedProviders(ctx, standards, undefined, wiring.partitionOf, wiring.spacesFile, wiring.replaceSalt)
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

/**
 * Which host of a hosted integration answers a call, and whom it may answer. Its own host's requests leave by its own route (`RouteHub.hostKindOf`), so a website on
 * a tunnel of its own, or in a tab with a tunnel choice, is answered by an instance of the host on that tunnel's route when its own route is another, and a routed
 * app is not served at all. An integration that
 * opens no connection of its own (`opensConnection`) has no request of its own to route: what it reads it reads through the providers of the codes it uses,
 * and each nested call it makes while serving a call carries that call's parties, tab and tunnel (`nested` in `standards/call-context.ts`, which the channel
 * and the hosted provider keep), so each of those providers checks the same website. It is served whoever asks, as is one that sends nothing out and calls
 * no other code.
 */
function checkFor (ctx: Pick<SubsystemContext, 'routes'>, entry: IntegrationEntry, declaration: Integration): Pick<IntegrationProviderOptions, 'serves'> {
  if (!opensConnection({ type: entry.type, declaration })) return {}
  if (REACH_CLASS_BY_TYPE[entry.type] !== 'egress' && usesOf(declaration).length === 0) return {}
  const base: ServeCheckDeps = {
    ...servedByRoutes(ctx),
    ownTunnel: () => entry.principal === undefined ? undefined : ctx.routes?.hub.hostKindOf(entry.principal),
    // The own host connects to a local port that no route holds; an instance does not, on a tunnel the nodes do not serve. A declaration that reaches a program on this computer
    // is answered by the instance for a website of such a tunnel even when its own host leaves by that tunnel (the whole browser's, or its offering site's), or refused where it has no instance (a node).
    mustBeGated: (tunnel) => reachesNode(declaration) && !nodesMayServeTunnelSites(tunnel)
  }
  // A tab with a tunnel choice sends the website through it, whatever entry the website has of its own, so the check follows the tab the call serves.
  // A node (a page that declares a port to listen on) has one route and no instance on another: a call that needs one is refused here, before the node is asked.
  const oneRoute = declaresListener(declaration)
  return {
    serves: (parties) => {
      const choice = parties.sender === undefined ? undefined : allowedTabChoice(tabChoiceOfContents(parties.sender))
      const route = serveRoute({ ...base, siteTunnel: (origin) => tunnelForTab(choice, origin, ctx.routes?.hub.profileFor(origin)) }, parties)
      if (route !== undefined && oneRoute) throw fail('unavailable', 'the node has one route')
      return route
    }
  }
}

/** What the provider of an integration that runs in a host of its own is wired from: everything is read when used, so the order the subsystems start in does not matter. */
export function createHostedProviders (ctx: SubsystemContext, standards: StandardsService, sink: HostLogSink = (message, level) => { if (level === 'log') console.log(message); else console.warn(message) }, partitionOf?: IntegrationProviderOptions['partitionOf'], spacesFile?: string, replaceSalt?: () => void): HostedProviders {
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
  // Where the spaces handed to the hosts are written down, so a space handed in an earlier run is told of when it is retired later; none in a private session, which keeps nothing. A clear a quit cut short is finished
  // here, before any call is answered: `replaceSalt` replaces the salt every stamp is made with.
  const forgets = createForgetSender(spacesFile === undefined ? undefined : fileLedger(spacesFile, (line) => { log(line) }), (line) => { log(line) }, replaceSalt)
  // What was handed is recorded first, so a space handed and retired before this listened is owed to the integrations it was handed to. A page load through a reader keeps what it reads under the space, so a space
  // it hands is one the reader may hold data under, for the site it names and on the host that answers.
  retiredSpaces.listenHanded((principal, space, to) => { forgets.handed(principal as Principal, space, { keeping: true, ...(to.site === undefined ? {} : { site: to.site }), ...(to.route === undefined ? {} : { route: to.route }) }) })
  retiredSpaces.listen((spaces) => forgets.retired(spaces))
  // Clearing cached data replaces the salt every stamp is made with: every space handed before it did is retired, so what a host kept under one is dropped and none is left under a stamp nothing asks again.
  // The clear is marked when it begins, before the salt is replaced: a quit between that and the end still owes every host the clear at the next start.
  forgetEvents.onClearing(() => { forgets.markClear() })
  // The stamps the clear retires are the ones named before its salt was replaced, told in the turn it was and not after the wait for the verifier host to exit, so a call named in that wait keeps its stamp.
  forgetEvents.onSaltReplaced(() => { forgets.saltReplaced() })
  forgetEvents.onCleared(() => { forgets.retiredAll() })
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
    condition: (principal, id, words) => { ctx.integrationHost?.lifetime.report(principal, id, words) },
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
        ...(partitionOf === undefined ? {} : { partitionOf: unowedPartitionOf(partitionOf, forgets.owes, (line) => { log(line) }), siteOf: hostedSiteOf, handed: (who: Principal, space: string, call: { readonly code: string, readonly writes: boolean, readonly site?: string }, route?: TunnelKind) => { forgets.handed(who, space, { keeping: keepsThrough(call), ...(call.site === undefined ? {} : { site: call.site }), ...(route === undefined ? {} : { route }) }) } }),
        ...checkFor(ctx, entry, declaration),
        registry: standards.view,
        strike: (who, reason) => { strike(who, reason) }
      })
    }
  }
}
