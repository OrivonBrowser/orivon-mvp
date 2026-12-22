// What the control channel reads, live, from the subsystem context. Split out of ./ipc-validation.ts, which
// keeps the payload shapes and validators and re-exports these names.

import type { CapabilityRequest, InstalledPackage, MarkResult, WebsiteScore } from '../../contracts/index.js'
import type { CodeGrantCaller, UseCtx } from '../use-contracts.js'
import type { CompatEvent, CompatReply, CompatRequest, WeblnRequest } from './compat-validation.js'
import type { DoorRequest, DoorWait } from './door-validation.js'
import type { InstallHost } from './install-host.js'
import type { PayCtx, PayGrant } from './pay-host.js'

/**
 * What `app.requestGrant`'s own dialog needs to know about the calling tab
 * -- the same shape as `../../main/consent/request-grant.js`'s
 * `DialogCaller`, declared again here rather than imported so this module
 * stays free of any dependency on `../../main/`: the two are kept in sync by
 * `ipc.test.ts` and `request-grant.test.ts` both exercising the same
 * `ConsentPrompt` contract, the same way `SenderFrameLike` and
 * `ManifestHintEvent` (`../../main/install/manifest-hint.js`) stay in sync
 * without either importing the other.
 */
export interface RequestGrantCaller {
  readonly window: () => unknown
  readonly stillOn: (origin: string) => boolean
  /** An opaque per-tab identity -- `../../main/consent/request-grant.js`'s `DialogCaller.id`, same doc, same reason. */
  readonly id?: unknown
  /** An opaque identity for the document now in the tab that asked, new for each document, compared only by `===`: `CodeGrantCaller.document`. */
  readonly document?: unknown
  /** The calling tab's `WebContents`, opaque here: `../../main/consent/request-grant.js`'s `DialogCaller.contents`. */
  readonly contents?: () => unknown
}

/**
 * The one field of `SubsystemContext` (../../main/registry.js)
 * `transport/dispatch/app.ts`'s 'app.requestGrant' case needs, read via THIS object's
 * own live getter on every call rather than captured once: `registerBrokerIpc`
 * runs before request-grant-subsystem publishes it (subsystems.ts's own
 * ordering comment), so grabbing the value at wiring time would freeze it at
 * `undefined` forever. A real `SubsystemContext` satisfies this shape
 * structurally; ipc.test.ts needs only a plain object with this one field.
 * Lives here, alongside the payload shape it pairs with, rather than in
 * transport/dispatch/app.ts: both ipc.ts's `handleControlRequest` and transport/dispatch/app.ts's
 * `dispatchApp` need this same type, so it lives in the this shared
 * module rather than in either one.
 */
export interface RequestGrantCtx {
  readonly requestGrant: ((origin: string, request: CapabilityRequest, caller: RequestGrantCaller, abandoned?: AbortSignal) => Promise<boolean>) | undefined
}

/**
 * `trust.websiteScore`'s lookup (ADR-0058), read lazily from the same context object for `RequestGrantCtx`'s
 * reason: the score client is built with the shell's services, long after the broker is wired. Optional, so a
 * context that carries only `requestGrant` still satisfies `ControlCtx`.
 */
export interface TrustCtx {
  readonly websiteScore?: ((origin: string, address: string) => Promise<WebsiteScore>) | undefined
  /** `trust.mark`'s lookup: what an `<orivon-mark of>` element would draw, answered by the same providers and the same allowance as `websiteScore`. */
  readonly websiteMark?: ((origin: string, of: string) => Promise<MarkResult>) | undefined
}

/** What `orivon.fetch` asks of the browser's reader for one call: the page that asked, the tab it is in, and the address and the two options the call may carry. */
export interface PageFetchRequest {
  /** The calling page's origin, derived by the transport from the sending frame. */
  readonly origin: string
  /** The web contents of the calling tab, whose tunnel choice the read follows. */
  readonly senderId: number
  /** The address of the calling tab's top frame, whose origin names the cache partition of the read; undefined when it has none. */
  readonly topUrl: string | undefined
  readonly input: string
  readonly method?: 'GET' | 'HEAD'
  /** One byte range, as HTTP writes it (`bytes=0-99`). */
  readonly range?: string
  /** Ends the read: before the head it rejects `closed`, after it the body errors `closed`. */
  readonly signal: AbortSignal
}

/** The head of what a read answered, as the page's `Response` takes it. */
export interface PageFetchHead {
  readonly status: number
  readonly statusText: string
  /** Every header a page may see: the browser's own marks and the cookies a server set are gone. */
  readonly headers: ReadonlyArray<readonly [string, string]>
  /** The address as a page writes it. */
  readonly url: string
  readonly redirected: boolean
  readonly checked: boolean
}

export interface PageFetchResult {
  readonly head: PageFetchHead
  /** The body, null for a HEAD read and for an answer with no body. It errors with an `OrivonError`: `closed`, `timeout` or `reset`. */
  readonly body: ReadableStream<Uint8Array> | null
  /** Ends the read now and frees what it holds: the transport calls it when the body's port closes or the grant is withdrawn. Safe to call more than once. */
  readonly abort: () => void
}

/** `orivon.fetch`'s reader, which rejects with an `OrivonError` when the call has no answer to give. */
export type PageFetch = (request: PageFetchRequest) => Promise<PageFetchResult>

/** The reader behind `orivon.fetch`, read lazily from the same context object for `TrustCtx`'s reason: the shell it is built with comes after the broker is wired. */
export interface FetchCtx {
  readonly pageFetch?: PageFetch | undefined
}

/**
 * What an app's `orivon.app.onOpenUrl`, `requestSchemeHandler` and `isSchemeHandler` reach (d-0596): the shell's
 * routing of a link scheme to an app. Read live like `TrustCtx`, because the shell is built after the broker is wired.
 */
export interface SchemeHost {
  /**
   * The next link routed to `origin`'s app, or null after a wait with none (the page asks again). Ends, answering
   * null, when `abandoned` fires or the page that asked (`contents`, the sending tab) leaves: a link must never be
   * handed to a document that is gone.
   */
  readonly nextUrl: (origin: string, abandoned: AbortSignal, contents: unknown) => Promise<string | null>
  /** Asks the person whether `origin`'s app becomes the default for `scheme`; false when it may not or they decline. */
  readonly requestHandler: (origin: string, scheme: string, caller: RequestGrantCaller) => Promise<boolean>
  readonly isHandler: (origin: string, scheme: string) => Promise<boolean>
  /**
   * Whether an integration the person installed names `origin` as taking links of `scheme` (of any scheme with none), and has
   * not been switched off or revoked. The install question named the scheme, so such an app needs no capability grant to be
   * handed the links of that scheme, and to be asked whether it becomes their default.
   */
  readonly declares: (origin: string, scheme?: string) => boolean
}

export interface SchemeCtx {
  readonly schemeHost?: SchemeHost | undefined
}

/**
 * What a compatibility shim's request is handed to act as its page: the page's own code calls, never anyone else's. Every
 * one is made for the origin the transport derived from the sending frame; a handler names no origin, caller or deadline.
 */
export interface CompatTools {
  /** Aborts when the page no longer waits for the answer: a budget the page set ran out. A request that sent none (`NO_BUDGET`) never aborts it, and what ends such a request is the person's answer or the page leaving. */
  readonly abandoned: AbortSignal
  /** The tab that asked, for a question or notice drawn in it. */
  readonly caller: CodeGrantCaller
  /** Whether the origin holds `group` of `code` now, exactly as asked. */
  readonly holds: (code: string, group: string) => boolean
  /** The ordinary code-grant question (`use.request`): asks for the groups of the codes the person has not yet answered. Rejects as `use.request` does; says nothing of what was answered. */
  readonly ask: (codes: readonly string[], groups: readonly string[]) => Promise<void>
  /** Takes the frame's one place for an open question, as `ask` does while it waits, for a notice the shim shows in its stead; `limit` while another question holds it. Returns the release. */
  readonly holdQuestion: () => () => void
  /** The signal a notice shown in a question's stead ends on: the page no longer waits (`abandoned`). No clock of the browser's ends it, as none ends a question. */
  readonly noticeSignal: () => AbortSignal
  /** Whether asking for `codes` and `groups` would draw nothing because the person already answered Not now (for these codes or for the visit) and nothing is granted in full. */
  readonly declined: (codes: readonly string[], groups: readonly string[]) => boolean
  /** Records a Not now for `codes` and `groups` and for the rest of the visit, as the person's own would be, when the page that asked is still on the origin: the mark a notice leaves in a question's stead. */
  readonly decline: (codes: readonly string[], groups: readonly string[]) => void
  /** One call of a function of a granted code, as the origin's own `use.call`. */
  readonly call: (code: string, fn: string, args: readonly unknown[]) => Promise<unknown>
  /** Takes one group of a code back from the origin. */
  readonly revoke: (code: string, group: string) => boolean
  /** The site's right to ask for payments (`PAY_0_1`'s `request` group), asked of the person once per site and held, as `pay.request` takes it; rejects `denied` when the person declined or declined earlier. */
  readonly payGrant: () => Promise<PayGrant>
}

/** Answers one request of a shim. It throws nothing the page should read: an error of the shim is a reply with `ok: false`. */
export type CompatHandler = (origin: string, request: CompatRequest, tools: CompatTools) => Promise<CompatReply>

/** Answers one request of `window.webln`, as a handler does: a failure is a reply with `ok: false`. */
export type WeblnHandler = (origin: string, request: WeblnRequest, tools: CompatTools) => Promise<CompatReply>

/** Who is waiting for an event: the frame the wait came from, which the shim keeps at most one wait for. */
export interface CompatWait {
  readonly frame: object | null
}

/**
 * Waits for the next events of a shim for one page (`compat.awaitEvent`) and answers them, or null when the wait ended with none: main
 * ends each wait at its own deadline, when the page navigates or goes, or when the same frame starts another wait.
 */
export type CompatWaiter = (origin: string, wait: CompatWait, tools: CompatTools) => Promise<readonly CompatEvent[] | null>

/** Main's answer to the page doors (`door.request`, `door.wait`): a reply for a call, and for a wait the events owed to the page, or null when it ended with none. */
export interface DoorHost {
  readonly request: (origin: string, request: DoorRequest, tools: CompatTools) => Promise<CompatReply>
  readonly wait: (origin: string, wait: DoorWait & CompatWait, tools: CompatTools) => Promise<readonly CompatEvent[] | null>
}

/** The shims main has installed, by the control method that reaches them (`compat.ethereum` is `ethereum`, `compat.bitcoin` is `bitcoin`, `compat.nostr` is `nostr`, `compat.webln` is `webln`, `compat.awaitEvent` is `ethereumEvents`). Read live, like the rest of the context. */
export interface CompatHost {
  readonly ethereum?: CompatHandler | undefined
  readonly webln?: WeblnHandler | undefined
  readonly bitcoin?: CompatHandler | undefined
  readonly nostr?: CompatHandler | undefined
  readonly ethereumEvents?: CompatWaiter | undefined
  readonly doors?: DoorHost | undefined
}

export interface CompatCtx {
  readonly compat?: CompatHost | undefined
}

/**
 * What `orivon.integrations.installed`, `orivon.integrations.install` and `orivon.app.clientId` reach in the browser, live like the rest of the context: each is built
 * with the shell's services, after the broker is wired. The grant of the two reads is the broker's check, made before either runs.
 */
export interface BrowserReadsCtx {
  /** The packages installed in this browser, built-ins included. */
  readonly installedIntegrations?: (() => Promise<readonly InstalledPackage[]>) | undefined
  /** This computer's id for `origin`; rejects `unavailable` while usage statistics are off. */
  readonly clientId?: ((origin: string) => Promise<string>) | undefined
  /** What `orivon.integrations.install` reaches: the person's sheet and the install behind it. No grant is checked before it: the person's answer in the sheet is the consent. */
  readonly installHost?: InstallHost | undefined
}

/** What the control channel reads, live, from the subsystem context. */
export type ControlCtx = RequestGrantCtx & TrustCtx & FetchCtx & SchemeCtx & UseCtx & PayCtx & CompatCtx & BrowserReadsCtx
