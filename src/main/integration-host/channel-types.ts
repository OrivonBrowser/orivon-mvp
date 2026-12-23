// The shapes of a host's channel: the doors the broker binds to its principal, the Account's door, what the pool hands the channel when it makes it, and the two ends of a call. The
// channel (`channel.ts`) is the behaviour; every file that only names these shapes imports them from there, which re-exports them.
import type { Principal } from '../../broker/policy/principal.js'
import type { TunnelKind } from '../route/route-state.js'
import type { CodeHandleSpec, UseAuthorization, UseRouter } from '../../broker/use-contracts.js'
import type { CallRow, OrivonErrorCode } from '../../contracts/index.js'
import type { ProofAsk, ToIntegration } from '../../integrations/host-protocol.js'
import type { LineSink } from '../../integrations/progress-line.js'
import type { CallContext, CallLane } from '../../standards/call-context.js'
import type { ChannelAgentDeps } from './channel-agent.js'

/** The broker's doors for this host's principal, already bound to it. */
export interface ChannelDoors {
  handleFor (code: string, options: { readonly provided: boolean, readonly groups?: readonly string[] }): CodeHandleSpec | null
  authorize (code: string, fn: string, args: readonly unknown[], chainRoot?: string): UseAuthorization
  checkResult (code: string, fn: string, value: unknown): boolean
  /** Whether the person has switched off the standard that defines `code`, read at every request: the Account's door answers outside `handleFor` and `authorize`, so it asks the switch itself, and gives no handle while it is off (the broker's own answer is the same `null` and tells the report). */
  standardOff (code: string): boolean
  /** Throws `unavailable`, with the switch's words, while `standardOff(code)`: for a host the Account's door is offered to, which holds the right to the Account and is told why it waits. */
  requireStandardOn (code: string): void
}

/**
 * The Account's door for an integration a site runs for itself (`../wallet/account-specific-door.ts`), bound to this host's principal. The Account
 * is the browser's alone, so the broker never lets an integration use it; a host this door is given for is answered here instead, and only here.
 */
export interface ChannelAccountDoor {
  /** The functions the host's `use('ACCOUNT_0_1')` is given, or null when this integration is not one a site runs for itself now. */
  readonly offers: () => readonly string[] | null
  readonly call: (call: { readonly fn: string, readonly args: readonly unknown[], readonly serves: CallContext | undefined, readonly signal: AbortSignal }) => Promise<unknown>
}

/** Where a host's log line is written: as a warning, unless it says it is ordinary news (`'log'`). */
export type HostLogSink = (message: string, level?: 'log') => void

export interface ChannelDeps extends ChannelAgentDeps {
  readonly principal: Principal
  /**
   * The tunnel's route this channel's host is an instance on, absent for the integration's own host. Every call the host makes on its own behalf, and every Account call it makes, carries it
   * as the call's tunnel, so the router answers them on that route: what an instance asks leaves by the route it runs on, never by the own host's, which may be direct.
   */
  readonly route?: TunnelKind
  /**
   * For the host of a network node, the tunnel its sockets leave by on the person's setting for nodes, read at each call; none when they leave directly, and absent for a host that is no node. A call such a host
   * makes on its own behalf carries it as the call's tunnel when the host is no instance on a route, so every provider the call reaches, the browser's own among them, answers it on the route the node leaves by and
   * never on the profile of the node's site.
   */
  readonly nodeRoute?: () => TunnelKind | undefined
  /**
   * The host answers what a website's person looked up (a name resolver, a protocol or a data-gathering source, `ANSWERS_ON_CALL_ROUTE`): an instance on a tunnel is handed the calls in that tunnel, and the own host of a row that can send
   * anything none, so a host that answers a call in a tunnel its `route` is not was handed it wrongly, and a request it makes on its own behalf meanwhile is refused with `closed`: that keeps a wrong handing out
   * from sending a name from this computer.
   */
  readonly answersOnCallRoute?: true
  /** Posts a message to the document: a plain structured clone, no transfer list. */
  readonly send: (message: ToIntegration) => void
  /** The broker's router: it holds `hasProvider` and `call` and cannot make an internal call. */
  readonly router: UseRouter
  readonly doors: ChannelDoors
  /** What the pinned declaration provides and uses: the document may narrow the first and never widen it. */
  readonly declared: { readonly provides: readonly string[], readonly uses: readonly string[] }
  /** The functions of a code, as the standard names them for the groups the code covers. */
  readonly functionsOf: (code: string) => readonly string[]
  /**
   * The functions `functionsOf(code)` names, one list for each group of the code: a document may leave out whole groups and still provide the code, and gives part of a group never.
   * Without it the functions of a code are one group, all or none.
   */
  readonly functionGroupsOf?: (code: string) => readonly (readonly string[])[]
  /** The deadline the standard declares for `fn` of `code`, in milliseconds; undefined for a function of an Account that declares none, which no timer of the browser ends. */
  readonly deadlineMsOf: (code: string, fn: string) => number | undefined
  /** The module code a provided code belongs to (a profile removed). */
  readonly moduleOf: (code: string) => string | undefined
  readonly strike: (reason: string) => void
  /** Takes one of the requests the channel's document may make (`REQUEST_BUCKET`) and says whether one was left; absent, the channel has a bucket of its own. Channels that speak for one declaration are given the same, so they share its rate. */
  readonly takeToken?: () => boolean
  /** The same for the report facts the document states, which draw on a bucket of their own (`REPORT_BUCKET`). */
  readonly takeReportToken?: () => boolean
  /** Where a line about a call that failed goes, for the person who reads the log: one line for each, within the allowance of `createHostConsoleLimit`. Without it nothing is written. */
  readonly log?: HostLogSink
  /** The host is the one an install tests the integration with before anything of it is kept: what its functions refuse the install's vectors for is no failure, and is written as the install's check. */
  readonly installCheck?: true
  /** The channel serves a private session: a line about its calls holds none of the integration's own text, a folder's included, as an installed integration's never does. */
  readonly privateSession?: true
  /**
   * What the document says of how the integration stands (`orivonIntegration.condition`): a report under `id` with `words`, or with none the clearing of `id`. The words are cleaned and `id` is only
   * a text of at most 64 characters: the receiver keeps the rules of an id and of the matters one integration may hold, and drops what breaks them. `standing` is set when the report states what is wrong now.
   */
  readonly condition?: (id: string, words: string | undefined, standing?: true) => void
  /** What the document says a bug report states of the integration (`orivonIntegration.report`); with neither, its statement broke a rule. */
  readonly report?: (facts: unknown, detail: unknown) => void
  /** The component's background instance ended by itself, in this failure or by returning. */
  readonly backgroundEnded?: (failure: OrivonErrorCode | undefined) => void
  /** The document's implementation of a declared code lacks functions of a group it gives in part: the code was refused whole and nothing is routed to it. A group left out whole is no lack. Told with no functions each time a document provides the code, so a note an earlier host left is taken back. */
  readonly lacks?: (code: string, missing: readonly string[]) => void
  readonly now?: () => number
  readonly provideWaitMs?: number
  /** Settles when the port is connected to the document: the provide-wait window starts then, not when the channel is made. */
  readonly connected?: Promise<unknown>
  readonly account?: ChannelAccountDoor
}

/** A call the browser asks the integration to answer. */
export interface InboundCall {
  /** The module code the router routed. */
  readonly code: string
  readonly fn: string
  readonly args: readonly unknown[]
  readonly depth: number
  readonly deadlineAt: number
  /** Fires when the asker no longer wants the answer. */
  readonly signal: AbortSignal
  /** The call as the browser holds it: nested calls the integration makes while answering are made inside it. Never sent. */
  readonly serves: CallContext
  /** Where main relays the lines the integration says of this call, when the call serves a page load someone may watch; without it, main drops them. Nothing of it is sent. */
  readonly progress?: LineSink
  readonly lane?: CallLane
  /** What the caller asked of the proof of the answer, when it asked: sent to the integration as `IntegrationCallContext.proof`, and with it only. */
  readonly proof?: ProofAsk
  /**
   * The "Load sites from" row the call serves, when it is a `canonical` or `mount` for one, or a `read` of a mount made for a row with a server: sent to the integration as `IntegrationCallContext.row`, and with it only. What crosses to the document is data
   * (`rowAskOf`); the `fetch` of an endpoint row stays here and answers the document's `row-fetch` while the call is in flight.
   */
  readonly row?: CallRow
  /** The stamp of the site space the call serves, when it serves a site's own request: sent to the integration as `IntegrationCallContext.partition`, and with it only. */
  readonly partition?: string
  /** A row above this one could not be asked (`IntegrationCallContext.passedOver`): sent to the integration with the call, and with it only. */
  readonly passedOver?: true
  /** The id of the site the call serves (`IntegrationCallContext.siteId`), when it serves one: sent to the integration with the call, and with it only. */
  readonly siteId?: string
  /**
   * Called with the block the integration named, or undefined, when its reply says the answer is proven, just before the call resolves with the value. Never called for a call that has
   * ended or for a function that streams its result, and nothing of it is sent: the integration's own `prove` travels on its reply.
   */
  readonly proven?: (block: number | undefined) => void
}

export interface IntegrationChannel {
  /** Resolves to what the integration replied. Rejects with the code the integration reported, or `unavailable`, `timeout`, `closed` or `limit` from the browser's own checks. */
  call (call: InboundCall): Promise<unknown>
  /** Reads one message that arrived on the port. */
  receive (data: unknown): void
  /** The host is gone: every call in flight, in either direction, ends. */
  close (): void
  /** Tells the document the spaces the browser retired (at most 64), or with `cleared` that it retired every one, which names none. `siteIds` (at most 64) are the site ids of a Delete's sites that the integration was handed, never sent with `cleared`. False when the host cannot be sent to. */
  forget (spaces: readonly string[], cleared?: true, siteIds?: readonly string[]): boolean | Promise<boolean>
  /** The declared codes the document has provided. */
  provided (): readonly string[]
  /** The functions of the module `code` the document left out with whole groups, read once it has provided the code or the wait for it ends: none for a code it provided whole or never provided. */
  leftOut (code: string, request: { readonly deadlineAt: number, readonly signal: AbortSignal }): Promise<ReadonlySet<string>>
}
