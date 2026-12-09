// What the standards router and the providers it asks are made of: the context a provider is handed, what a provider is, who may answer a code, the
// doors into the router and its options. Types only, so a provider imports them without the router.
import type { Principal } from '../../broker/policy/principal.js'
import type { CallRow, OtherRecordsWord } from '../../contracts/index.js'
import type { RoutedStream, SpentBudget, UseBudgets, UseCall, UseRouter } from '../../broker/use-contracts.js'
import type { LineSink } from '../../integrations/progress-line.js'
import type { NameLookupEnding } from '../diagnostics/name-lookup-hook.js'
import type { ProviderOutcomes } from '../../integrations/strikes.js'
import type { CallContext, CallingPage, CallLane, ReadThrough } from '../../standards/call-context.js'
import type { ConfirmedCall, StandardRegistryView } from '../../standards/registry.js'
import type { ScanSource } from '../publish-scan/types.js'
import type { TunnelKind } from '../route/route-state.js'
import type { CallTracker } from './call-tracker.js'
import type { Billing } from './who-pays.js'

/**
 * What a provider is handed with a call: how deep the chain is, when it must be over and a signal that fires when
 * the answer is no longer wanted. It names neither the site nor whom the chain serves, nor the code as the page asked
 * for it: a provider learns what its own call carries and nothing of what the person browses. A provider that makes a
 * call of its own passes this as `parent`, and the router finds the rest.
 */
export interface ProviderContext {
  readonly depth: number
  /** Milliseconds since the epoch at which the call is over; `NO_DEADLINE` (`Infinity`) for a function of an Account that declares none, which no timer may be armed from. */
  readonly deadlineAt: number
  readonly signal: AbortSignal
  /**
   * Set when the call serves a page the person asked to open. Only the provider that hosts an integration reads it, to keep room for such a call
   * on the channel: the integration is sent neither this nor anything that tells it which call is the person's.
   */
  readonly lane?: CallLane
  /**
   * Says that the answer this call is giving is proven, as `IntegrationCallContext.prove` says it for an integration: the provider checked it against a chain it follows
   * and did not take it on a server's word. `block`, when given, is the block it was proven at. Always set by the router; it returns nothing and never throws, and what it is
   * given is dropped, with the answer left unproven, for a block that is no whole number from 0 to 9007199254740991, after the router stopped waiting for this provider, and for
   * a function that streams its result. The router reads the mark only for a caller that asked for proof; any other is answered as it would be without any.
   */
  readonly prove?: (block?: number) => void
  /**
   * What the caller asked for with `UseOptions.proof`, for a provider that can answer more when it is asked: a provider may answer what it cannot prove, marked unproven,
   * only to a caller that asked `'with'`. Set only when the caller asked, and the same for every provider: the adapter of an installed integration sends it on as `IntegrationCallContext.proof`.
   * A site's own call never asks, so nothing here tells a site whether a provider proves.
   */
  readonly proof?: 'with' | 'only'
  /** The "Load sites from" row the call serves, when it is a `canonical` or `mount` for one, or a `read` of a mount made for a row with a server: the adapter of an installed integration sends it on as `IntegrationCallContext.row`. Never set on a call made inside another. */
  readonly row?: CallRow
  /** Where a provider that answers in a host of its own says which host it asked (`CallContext.hostAsked`); never set on a call made inside another. */
  readonly hostAsked?: CallContext['hostAsked']
  /** What the integration that made the call said of a name's other records (`UseOptions.otherRecords`): handed to the wallet's providers alone, for the sheet of a change of one record of a name. Never sent to an installed integration. */
  readonly otherRecords?: OtherRecordsWord
}

/**
 * What the promise a provider returns resolves to for a function that streams its result, as an async generator's result does: each value it
 * yields is an item and the value it returns is the final value. A plain value for such a function is an answer of the wrong shape, and so is an
 * iterable for any other.
 */
export type ProviderStream = AsyncIterable<unknown, unknown, undefined>

/**
 * Something that answers calls of the codes it lists. It carries no connection level: how well connected an
 * answer is comes from the connection levels the browser holds about the provider, never from the provider.
 */
export interface CodeProvider {
  readonly id: string
  /** The name the person sees. */
  readonly name: string
  /** Where it runs, in the person's words ("this computer"). */
  readonly where: string
  /** The module codes it answers, as the modules define them (never a profile). */
  readonly codes: readonly string[]
  /** For a keyed code, the namespaces or record types it serves; absent, every key. */
  readonly keys?: readonly string[]
  /** For a module code, the groups of its functions it answers (a node declared for a profile); a code not named here is answered in every group. */
  readonly groups?: Readonly<Record<string, readonly string[]>>
  /**
   * The provider holds a call that serves the load of a website in a tunnel's profile (`ServedParties.tunnel`) to that tunnel: it answers by the tunnel's route or
   * refuses the call. Without it the router never asks the provider for such a call, since it would answer by the route of the call's own caller.
   */
  readonly servesTunnel?: true
  /** How the person pays for its answers; absent, nothing the router needs to weigh. */
  readonly billing?: Billing
  /**
   * For a metered group, what each call of this provider is counted for beyond what the request holds, in the unit of the group's meter: the instructions and
   * framing a provider adds that the caller never sees (a program's own system prompt, a service's prompt for tools). A call that ends without the provider's
   * report counts it besides the request's bound. Absent, nothing.
   */
  readonly meterOverhead?: number
  /**
   * Whether the provider is switched off now, by the person or by the run it is in: every call of it is then `unavailable` and the walk goes on to the next
   * provider, so the question a site is put names the first provider that is not. Absent, it is never switched off.
   */
  readonly switchedOff?: () => boolean
  call (code: string, fn: string, args: readonly unknown[], context: ProviderContext): Promise<unknown>
}

/** Who may answer a code. The table holds the person's order; the core's own providers are listed apart, so an integration cannot claim to be one. */
export interface ProviderTable {
  /** The providers of a module code in the person's order. `caller` is whoever the call is made as; a table may answer an integration's own choice for it. */
  providersFor (code: string, caller?: Principal): readonly CodeProvider[]
  /** The providers the browser itself registered for the module code, which answer its coreAnswered codes and groups. */
  coreFor (code: string): readonly CodeProvider[]
  /**
   * The providers a call that walks the table asks, in order: `providersFor` with a test build's stand-ins placed at the turn of the provider each stands for. The router's check of
   * whether anything answers a code reads the same list; no other reader of the table sees the stand-ins. Absent, `providersFor`.
   */
  walkFor? (code: string, caller?: Principal): readonly CodeProvider[]
  /**
   * Resolves once the providers of module code `code` that are being decided now have been (a pass that adds or removes them is on its way), and never rejects; undefined when
   * nothing is being decided for `code`. A call of a page that finds no provider for `code` waits for it once (`admission.ts`). Absent, nothing is ever being decided.
   */
  settling? (code: string): Promise<void> | undefined
}

export interface InternalCallOptions {
  /** Whom the chain serves ("the load of bisq.eth"). When a `parent` is given, the parent's party wins and this is ignored. */
  readonly onBehalfOf?: string
  /** The web contents of the tab the work serves, when a tab caused it: a provider that asks the person asks on that tab. Ignored when a `parent` is given. */
  readonly sender?: number
  /** Work no tab caused: a provider that asks the person asks over the wallet's own page. Used with `sender` absent; ignored when a `parent` is given. */
  readonly background?: true
  /** Ask exactly this provider, with no fallback. */
  readonly provider?: string
  /**
   * Asks, as `UseOptions.proof` does for an integration, to learn whether the answer is proven: the call then resolves to a `ProvedAnswer` where it would resolve to the bare value, and every provider is
   * told (`ProviderContext.proof`). `'only'` passes over a provider whose answer is not proven, as one that could not answer. Not for a function that streams its result.
   */
  readonly proof?: 'with' | 'only'
  /** The "Load sites from" row the call serves (`ProviderContext.row`). Ignored when a `parent` is given: a call made inside another serves no row of its own. */
  readonly row?: CallRow
  /** Told the provider that answered each read made inside the chain with proof asked, so what the chain proves is held to what those providers are rated at (`CallContext.readThrough`). Ignored when a `parent` is given. */
  readonly readThrough?: ReadThrough
  /**
   * The call this one is made inside: the context a provider was handed, or a call context. One level deeper, with
   * what is left of its deadline and never more than the function's own. A provider context the router did not hand
   * out is refused `'invalid'`.
   */
  readonly parent?: CallContext | ProviderContext
  /** Fires when the answer is no longer wanted. */
  readonly signal?: AbortSignal
  /** `'page'`: the call serves a page the person asked to open, so it has room beside the calls that serve anything else. Absent: any other call. Ignored when a `parent` is given, whose lane the call keeps. */
  readonly lane?: CallLane
  /** The tunnel whose profile the website the chain serves lives in, when it serves the load of one: every call made inside it carries it (`ServedParties.tunnel`). Ignored when a `parent` is given. */
  readonly tunnel?: TunnelKind
  /**
   * Called with a promise for each provider the call asks, before the call answers or fails: it settles when that provider's work no longer counts against the
   * calls in flight of the code, which is when the work ended, or `USE_LIMITS.maxCallMs` after the call's deadline if it never does. A caller that stops
   * waiting does not stop a provider that hangs, so a caller that bounds what it asks of one provider counts the call until this settles. Not called for a
   * call refused before a provider was asked.
   */
  readonly onWork?: (ended: Promise<void>) => void
  /**
   * Where the lines of the provider that answers the first call of a chain go, when the chain serves a step someone watches (a page load, a sheet). A call made inside
   * it (a `parent` is given) serves the same step: its own provider's lines reach it under that provider's name (`nestedLines`), and this option is ignored.
   */
  readonly progress?: LineSink
  /** Told by the provider that answers in a host of its own which host it asked, as `CallContext.hostAsked` says; ignored when a `parent` is given. */
  readonly hostAsked?: CallContext['hostAsked']
  /**
   * How long the call may take when its caller waits longer than the function declares, as a call served on a route slower than a direct connection does: the call's deadline is the longer of
   * this and the function's own, and never more than `USE_LIMITS.maxCallMs`. It lengthens and never shortens, so a call that sets none, or a shorter one, keeps the function's deadline exactly.
   * Ignored when a `parent` is given, which holds what is left of its own, and for a function that declares no deadline or streams its result.
   */
  readonly deadlineMs?: number
}

/** Whom a call serves, as the browser's own providers need it: the principal whose space the work happens in, and the party of the chain. */
export interface ServedParties {
  readonly caller: Principal
  /** The principal that made the first call of the chain, on a call made inside one (`CallContext.root`); absent on the first call, whose `caller` it is. */
  readonly root?: Principal
  readonly onBehalfOf?: string
  /** The page whose call starts the chain, when a page made it. */
  readonly page?: CallingPage
  /** The web contents of the page the chain serves, when a page started it. */
  readonly sender?: number
  /** Set when main made the call for work no tab caused (`InternalCallOptions.background`). */
  readonly background?: true
  /** Set when the call came through `callInternal`, which only main-process code can make: a caller's name alone never says so. */
  readonly internal?: true
  /** Where the lines of the provider answering this call go: the chain's step as it is for the first call of the chain, under the provider's own name for a call made inside it; see `InternalCallOptions.progress`. */
  readonly progress?: LineSink
  /** The chain's step as the first call of the chain was given it, for a provider that makes calls inside this one through a channel of its own: its calls carry it as `CallContext.lines`. */
  readonly lines?: LineSink
  /** The tunnel whose profile the website the chain serves lives in, when the chain serves the load of one; see `InternalCallOptions.tunnel`. */
  readonly tunnel?: TunnelKind
  /** The names the chain's calls to an integration were made with, as `CallContext.names` carries them. */
  readonly names?: readonly string[]
  /** The chain's report of the providers its reads were answered through, for a provider that makes calls inside this one through a channel of its own: its calls carry it as `CallContext.readThrough`. */
  readonly readThrough?: ReadThrough
}

/** A `UseRouter` that carries streams, as this module's router always does. */
export interface StreamingUseRouter extends UseRouter {
  stream (call: UseCall, abandoned: AbortSignal): Promise<RoutedStream>
}

export interface StandardRouter extends StreamingUseRouter {
  /**
   * Whom a context this router handed out serves; undefined for any other. Only the browser's own providers are built with
   * it, because a provider that learns the caller learns what the person browses: a provider the browser does not ship
   * receives the context alone.
   */
  partiesOf (context: ProviderContext): ServedParties | undefined
  /** A call by main-process code on the internal list; never reachable through `forBroker`. */
  callInternal (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions): Promise<unknown>
  /** `callInternal` for a function that streams its result, as `UseRouter.stream` is for a page; `options.signal` is the asker's. */
  streamInternal (principal: Principal, code: string, fn: string, args: readonly unknown[], options: InternalCallOptions): Promise<RoutedStream>
  /**
   * Ends every call `principal` has in flight, streams included, as if its asker had left: each answers `closed`, and the provider
   * working on it is told. Returns how many it ended. Calls made after this one are not affected.
   */
  cancelCallsOf (principal: Principal): number
  /** The page-facing door, which holds nothing but `hasProvider`, `call` and `stream`. */
  readonly forBroker: StreamingUseRouter
}

/**
 * A site's metered call that was refused for a figure the site has spent, put to the person. Main's alone: the router never hands it to a provider.
 * `sender` is the web contents of the tab the chain began in, which the question is drawn over; `signal` fires when the call no longer waits (its asker
 * left, or its own deadline came), and the question is then no longer owed an answer for this call.
 */
export interface SpentSiteAsk {
  readonly spent: SpentBudget
  /** The principal that was called: the site itself for its own figure, or the integration the figure is held through. */
  readonly caller: Principal
  readonly sender: number
  readonly signal: AbortSignal
}

/** Resolves true when the person raised the figure, so the call goes on as if never refused; false for every other end, and the call is refused as it was. Never rejects. */
export type AskSpentSite = (ask: SpentSiteAsk) => Promise<boolean>

/**
 * A call of a function a group marks `confirmEachCall`, put to the person before any provider is asked. Main's alone: the router never hands it to a provider.
 * `caller` is who made the call and `root` the principal that started the chain it is inside, when it is not the caller: the site the person is asked about is the
 * root, else the caller. `sender` is the web contents of the tab the chain began in, where the question is drawn; `signal` fires when the call no longer waits.
 */
export interface ConfirmEachCallAsk {
  readonly confirmed: ConfirmedCall
  readonly fn: string
  readonly caller: Principal
  readonly root?: Principal
  readonly onBehalfOf?: string
  readonly sender?: number
  readonly signal: AbortSignal
  /**
   * How to read what the call publishes through the provider that will answer it, when the standard says where (`ConfirmedCall.source`): that provider is the only one the call
   * goes to afterwards. Absent when the call has no such source, and for a call whose source no provider could be asked for, which the check then refuses.
   */
  readonly reads?: ScanSource
}

/**
 * What the person's answer, and the check before it, leave of the call: it goes on to the providers, it is refused `denied` (a No, a closed question, a check that held it back), or it is refused `unavailable` (the content could not be read to be checked).
 * A function whose result says a refusal as a verdict (`ConfirmedCall.refusal`) gets the refusal as its answer instead: `answer` is the value the call ends with, no provider is asked. Never rejects.
 */
export type ConfirmVerdict = 'go' | 'declined' | 'unscanned' | { readonly answer: Readonly<Record<string, unknown>> }

export type AskConfirmEachCall = (ask: ConfirmEachCallAsk) => Promise<ConfirmVerdict>

export interface StandardRouterOptions {
  readonly registry: StandardRegistryView
  readonly providers: ProviderTable
  readonly now: () => number
  readonly tracker?: CallTracker | undefined
  /** Who hears which provider answered and which missed its deadline. Read at each call, because what keeps the record starts after the router. */
  readonly outcomes?: (() => ProviderOutcomes | undefined) | undefined
  /** The daily budgets of metered groups, read at each call because the broker that holds them starts after the router. */
  readonly budgets?: (() => UseBudgets | undefined) | undefined
  /** Where a site's refused metered call is put to the person, read at each call because what draws the question starts after the router; absent, such a call is refused at once. */
  readonly askSpent?: (() => AskSpentSite | undefined) | undefined
  /** Where a call of a function a group marks `confirmEachCall` is put to the person, read at each call because what draws the question starts after the router; absent, such a call is refused `unavailable`, as nothing may publish unasked. */
  readonly confirmEach?: (() => AskConfirmEachCall | undefined) | undefined
  /** Whether a call may go on to a provider paid for request by request after one paid for by a plan could not answer; absent, it may not. */
  readonly fallbackToPerRequest?: (() => boolean) | undefined
  /**
   * Says whether a party's chain follows no offchain (EIP-3668) lookup: an AI agent, whose lookups are the model's choice, or a protocol integration, whose lookups are what an address
   * wrote. A read of a node (`ETH_NET_0_1.call`) in a chain whose caller or party it says so of is handed `ccipRead: false`, whichever node answers it. Read at each call, because the
   * registry that knows what a principal is starts after the router; absent, no chain is one.
   */
  readonly followsNoOffchain?: (() => ((party: string) => boolean) | undefined) | undefined
  /** Notes how a call of a function that looks a name up ended once a provider was asked, for the report: a count by ending, nothing a caller asked. Absent, none is counted. */
  readonly noteLookup?: (() => ((ending: NameLookupEnding) => void) | undefined) | undefined
  /** Where the router says why a call could not be answered (Rule 19): a line that names a code and a tunnel, never a site or a party. Absent, none is said. */
  readonly say?: ((line: string) => void) | undefined
}
