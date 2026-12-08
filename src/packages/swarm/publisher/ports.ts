// What the publisher needs from the rest of the browser, as plain functions, so it is unit tested with no window, no node and no host: the folder
// a caller keeps, the check before publishing, the sheet, and the node. `install-publisher.ts` builds them from the real ones.

import type { AnsweredByMode } from '../../../standards/agent-modes.js'
import type { AnnounceCall } from '../../../main/announce/announcer.js'
import type { PreviewOpener } from '../../../main/preview/preview-ports.js'
import type { GateContext, PublishVerdict } from '../../../main/publish-scan/gate.js'
import type { FindingKind } from '../../../main/publish-scan/types.js'
import type { ScanSource } from '../../../main/publish-scan/types.js'
import type { QuestionResult, QuestionSpec } from '../../../main/shell/question/question-spec.js'
import type { YesBook, YesNetwork } from '../../../main/announce/yes-book.js'
import type { FeedKeys } from './feed-keys.js'
import type { NodeApi } from './node-api.js'
import type { SwarmPublishStats } from './stats.js'
import type { UploadJobs } from './uploads.js'

export type PublishCall = AnnounceCall

/** What is left of a call's time for the node to answer in, after the reply itself. */
export const REPLY_MARGIN_MS = 5_000

/** Which node publishes: the browser's own, or the one the person named. */
export type NodeKind = 'builtin' | 'own'

/** The node the person named, as the publisher asks it. */
export interface OwnNodeHandle {
  readonly node: NodeApi
  /** Words that say why the node cannot take a request now, or undefined when it can. */
  readonly ready: () => Promise<string | undefined>
  /** The node's address as it may be shown: a key-like part of it hidden. */
  readonly shown: string
}

/** The node one call goes to, fixed when the call begins: a change of the person's choice meanwhile moves the next call and not this one. */
export interface NodeTarget {
  readonly kind: NodeKind
  readonly node: NodeApi
  readonly ready: () => Promise<string | undefined>
  /** The book a yes to uploading through this node is kept in. */
  readonly network: YesNetwork
  /** The node's address as it may be shown on a sheet, for a node the person named. */
  readonly shown: string | undefined
}

export interface PublisherDeps {
  /** The browser's own node. */
  readonly node: NodeApi
  /** Words that say why the browser's own node cannot take a request now, or undefined when it can: it starts the node when nothing has. */
  readonly nodeReady: () => Promise<string | undefined>
  /** Which node publishes; the browser's own unless the person chose theirs. */
  readonly chosen?: () => NodeKind
  /** The node the person named, once they have; none until then. */
  readonly own?: () => OwnNodeHandle | undefined
  /** Whether `cid` is a root `call.caller` keeps in its own space, asked of the store group as the caller would ask it (`../../packages/ipfs/main/kept-root.ts`). A store that cannot say rejects: that is `unavailable`, never "not kept". */
  readonly keeps: (call: PublishCall, cid: string) => Promise<boolean>
  /** How the folder `cid` that `call.caller` keeps is listed and read. */
  readonly sourceOf: (call: PublishCall, cid: string) => ScanSource
  /** The check before publishing (`../publish-scan/`). */
  readonly check: (caller: string, cid: string, context: GateContext) => Promise<PublishVerdict>
  /** Puts a sheet to the person in the tab `sender` names; `onLink` is what its link does. An abort answers as a way out. */
  readonly ask: (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal, onLink?: () => void) => Promise<QuestionResult>
  readonly previews?: PreviewOpener | undefined
  readonly feeds: FeedKeys
  readonly jobs: UploadJobs
  readonly yes: YesBook
  readonly stats: SwarmPublishStats
  /** Whether the sheet is asked; true unless a test turns it off. */
  readonly askBeforeUpload?: boolean
  /**
   * Whether the person's mode answers a sheet with its yes, so it is not asked and nothing is kept of the answer: `swarm-publish` is the sheet that asks before
   * a folder is uploaded, `swarm-feed` the one that asks before a feed is pointed at a reference not uploaded here. Asked only where the sheet would be drawn;
   * absent, none is answered.
   */
  readonly answeredByMode?: AnsweredByMode
  /** How many times a partition of `caller` has been retired, as a Delete of the site does: a yes given before that is not one any more. Zero without it. */
  readonly retirementsOf?: (caller: string) => number
  readonly now: () => number
}

/** Why a folder was not uploaded, as the caller is told: the check's verdict, or the person's answer to the sheet. */
export type NotUploaded =
  | { readonly verdict: 'exclude', readonly paths: readonly string[] }
  | { readonly verdict: 'ask-agent', readonly kinds: readonly FindingKind[] }
  | { readonly verdict: 'dismissed' }
  | { readonly verdict: 'declined' }
  | { readonly verdict: 'unscanned', readonly reason: string }

export type Uploaded =
  | NotUploaded
  | { readonly verdict: 'ok', readonly reference: string, readonly bytes: number, readonly files: number }
  | { readonly verdict: 'uploading', readonly state: 'sending' | 'paused' }

export interface FeedMade { readonly owner: string, readonly topic: string, readonly manifest: string, readonly sealed: boolean }
export interface FeedUpdated { readonly owner: string, readonly index: number }
export interface BatchListed { readonly state: string, readonly holds: number, readonly used: number, readonly secondsLeft: number }

export interface SwarmPublisher {
  upload: (call: PublishCall, cid: string) => Promise<Uploaded>
  feedCreate: (call: PublishCall, label: string) => Promise<FeedMade>
  feedUpdate: (call: PublishCall, label: string, reference: string) => Promise<FeedUpdated>
  batches: (call: PublishCall) => Promise<readonly BatchListed[]>
}
