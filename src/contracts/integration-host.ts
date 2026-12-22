// Transcribed from docs/architecture/integration-hosting.md, section "The page-hosted API".
//
// integration-host.ts - What a page-hosted integration is handed to answer with
//
// The only global of this file, `window.orivonIntegration`, exists in the
// sealed host document of an integration whose `hosting` is `page`, and in no other document: an ordinary
// tab, a Web3site's own page and a dashboard never see it. A component
// reaches the same operations through the WIT world in
// resources/wit/orivon-integration.wit.

import type { OrivonNet, OrivonSecrets } from './capability-api.js'
import type { Datagram } from './handles.js',
import type { OrivonNative } from './integration-host-native.js'
import type { CallRow } from './integration-protocols.js'
import type { StandardCode, OrivonUse } from './standards.js'

/**
 * What the browser hands a function of a provided code with each call, and
 * nothing more: how deep the chain of calls is, when the answer is no longer
 * wanted, a signal that fires then, the calls it may make and a way to say
 * what it is doing, and what the caller asked of the proof of the answer. It names neither the site, nor the request the call
 * serves, nor the code as the asker wrote it: an integration learns what its
 * own call carries and nothing of what the person browses.
 */
export interface IntegrationCallContext {
  /** 1 for a call a site or the browser made, one more for each call made inside it; past 4 the browser refuses it `'limit'`. */
  readonly depth: number
  /**
   * Milliseconds since the epoch at which the call is over; `Infinity` when the function declares no deadline, as a
   * function of an Account may, and the call then has no time limit: never pass it to a timer. A nested call inherits what is left.
   */
  readonly deadlineAt: number
  /**
   * Fires when the answer is no longer wanted: the deadline passed or the asker left. For a function that streams
   * its result, also when the asker cancels the stream or the stream is cut off for waiting too long between items,
   * for running too long in all, or for an item or a final value the browser refused.
   */
  readonly signal: AbortSignal
  /**
   * `orivon.use` for this call: what it asks carries the request this call
   * serves, what is left of its deadline and depth + 1. A nested call made
   * through `OrivonIntegrationHost.use` instead is a call on the
   * integration's own behalf.
   */
  readonly use: OrivonUse
  /**
   * Says what this call is doing now, for the loading screen of the page load it serves. The rules bind every browser that
   * hands out a context, and an integration may rely on each:
   * - Always present. A call that serves no page load (a site's own `orivon.use`, a background task, a check the person does
   *   not watch) gets one that does nothing, and the integration is never told which it has: it cannot behave differently
   *   for a screen that is watched.
   * - Never throws and returns nothing. A line that breaks a rule below, a line after the call ended and a flood of lines are
   *   dropped without a word.
   * - Plain text. The browser shows it attributed to this integration, under the row or resolver name the person knows it
   *   by, never as the browser's own words; markup is shown as the characters it is written in and never rendered, and
   *   control characters and direction overrides are removed.
   * - At most 100 characters; a longer line is cut with an ellipsis. `detail` replaces the last line, so only the latest is
   *   kept, and `fraction`, when given, is how far along the call is, between 0 and 1: any other number is ignored.
   * - Merged to the screen's rate: lines come as often as the integration likes, the screen takes the latest a few times a
   *   second, and a line replaced before it was shown is never shown.
   */
  readonly progress: (detail: string, fraction?: number) => void
  /**
   * Says that the answer this call is giving is proven: the integration checked it against a chain it follows, as a light client does, and did not take it on
   * a server's word. It says it beside the answer, never inside it, so no standard's shape changes for it. `block`, when given, is the block the answer was
   * proven at: a whole number from 0 to 9007199254740991. The rules bind every browser that hands out a context, and an integration may rely on each:
   * - Always present, and never throws or returns anything. A call to it with a `block` that is no such number, a call after the call ended and a call of a
   *   function that streams its result are dropped without a word, and the answer stays unproven: an answer is proven only by a call that was heard.
   * - Says nothing for the next call: each call starts unproven, and a nested call made through `use` is proven by the integration that answers it, never by this one.
   * - Calling it again replaces the block; no call takes the mark back.
   * - A caller that did not ask for proof (`UseOptions.proof`) is answered as it would be without any: a site learns nothing of whether a provider proves.
   *   One that asked reads `proven` and `block` with the value.
   * - The browser believes the word of the integration and shows the integration's level beside what it served, so a person judges how far to trust it.
   */
  readonly prove: (block?: number) => void
  /**
   * What the caller asked of the proof of this call's answer with `UseOptions.proof`: `'with'` (it reads whether the answer is proven) or `'only'` (an answer that is not
   * proven is passed over). Present only when the caller asked; a call that asked nothing carries no member, and the rules bind every browser that hands out a context:
   * - Only an integration's own call can ask, as `UseOptions.proof` says: a site's `orivon.use` ignores it, so a context never carries it for a site's call and no site
   *   learns anything from it, nor whether a provider proves.
   * - It changes nothing the browser checks. A function that can answer more than it can prove may give that more to a caller that asked `'with'`, and then does not call
   *   `prove`: the answer reaches that caller as unproven. To a caller that asked `'only'` such an answer is passed over, and to one that asked nothing it must not be given.
   * - It names nothing else of the caller: not which integration asked, nor the site or request the call serves.
   */
  readonly proof?: 'with' | 'only'
  /**
   * The "Load sites from" row a `canonical` or `mount` call of `PROTOCOL_0_1` serves, and a `read` of a mount made for a row another integration brought with a server (`CallRow.endpoint`),
   * whose fetch lasts as long as the call that carries it; left out on every other call. It names the row and whether it is this
   * integration's own (`CallRow.own`), so one protocol that brings several rows tells which a call is for. It names neither the site nor the address.
   */
  readonly row?: CallRow
  /**
   * The opaque stamp of the space the browser keeps for a call, for an integration that keeps something for each space (a cache, a key, a folder): what it keeps under the stamp is that
   * space's alone. The rules bind every browser that hands out a context, and an integration may rely on each:
   * - Present on a call that serves a site's own request (the site's own space); on a nested call made through `IntegrationCallContext.use` for it (a space of its own for the
   *   pair of the principal at the root of the chain, a site or an integration acting for itself, and the integration that made the nested call: never the root's own space and never
   *   another integration's); and on a call of an integration's own (`OrivonIntegrationHost.use`, the integration's own space). Left out on a call the browser made for itself. A call whose
   *   space the browser cannot name (a root that runs for no origin, code storage stopped) is refused `unavailable` and never reaches the integration.
   * - A stamp is opaque: a name that cannot be turned back into an origin, never the same for two spaces, and the same for one space until its data is cleared (`OrivonIntegrationHost.onForget`).
   * - It is the stamp of the space on the route the call travels, so a site on a tunnel and the same site off it are two spaces.
   * - A Delete of a site retires the site's own space and every pair space made with the site at the root of its chain, whether the integration kept something in it or only read, and tells
   *   `onForget` each stamp; the removal of the integration that made the nested calls names each pair it holds anew, so a reinstalled integration is handed a new stamp for each,
   *   for as long as the browser still holds the integration's retirement count (it holds the newest 4,096 retirements of every principal together; past that, a pair may be named as it was before the removal).
   */
  readonly partition?: string
  /**
   * The opaque id of the site a call serves, for an integration that keeps something for each site beyond what a Clear of the site's data removes: what it keeps under the id is that site's alone. The rules bind every
   * browser that hands out a context, and an integration may rely on each:
   * - Present on a call that serves a site's own request (the site's id); on a nested call made through `IntegrationCallContext.use` in a site's chain (the id of the pair of the site at the root of the chain and the
   *   integration that made the nested call, never the site's own and never another integration's); and on a call of an integration's own (`OrivonIntegrationHost.use`), where it is the integration's own id,
   *   the same in every profile it is handed in and never ended by a site's Delete. Left out on a call the browser made for itself and on one in a chain that began at another integration.
   * - It is the same on every call made for the site (or for the pair) in this profile, and it is kept across a Clear of the site's data (`OrivonIntegrationHost.onForget`'s `cleared`), where `partition` is replaced. Only
   *   a Delete of the site ends it (in one profile too: the removal of the site's separate storage there), with the id of every pair made with the site at the root of a chain: the next call made for the site
   *   afterwards is handed a new id, and `onForget` tells the integration the ids a Delete ended as `siteIds`. The Delete asks the person whether the site's id ends with it, the box ticked unless the person unticks it:
   *   a Delete on which the person unticked the box ends no id, so the site added again is handed the id it had, `siteIds` names nothing for it, and every integration the site used can recognise it again. The browser remembers
   *   the generation of at most 65,536 deleted sites in a profile's folder; a site deleted before the newest of them may be handed an id it was handed before.
   * - It is opaque: text that cannot be turned back into an origin or a name, never the same for two sites, and never handed to the site itself. An integration does not put it in an answer; the asker would learn it.
   * - An integration may therefore recognise a site it has met before, after the person cleared that site's data. The id tells it nothing else about the site.
   */
  readonly siteId?: string
}

/**
 * One function of a provided code. `context` comes first, then the
 * positional arguments the standard defines, already checked against its
 * shape. The result is checked against the shape the standard defines
 * before the asker sees it. A function that throws is answered `'unavailable'`
 * to the asker, so the router walks the person's order to the next provider;
 * the same holds for a failure a component returns. A function that writes
 * (one of a group its standard places in a write section) is answered
 * `'timeout'` for every failure instead, since the write may have left and the
 * next provider must not be handed the same bytes, and `'timeout'` ends the
 * walk. `'invalid'` and `'limit'` come only from the browser's own checks and
 * from an error made by `OrivonIntegrationHost.refusal` (read as `'invalid'`)
 * or `OrivonIntegrationHost.limit` (read as `'limit'`), which end the walk for a
 * read as for a write. The words the integration gives an error made by
 * `refusal`, `limit`, `unavailable` or `unsent` reach the asker, for a function that
 * writes as for one that reads, under the rule each of them states. A function that
 * writes and throws the error made by `OrivonIntegrationHost.unsent` says that it sent
 * nothing and kept nothing: the call is answered `'unavailable'` instead of `'timeout'`,
 * with its words, and the walk ends there: no other provider is handed the write.
 *
 * A function whose standard declares a stream (`result.kind` is `'stream'`)
 * returns an async iterable instead, such as an async generator: each value it
 * yields is an item, and the value it returns when it finishes is the final
 * value. The browser reads it one item at a time, checks each item and the
 * final value against the shapes the standard declares, and passes them on as
 * the asker's `CodeStream`. `context.signal` fires when the asker cancels, when
 * the stream waits too long for an item or runs too long in all, and the
 * browser then calls the iterator's `return()`; items yielded after that are
 * dropped. A function that throws before it has yielded its first item is
 * answered `'unavailable'`, so the router walks on to the next provider; one
 * that throws after an item has gone out ends the stream with `'unavailable'`
 * and no other provider takes over, since that would splice two providers'
 * answers. A stream function that returns a plain value, or a plain function
 * that returns an iterable, gives an answer of the wrong shape, and the call
 * ends `'invalid'` as it does for an item that breaks its shape.
 */
export type IntegrationFunction = (
  context: IntegrationCallContext,
  ...args: readonly unknown[]
) => unknown

/**
 * The functions an integration implements for one code, by the names the
 * standard's module defines. Frozen when `provide` takes it.
 */
export type IntegrationImplementation = Readonly<Record<string, IntegrationFunction>>

/** Where a tunnel is asked to reach, and for whom. */
export interface TunnelTarget {
  readonly host: string
  readonly port: number
  /**
   * A token that stays the same for every connection of one identity the browser keeps apart (a site, a profile, a temporary
   * session, a node) and differs between identities, so a tunnel that isolates its circuits by it, as Tor does by a SOCKS
   * sign-in, gives each identity circuits of its own. It names no origin and cannot be turned back into one; the browser does
   * not check that the tunnel uses it.
   */
  readonly isolation: string
}

/** One stream of tunnelled traffic, as the plaintext bytes of the connection. */
export interface TunnelStream {
  readonly readable: ReadableStream<Uint8Array>
  readonly writable: WritableStream<Uint8Array>
}

/**
 * Opens one stream to `target`, through the tunnel the integration runs. Reject with `code: 'notFound'` when the tunnel's far end
 * says the name does not exist, and `'reset'` when the destination refused or never answered: neither counts against the tunnel.
 * Any other code, or none, does.
 */
export type TunnelOpener = (target: TunnelTarget) => Promise<TunnelStream>

/** One datagram of tunnelled traffic. `address` is the far end: a name or an address as the asker gave it, never resolved on this computer. */
export type TunnelDatagram = Pick<Datagram, 'data' | 'address' | 'port'>

/** One datagram channel through the tunnel. A datagram may be lost and is never split; closing either side ends the channel. */
export interface TunnelDatagrams {
  readonly readable: ReadableStream<TunnelDatagram>
  readonly writable: WritableStream<TunnelDatagram>
}

/** Opens a datagram channel for one identity (`TunnelTarget.isolation`). */
export type TunnelDatagramOpener = (target: Pick<TunnelTarget, 'isolation'>) => Promise<TunnelDatagrams>

/** The most steps one plan may declare, and the most characters of a step's reason. */
export const AGENT_PLAN_LIMITS = { steps: 16, whyChars: 160 } as const

/** One call an AI agent intends to make. */
export interface AgentPlanStep {
  /** A code the agent's entry declares in `uses`. */
  readonly code: StandardCode
  /** A function of that code. */
  readonly fn: string
  /**
   * Why the agent intends the call, in its own words: plain text of at most `AGENT_PLAN_LIMITS.whyChars` characters. The browser shows it
   * beside the call under a label saying the agent wrote it, never as the browser's own words, and never as markup.
   */
  readonly why: string
}

/**
 * The ways the person can put an AI agent, each a choice of how much the browser asks about the agent's calls. Only the person chooses one, in the
 * browser's own interface; the agent reads it with `OrivonAgentHost.mode` and can never set it.
 */
export const AGENT_MODES = ['manual', 'edits', 'plan', 'auto'] as const

export type AgentMode = typeof AGENT_MODES[number]

/** What only an AI agent's host is handed. */
export interface OrivonAgentHost {
  /**
   * Declares what the agent intends before it makes a call that asks the person. The browser draws a card listing the steps in each group's
   * own words, and resolves once the person has pressed Go ahead. A plan replaces the one before it.
   *
   * Rejects `'denied'` when the person presses Not now or closes the card, and when the agent is stopped meanwhile; `'invalid'` for no steps,
   * more than `AGENT_PLAN_LIMITS.steps`, a step whose code the entry does not declare in `uses`, whose function the code does not define, or
   * whose reason is not text within `AGENT_PLAN_LIMITS.whyChars`; `'limit'` while an earlier plan is still on the card.
   *
   * A call of a function that writes or spends, or that reaches an Account, goes through only if it is in the plan the person has accepted
   * and the plan has not ended: a call outside it makes the browser draw a card for the changed plan first, and its refusal reaches the
   * agent as `'denied'`, which says no more than that the person did not allow it. A plan ends when the agent declares another, when the person
   * stops the agent and after a time the browser fixes. In `'manual'` mode a call that writes or spends is also confirmed by the person each time,
   * never for the session; the browser's question shows the facts of the call, and beside them this step's `why`. The other modes answer some of
   * these questions themselves (see `mode`); none answers the Account's or a payment's own sheet.
   *
   * In `'plan'` mode every plan ends with a card that has three presses. Go ahead, ask each change and Go ahead, edit automatically resolve, and
   * the agent is in `'manual'` or `'edits'` mode from then on; Keep planning rejects `'denied'` and the agent stays in `'plan'` mode.
   */
  plan(steps: readonly AgentPlanStep[]): Promise<void>

  /**
   * The mode the person has put this agent in, as it is now. It can change between two calls, because the person can change it at any time and a
   * press on the Go ahead of a plan card in `'plan'` mode changes it too, so an agent reads it again at the start of each piece of work and never
   * keeps what it read. Nothing here sets a mode, and no call of the agent does. What each means for the agent:
   * - `'manual'`: a plan is declared before a call that writes or spends, and each such call is confirmed by the person one by one. The default.
   * - `'edits'`: a call whose effect stays on this computer goes ahead with no question and no plan. A call that sends something out, signs with an
   *   Account or pays still needs a plan and the person's confirmation each time.
   * - `'plan'`: the agent may read and look. Every call that would change something is refused `'denied'` with no question to the person, so none
   *   should be tried. The agent ends by telling the person its plan in words and declaring it with `plan`; the person approves it, which lets the
   *   same task go on in `'manual'` or `'edits'` mode, or asks for more planning.
   * - `'auto'`: the browser asks the person none of its questions about the agent's calls: no plan card, no confirmation of a call, no question about an
   *   address the agent wrote itself, about reading a website or about publishing. The browser runs no check before publishing: one is the publishing
   *   integration's own, if it runs one, and what it finds comes back as that integration's answer. The Account's and the payment's own sheets and the
   *   grant of a group the agent does not hold still ask, and the agent acts only on what the person asked.
   *
   * Rejects `'denied'` once the agent has been switched off.
   */
  mode(): Promise<AgentMode>
}

/**
 * What the person's router did with a port the holder asked it to open (`OrivonRouterPort.open`). `off`: nothing was asked, because the browser follows
 * a tunnel for this integration, so no router is asked. `searching`: the router has not answered yet. `mapped`: the router forwards `port` to this computer.
 * `none`: no router on the network answered, or the one that did refused. `not-public`: the router's own address is not a public one, so a forwarded port
 * would reach nobody.
 */
export type RouterMapping =
  | { readonly state: 'off' }
  | { readonly state: 'searching' }
  | { readonly state: 'mapped', readonly port: number }
  | { readonly state: 'none' }
  | { readonly state: 'not-public' }

/**
 * Opens one port on the person's router, under a held `tcp.router` grant (manifest.js). The router is asked for exactly the port, never another, and
 * the answer is the router's word, checked by the browser (`RouterMapping`). The port stays open, and its lease is renewed, until `close`, until the grant
 * is withdrawn or until the integration's page ends: the browser lets go of it then. It is the holder's to listen on it (`net.listen`
 * with `scope: 'network'`, under `listen.network`): this opens no socket.
 */
export interface OrivonRouterPort {
  /**
   * Asks the router to forward `port` and resolves with its answer, at the latest after fifteen seconds with `searching` when it has not said. Asking for
   * the port already open resolves with the router's present answer and asks again for nothing. Rejects `'denied'` when no held `tcp.router` pattern covers
   * `port`, and `'invalid'` for anything but a whole number from 1024 to 65535.
   */
  open(port: number): Promise<RouterMapping>
  /** Tells the router to let go of `port` and resolves once it has, or after four seconds. Closing a port that is not open resolves. */
  close(port: number): Promise<void>
}

/** One fact of a report: a count or a measure, a switch, or one word of letters, digits, `.`, `_` and `-` (at most 48). */
export type ReportFact = number | boolean | string

/**
 * `window.orivonIntegration`: how a page-hosted integration answers the
 * browser. It holds no caller, no site and no one on whose behalf a call
 * runs; what it can do is what its type and the grants the person made at
 * install allow.
 */
export interface OrivonIntegrationHost {
  /** The version of this surface. */
  readonly version: 0

  /**
   * Answers a code. Once per code the integration declares in its manifest
   * entry: a second call for a code, or a call for a code the entry does not
   * declare, throws `'invalid'`. A declared code is one of the entry's
   * `codes` or, for a type without `codes`, the code its type answers
   * (`NAMES_0_1` for `name-resolution`, and likewise for the others the
   * module registry maps); a `tunnel` entry provides no code and uses
   * `provideTunnel`. The functions are checked against the
   * standard's module at the call: a name the module does not define, a
   * function the module defines and the implementation lacks, or a group
   * the core answers itself (`coreAnswered`) throws `'invalid'`, so an
   * integration implements the groups it provides and never the core's.
   * A call the browser makes before `provide` has run for its code is
   * answered `'unavailable'`.
   */
  provide(code: StandardCode, implementation: IntegrationImplementation): void

  /**
   * Asks the browser for standard codes, as `orivon.use` does for a site and
   * with the same rules, on the integration's own grants: the codes its entry
   * declares in `uses`, as the person granted them at install. Never the
   * grants of the site or the request it serves. This `use` is for calls on
   * the integration's own behalf (a fresh request, depth 1); a call that
   * serves an inbound one goes through `IntegrationCallContext.use`.
   */
  readonly use: OrivonUse

  /**
   * Says that something the integration depends on has gone wrong or is well again, in its own words, so that the person can read why it is
   * struggling. `id` names the matter (`'vaults'`): a lower-case letter, then lower-case letters, digits and hyphens, at most 32 characters
   * in all. It can be called at any time, inside a call or outside one, and the rules bind every browser, so an integration may rely on each:
   * - Never throws and returns nothing. A report that breaks a rule below is dropped, and the browser's debugging log (which `orivon://report`
   *   sends) says so; no asker and no site learns of it.
   * - With `words`, it is one report under `id`. The words are plain text of at most 80 characters (a longer text is cut with an ellipsis),
   *   shown attributed to this integration, under the name the person knows it by, never as the browser's own words; markup is shown as
   *   the characters it is written in and never rendered, and control characters and direction overrides are removed. Without `words`, it
   *   clears `id`: the reports under it are forgotten at once.
   * - Reports under one id that come close together (three inside ten minutes, *provisional*, the browser's rule for any integration's
   *   failures) make the integration read as failing in the pages that show how each integration stands, with these words; an older report
   *   is forgotten. Fewer reads as nothing.
   * - With `{ standing: true }`, the report states what is wrong now and not that it went wrong once: the integration reads as failing at
   *   once, with these words and no count, until `condition(id)` clears it. A standing report under an id that already holds one replaces
   *   its words and keeps the moment the failing began; a report of either kind under an id replaces whatever the id held. A standing
   *   report belongs to the document that made it: it is kept while the browser starts a host again after a crash, so the person reads
   *   the last thing the page said, and it is forgotten once the new document is up, when the host is ended or sleeps, or when the
   *   integration is removed. A page that is up says again what is still wrong. It counts as one of the 4 ids below.
   * - It changes what the person reads and nothing else: the integration stays in the person's order of providers, is asked as before, and
   *   what it answers is used as any answer is.
   * - At most 4 ids hold reports at once, for the whole integration; a report under a fifth is dropped until one is cleared or forgotten.
   */
  condition(id: string, words?: string, options?: { readonly standing?: boolean }): void

  /**
   * Says what a bug report states of this integration, under its name. Each call replaces the facts of the one before; the browser keeps the last ones while it runs, also while the host sleeps. At most 128 facts; a key
   * is a lower-case letter, then lower-case letters, digits, `.` and `-`, at most 48 characters. `detail` is plain text of at most 4096 bytes that joins a report only when the person ticks this integration's
   * box, which is off for each report. Facts that break a rule are dropped whole and the log says so. Never throws, returns nothing, tells no site anything.
   */
  report(facts: Readonly<Record<string, ReportFact>>, detail?: string): void

  /** Runs a program the person installed and exchanges lines of text with it. Present only on the page host of a declaration that names `capabilities.native`. */
  readonly native?: OrivonNative

  /**
   * Makes the error for a function of a provided code to throw when it declines the call on purpose, as when the service it stands for will
   * not take what was asked: `throw orivonIntegration.refusal('the explorer rejected the transaction', 'the explorer rejected the transaction')`. The asker is answered `'invalid'`,
   * and the router's walk ends there with no other provider asked, for a read as for a write. Any other failure of a function is `'unavailable'`, or `'timeout'` for a write, and the
   * walk goes on or ends accordingly.
   * `reason` is plain text for the developer: it reaches the browser's debugging log under the rule that governs the words of any error a function throws, and is never part of what
   * the asker is answered. `words`, when given, are what the asker is told: the browser cleans them as it does the words of `condition` (one line of plain text, at most 80
   * characters, cut with an ellipsis) and tells the asker `<the integration's name>: <words>`, so they are read as the integration's and never as the browser's; text that is empty
   * once cleaned, and any value that is not a string, leaves the browser's own words. A stream that has yielded an item ends as any other failure does: no other provider takes it
   * over. Never throws: a `reason` that is not text is read as empty.
   */
  refusal(reason: string, words?: string): Error

  /**
   * Makes the error for a function of a provided code to throw when what was asked reaches a bound the integration keeps for its asker, as a space that is full or a turn that is
   * taken: `throw orivonIntegration.limit('this site keeps as much as it may', 'this site keeps as much as it may')`. The asker is answered `'limit'`, and the router's
   * walk ends there with no other provider asked, for a read as for a write. `reason` is plain text for the developer: it reaches the browser's debugging log under the rule that
   * governs the words of any error a function throws, and is never part of what the asker is answered. `words`, when given, are what the asker is told, under the rule of
   * `refusal`'s: one line of at most 80 characters, told as `<the integration's name>: <words>`. An error that only carries the code `'limit'`, as the failure of a nested call
   * does, is not this one and reads as any other failure. A stream that has yielded an item ends as any other failure does. A component has no such error: what it returns
   * reads as `'unavailable'`. Never throws: a `reason` that is not text is read as empty.
   */
  limit(reason: string, words?: string): Error

  /**
   * Makes the error for a function of a provided code to throw when it cannot answer and wants the asker told why in its own words:
   * `throw orivonIntegration.unavailable(words)`. The call ends `'unavailable'` as any failure of a function does, and the router's walk goes on to the next
   * provider as it does for any other; what `words` adds is only what the asker is told when no other provider answers. A function that writes ends `'timeout'`
   * as any failure of it does, and the walk ends there; the asker is told the words with that `'timeout'`, unless the function can say it sent and kept nothing (`unsent`). The browser cleans `words` as it does the words of `condition` (one line of
   * plain text, at most 80 characters, cut with an ellipsis) and tells the asker `<the integration's name>: <words>`, so they are read as the integration's and never as the
   * browser's; text that is empty once cleaned, and any value that is not a string, makes a bare `'unavailable'` (a bare `'timeout'` for a write). Never throws.
   */
  unavailable(words: string): Error

  /**
   * Makes the error for a function that writes to throw when it can say that the write sent nothing and kept nothing: `throw orivonIntegration.unsent(words)`. The asker is answered
   * `'unavailable'`, not `'timeout'`, with the words, and the router's walk ends there: no other provider is handed the write, since what a write names (a staged upload, an import, a feed's label, a
   * key) is often held by the provider that was asked and by none other, so a second provider could only refuse it in words that hide why the first could not. Throw it only when nothing of the call left this
   * integration (no request was made to a service, no file written, no record queued) and nothing was kept for it. A function that has begun to send, or that cannot tell whether anything was kept,
   * throws `unavailable(words)` instead, which ends `'timeout'` for a write. The browser cannot check the claim; it is the integration's, as the words are.
   * `words` are what the asker is told, under the rule of `unavailable`'s: one line of plain text of at most 80 characters, cut with an ellipsis, told as
   * `<the integration's name>: <words>`; text that is empty once cleaned, and any value that is not a string, makes a bare `'unavailable'`. For a function that reads, the error is
   * `unavailable(words)`'s and the walk goes on as it does for any read. For a function that streams its result the error is `unavailable(words)`'s too, thrown before the first item or not, and
   * ends as that function's other failures do. A stream that has yielded an item ends as any other failure does. A component has no such error: what it returns reads as before.
   * Never throws.
   */
  unsent(words: string): Error

  /**
   * Registers the function the browser calls with the partitions it has retired (`IntegrationCallContext.partition`), when the person clears a site's data or
   * deletes it: the integration drops everything it kept under each. Once: a second call throws `'invalid'`. It is called with at most 64 stamps at a time, each
   * one it was given before and none it was not, and only while the integration's host runs: a host that sleeps is told what it missed when it next starts.
   * What the handler throws is dropped; it is never told which site a stamp was.
   *
   * `cleared` is true, and `partitions` is empty, when the person cleared the data the browser keeps about the sites they visited: the browser replaced what every stamp is made with, so every
   * stamp it ever gave is retired, the ones it still names and the ones it does not. Drop everything kept per site, whatever its stamp, and keep what the integration holds on its own account.
   * It is told to every host the browser holds a record of: an integration it still holds a stamp of, a host that runs, a host owed something, and an integration's instances on a tunnel's route. An
   * integration the browser holds no record of (every stamp it was handed was retired, it has had no instance on a tunnel's route and its host does not run) is not told, and neither is an integration the browser evicted from its record (past 1,024 of them), one whose record it failed to write down, or one whose oldest stamps it trimmed and whose remaining ones were all retired: each may hold data under stamps the browser let go of. A host that sleeps hears it
   * when it next starts, before any call. The stamps the browser holds a record of reach the handler in the calls before the clear, but a host that slept through more of them than the browser keeps for
   * one host is told the clear alone, which names none: a handler that ignores `cleared` can miss stamps.
   *
   * `siteIds` lists the ids (`IntegrationCallContext.siteId`) of the sites a Delete ended that this integration was handed, at most 64 at a time and in the same message as the stamps that Delete retired: drop what is
   * kept under each. It holds at most the ids this integration was handed, and may hold an id that reached it on no call or that it kept nothing under. The browser keeps a bounded record of the ids each integration was handed
   * (*provisionally* 8,192 each and 65,536 together: an integration is not told of the oldest ones past it) and of those a Delete ended that an integration has not yet received (4,096 each, the oldest let go of). It is told on a Delete only, never on a
   * Clear: a Clear of a site's data leaves the id where it is, so `siteIds` is empty then, as it is for a Delete of a site the integration was handed no id for and for a Delete that kept the site's id. A Delete may name ids and no stamps (an integration
   * handed an id after a Clear holds no stamp that Delete retires): a handler that declares three arguments is called then, with `partitions` empty and `cleared` false, and a handler that declares two is not called, since it
   * reads no id. A host asleep at the Delete is told the ids with the stamps it missed, in one message, when it next starts.
   *
   * The handler may return a promise. The browser counts the stamps handled, and stops owing them to this host, only once that promise fulfils (within a minute): a delete that commits later, or that
   * fails, keeps them owed and they are told again when the host next starts, whatever ends the page first. A handler that returns nothing, or throws, is counted at once, as before.
   */
  onForget(handler: (partitions: readonly string[], cleared: boolean, siteIds: readonly string[]) => void | Promise<void>): void

  /**
   * Opens connections of its own, and listens and binds datagram ports. Present
   * only on an integration whose type reaches the network (a network node, a
   * tunnel, data gathering or a protocol) and which holds that reach; absent on
   * every other type, so a logic type has no way out but codes. The same
   * operations, checks and errors as `orivon.net`, and the person's route for
   * the integration's origin beneath them: a listener or a datagram port is
   * served only under a grant the integration holds, as for a site.
   */
  readonly net?: Pick<OrivonNet, 'connect' | 'connectSecure' | 'listen' | 'listenSecure' | 'udpBind' | 'lookup'>

  /**
   * Opens a port on the person's router. Present where `net` is, on an integration whose type reaches the network; what it does is bounded by the grant:
   * `open` rejects `'denied'` unless a `tcp.router` pattern the person allowed at install covers the port, and it rejects so again once the grant is
   * withdrawn, so a page reads the person's decision by asking, each time it starts what needs the port. The browser asks no router for an integration that holds none.
   */
  readonly router?: OrivonRouterPort

  /**
   * `orivon.secrets` for the integration itself: bytes sealed under a key derived from the browser's identity seed and this integration's
   * principal (`integration:<origin>#<declarationId>`), so no other declaration of the origin, no site, and no other integration can open
   * what it seals, and the integration keeps the ciphertext in its own storage. Present in the host of every page-hosted integration and in
   * the Account's panel (`orivonPanel.secrets`), both answered for the one principal the browser bound to the document; the integration's own
   * host and its panel open each other's ciphertext. An instance of the integration that runs on a tunnel's route (a copy serving a site on its own tunnel)
   * seals and opens under a key of that route's own, as its page storage is its own: a ciphertext sealed by the own host or by another route's instance
   * is `'invalid'` there, and what the instance seals opens in none of them. A failure in the panel rejects with a plain object carrying `code` and `message`, not an `Error`. The rules are a site's: `available()` is `false` with no live `secrets` grant
   * (and while the seed is session-only), `encrypt` and `decrypt` reject `'denied'` with none, `'unavailable'` for `encrypt` when no OS
   * keyring keeps the identity, `'limit'` past `LIMITS.secretBytes`, and `'invalid'` for bytes this principal's key did not produce.
   * In a private window the integration runs only when the person allowed it there, and there it opens what its principal sealed in the
   * profile and seals nothing: `available()` is `false` and `encrypt` rejects `'unavailable'`. Never a site's own `orivon.secrets`: a
   * site in a private window opens nothing.
   */
  readonly secrets: OrivonSecrets

  /**
   * Registers the openers the browser calls to carry its own traffic. Present
   * only on an integration whose entry declares type `tunnel`; absent on
   * every other. Once: a second call throws `'invalid'`. The browser calls
   * `open` for each connection routed through this tunnel and never with
   * more than the target and its isolation token. `open` carries the `tcp` kind and `datagrams` the `udp` kind: `datagrams` is
   * called only when the entry's `kinds` holds `udp`, and a second argument without it throws `'invalid'`. A tunnel that gives
   * none refuses datagrams `'denied'`.
   */
  provideTunnel?(open: TunnelOpener, datagrams?: TunnelDatagramOpener): void

  /**
   * Present only on an integration whose entry is of type `ai-agent`; absent on every other, so no other type can put a plan to the person.
   * The browser decides this from the registry's record of the integration, and no message of the page changes it.
   */
  readonly agent?: OrivonAgentHost
}
