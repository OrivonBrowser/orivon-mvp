// The channel of each live host: made when the pool forks the host, for the principal the pool forked it for, and closed when that
// host exits, so the first message the document sends is already read. No Electron. The broker's doors and the router are given as
// functions and read when a channel is made, because the broker is published after the standards.
import { fail } from '../../broker/errors.js'
import { USE_LIMITS } from '../../contracts/index.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import { parseTestPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import type { BrokerUseMethods, UseRouter } from '../../broker/use-contracts.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import type { CallContext } from '../../standards/call-context.js'
import type { CheckNetworks } from '../integrations/node-hosting.js'
import { REQUEST_BUCKET, createChannel } from './channel.js'
import { createTokenBucket } from './channel-bucket.js'
import type { ForgetSender } from './forget-sender.js'
import { functionGroups } from './channel-groups.js'
import type { ChannelAgentDoor } from './channel-agent.js'
import { withCheckNetworks } from './check-networks.js'
import type { ChannelDeps, ChannelDoors, HostLogSink, IntegrationChannel } from './channel.js'
import type { AcquireResult, HostPool, HostSpec } from './host-pool.js'
import type { TunnelKind } from '../route/route-state.js'
import type { HostProcessAdapter } from './host-process.js'
import type { ToIntegration } from '../../integrations/host-protocol.js'

/** The Account's door for the integrations their sites run for themselves, as the wallet gives it (`../wallet/account-specific-door.ts`). */
export interface AccountDoorSeat {
  readonly offers: (principal: Principal) => readonly string[] | null
  readonly call: (call: { readonly principal: Principal, readonly fn: string, readonly args: readonly unknown[], readonly serves: CallContext | undefined, readonly signal: AbortSignal }) => Promise<unknown>
}

export interface ChannelHubDeps {
  /** Starts the host of an installed integration, or finds it live; its instance on `route` when one is given. */
  readonly start: (principal: Principal, route?: TunnelKind) => Promise<AcquireResult>
  readonly principalOfPort: HostPool['principalOfPort']
  readonly routeOfPort: HostPool['routeOfPort']
  readonly log?: HostLogSink
  /** The hub serves a private session: its channels write no integration text to the log (`ChannelDeps.privateSession`). */
  readonly privateSession?: boolean
  readonly broker: () => Pick<BrokerUseMethods, 'handleForPrincipal' | 'authorizePrincipal' | 'checkResult' | 'standardOff' | 'requireStandardOn'> | undefined
  readonly router: () => UseRouter | undefined
  /** What the pinned declaration of the integration provides and uses; undefined for one that is not installed. */
  readonly declared: (principal: Principal) => ChannelDeps['declared'] | undefined
  readonly registry: Pick<StandardRegistryView, 'functionsFor' | 'groupsFor' | 'lookup'>
  /** Whether the integration may use the browser now: one of its rows is on. A host that was told to leave still sends requests until it has exited, and they are refused. */
  readonly mayRun: (principal: Principal) => boolean
  readonly strike: (principal: Principal, reason: string) => void
  /** The background instance of the component hosted for `principal` ended by itself. */
  readonly backgroundEnded?: (principal: Principal, failure: OrivonErrorCode | undefined) => void
  /** The document of `principal` refused a declared code because its implementation lacks `missing`, functions of the standard. */
  readonly lacks?: (principal: Principal, code: string, missing: readonly string[]) => void
  /** What the document of `principal` says of how the integration stands (`ChannelDeps.condition`). */
  readonly condition?: (principal: Principal, id: string, words: string | undefined, standing?: true) => void
  /** What the document of `principal` says a bug report states of it (`ChannelDeps.report`). */
  readonly report?: (principal: Principal, facts: unknown, detail: unknown) => void
  /** The Account's door, read at every request: the wallet starts after the standards. */
  readonly accountDoor?: () => AccountDoorSeat | undefined
  /** The floors of `principal` when it is an AI agent, from the registry's record of what it is; undefined for any other host. */
  readonly agent?: (principal: Principal) => ChannelAgentDoor | undefined
  /** Where a live host is told the spaces the browser retired (`OrivonIntegrationHost.onForget`): each host's channel is attached when it is forked and detached when it exits. */
  readonly forgets?: Pick<ForgetSender, 'attach'>
  /** Whether `principal` answers what a website asked for, a name, an address or a record (its type is one of `ANSWERS_ON_CALL_ROUTE`): its own host makes no request on its own behalf while it answers a call in a tunnel, which only an instance on that tunnel answers. */
  readonly answersOnCallRoute?: (principal: Principal) => boolean
  /** The tunnel the sockets of `principal` leave by on the person's setting for nodes, when it is the host of a network node and they do not leave directly (`ChannelDeps.nodeRoute`); read at each call. */
  readonly nodeRoute?: (principal: Principal) => TunnelKind | undefined
}

export interface ChannelHub {
  /**
   * Gives the host the pool just forked for `principal` its channel, knowing the `route` it is an instance on (none for the own host) and the `kind` of host it is; returns the adapter. What an install
   * expects of a node it tests (`expecting`) reaches only a host of kind `install-check`: a host of any other kind of the same principal gets none of it.
   */
  attach: (principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']) => HostProcessAdapter
  /** The channel of the host of `principal` (its instance on `route`, when one is given), starting the host when none runs. Rejects `unavailable` when it cannot be reached. */
  channelFor: (principal: Principal, route?: TunnelKind) => Promise<IntegrationChannel>
  /**
   * The calling half of the channel of the host of `principal`, for a package's own page that the host's session draws (`PackageInfo.guiHost`): it holds what the declaration `uses`, under the grants
   * and the person's answers the declaration holds, and the calls it makes are the declaration's, through the same doors, router, deadlines, rate and rules as a call from the declaration's own page, an AI
   * agent's floors among them (`channelDepsFor`). It provides nothing and has no Account door or report to make: `send` takes what the browser answers, `strike` hears a page that broke the rules, which
   * also counts against the declaration. Undefined when the declaration is not installed.
   */
  openGui: (principal: Principal, io: { readonly send: (message: ToIntegration) => void, readonly strike: (reason: string) => void }) => IntegrationChannel | undefined
  /**
   * What the declaration of `principal` provides and uses, for a host started before any row of it exists (an install testing a
   * node); read when the pool forks the host, so it is given first. `functionsOf` names the functions of a code where the browser's
   * own standards do not hold it yet: a code the node's site defines in the same install. `networks` answers the codes the host uses
   * in place of the router and the broker's doors (`check-networks.ts`), which give a host with no row and no grant nothing. Returns the withdrawal.
   */
  expecting: (principal: Principal, declared: NonNullable<ReturnType<ChannelHubDeps['declared']>>, functionsOf?: (code: string) => readonly string[], networks?: CheckNetworks) => () => void
}

interface Expected {
  readonly declared: NonNullable<ReturnType<ChannelHubDeps['declared']>>
  readonly functionsOf: ((code: string) => readonly string[]) | undefined
  readonly networks: CheckNetworks | undefined
}

/**
 * The deadline the standard declares for `fn` of `code`: undefined only for a function of an Account that declares none. A function the standard
 * does not hold is given the longest a call may take, so a call the registry cannot describe is never left without an end.
 */
export function declaredDeadlineMs (registry: Pick<StandardRegistryView, 'lookup'>, code: string, fn: string): number | undefined {
  const functions = registry.lookup(code)?.functions
  return functions !== undefined && Object.hasOwn(functions, fn) ? functions[fn]?.deadlineMs : USE_LIMITS.maxCallMs
}

export function createChannelHub (deps: ChannelHubDeps): ChannelHub {
  const channels = new WeakMap<HostProcessAdapter, IntegrationChannel>()
  const expected = new Map<Principal, Expected>()
  /** The requests a declaration may make, one bucket for all of its channels: the host's own and the channel of a page of its package draw on the same, so a page does not double the rate. */
  const buckets = new Map<Principal, () => boolean>()
  const bucketOf = (principal: Principal): (() => boolean) => {
    let bucket = buckets.get(principal)
    if (bucket === undefined) {
      bucket = createTokenBucket(Date.now, REQUEST_BUCKET, Date.now())
      buckets.set(principal, bucket)
    }
    return bucket
  }

  /**
   * What every channel of `principal` is given, whichever document speaks on it: the broker's doors and the router, the floors of an AI agent the registry says it is, the guard of a host that answers a call
   * in a tunnel, the route of a node, the declaration's one bucket of requests and its strikes (a strike counts against the declaration and also goes to `io.strike`, whoever owns the channel). A channel is
   * made from this and what only its document has (the host's report, its Account door, its route), so a door added here reaches a page's channel as the host's. `mustBeOn` refuses a call while the
   * integration is off. Undefined while the broker or the router is not published.
   */
  function channelDepsFor (principal: Principal, io: { readonly send: (message: ToIntegration) => void, readonly strike?: (reason: string) => void }, shape: { readonly declared: ChannelDeps['declared'], readonly functionsOf: (code: string) => readonly string[], readonly mustBeOn: () => void, readonly networks?: CheckNetworks }): ChannelDeps | undefined {
    const broker = deps.broker()
    const router = deps.router()
    if (broker === undefined || router === undefined) return undefined
    const { declared, functionsOf, mustBeOn } = shape
    // An agent that was turned off is not asked about: its plan and its mode are refused as its calls are.
    const door = deps.agent?.(principal)
    const agent: ChannelAgentDoor | undefined = door === undefined
      ? undefined
      : { ...door, declare: async (steps, declaresUse, signal) => { mustBeOn(); await door.declare(steps, declaresUse, signal) }, mode: () => { mustBeOn(); return door.mode() } }
    // The host that tests an install or an update holds no row and no grant, and the broker keys every grant by a principal it can read, which this one is not (`testPrincipal`): the broker is never asked about it, and it is answered as a principal with nothing granted is.
    const holdsNothing = parseTestPrincipal(principal) !== null
    const brokerDoors: ChannelDoors = {
      handleFor: (code, options) => { mustBeOn(); return holdsNothing ? null : broker.handleForPrincipal(principal, code, options) },
      authorize: (code, fn, args, chainRoot) => {
        mustBeOn()
        if (holdsNothing) throw fail('denied', 'this code is not granted to this caller')
        return broker.authorizePrincipal(principal, code, fn, args, chainRoot)
      },
      checkResult: (code, fn, value) => broker.checkResult(code, fn, value),
      standardOff: (code) => broker.standardOff(code),
      requireStandardOn: (code) => { broker.requireStandardOn(code) }
    }
    const deadlineMsOf = (code: string, fn: string): number | undefined => declaredDeadlineMs(deps.registry, code, fn)
    // A host an install tests is answered by the networks the test brought for the codes it uses; any other host, and any other code, by the router and the broker's doors.
    const seats = shape.networks === undefined ? { router, doors: brokerDoors } : withCheckNetworks(shape.networks, { principal, router, doors: brokerDoors, functionsOf, deadlineMsOf, now: Date.now })
    return {
      principal,
      ...(deps.answersOnCallRoute?.(principal) === true ? { answersOnCallRoute: true as const } : {}),
      ...(deps.nodeRoute === undefined ? {} : { nodeRoute: () => deps.nodeRoute?.(principal) }),
      send: io.send,
      router: seats.router,
      doors: seats.doors,
      declared,
      functionsOf,
      functionGroupsOf: (code) => functionGroups(functionsOf, deps.registry, code),
      deadlineMsOf,
      moduleOf: moduleCodeOf,
      strike: (reason) => {
        deps.strike(principal, reason)
        io.strike?.(reason)
      },
      takeToken: bucketOf(principal),
      ...(deps.log === undefined ? {} : { log: deps.log }),
      ...(deps.privateSession === true ? { privateSession: true as const } : {}),
      ...(agent === undefined ? {} : { agent }),
      ...(deps.agent === undefined ? {} : { agentOf: deps.agent })
    }
  }

  function attach (principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']): HostProcessAdapter {
    // The principal alone does not say which host this is: an installed or on-the-fly host of the same principal may be forked while an install's test is expected, and gets nothing the test brought.
    const awaited = kind === 'install-check' ? expected.get(principal) : undefined
    const declared = awaited?.declared ?? deps.declared(principal)
    const functionsOf = awaited?.functionsOf ?? ((code: string) => deps.registry.functionsFor(code))
    // An install testing the node has no row yet; it is expected, and may use the browser until it withdraws.
    const mustBeOn = (): void => {
      if (!deps.mayRun(principal) && !(awaited !== undefined && expected.has(principal))) throw fail('denied', 'this integration is off')
    }
    const base = declared === undefined ? undefined : channelDepsFor(principal, { send: (message) => { adapter.postMessage(message) } }, { declared, functionsOf, mustBeOn, ...(awaited?.networks === undefined ? {} : { networks: awaited.networks }) })
    if (base === undefined) {
      deps.log?.(`[integration-host] ${principal} has no channel: the broker, the router or its declaration is not there`)
      return adapter
    }
    const channel = createChannel({
      ...base,
      // The pool says which route the host it forked is on: the channel of an instance puts that route on every call the instance makes for itself.
      ...(route === undefined ? {} : { route }),
      // Only an install's test of a node or a data source is expected before any row of it exists.
      ...(awaited === undefined ? {} : { installCheck: true as const }),
      backgroundEnded: (failure) => { deps.backgroundEnded?.(principal, failure) },
      lacks: (code, missing) => { deps.lacks?.(principal, code, missing) },
      condition: (id, words, standing) => { deps.condition?.(principal, id, words, standing) },
      report: (facts, detail) => { deps.report?.(principal, facts, detail) },
      connected: adapter.opened,
      account: {
        offers: () => deps.accountDoor?.()?.offers(principal) ?? null,
        call: async (call) => {
          mustBeOn()
          const door = deps.accountDoor?.()
          if (door === undefined) throw fail('unavailable', 'the account is not available')
          return await door.call({ principal, ...call })
        }
      }
    })
    channels.set(adapter, channel)
    adapter.on('message', (data) => { channel.receive(data) })
    const detach = deps.forgets?.attach(principal, (spaces, cleared, siteIds) => channel.forget(spaces, cleared, siteIds), route)
    adapter.on('exit', () => { channel.close(); detach?.() })
    return adapter
  }

  function openGui (principal: Principal, io: { readonly send: (message: ToIntegration) => void, readonly strike: (reason: string) => void }): IntegrationChannel | undefined {
    const declared = deps.declared(principal)
    if (declared === undefined) return undefined
    const base = channelDepsFor(principal, io, {
      // The page provides nothing: what the declaration provides is the host's, and no call is ever routed to this channel.
      declared: { provides: [], uses: declared.uses },
      functionsOf: (code) => deps.registry.functionsFor(code),
      mustBeOn: () => { if (!deps.mayRun(principal)) throw fail('denied', 'this integration is off') }
    })
    return base === undefined ? undefined : createChannel(base)
  }

  return {
    attach,
    openGui,
    expecting (principal, declared, functionsOf, networks) {
      const held: Expected = { declared, functionsOf, networks }
      expected.set(principal, held)
      return () => { if (expected.get(principal) === held) expected.delete(principal) }
    },
    async channelFor (principal, route) {
      const started = await deps.start(principal, route)
      if (!started.ok) throw fail('unavailable', 'the integration cannot be started')
      const channel = channels.get(started.adapter)
      const { port } = started.adapter
      // The pool's record of the port is who is speaking on it, and on which route; a host that cannot be tied to the integration and route asked for has no channel.
      if (channel === undefined || port === undefined || deps.principalOfPort(port) !== principal || deps.routeOfPort(port) !== route) throw fail('unavailable', 'the integration cannot be reached now')
      return channel
    }
  }
}
