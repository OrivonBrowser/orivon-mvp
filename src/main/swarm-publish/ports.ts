// What the publisher needs from the rest of the browser, as plain functions, so it is unit tested with no window, no node and no host: the folder
// a caller keeps, the check before publishing, the sheet, and the node. `install-publisher.ts` builds them from the real ones.

import type { AnnounceCall } from '../announce/announcer.js'
import type { PreviewOpener } from '../preview/preview-ports.js'
import type { GateContext, PublishVerdict } from '../publish-scan/gate.js'
import type { FindingKind } from '../publish-scan/types.js'
import type { ScanSource } from '../publish-scan/types.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { YesBook } from '../announce/yes-book.js'
import type { FeedKeys } from './feed-keys.js'
import type { NodeApi } from './node-api.js'
import type { SwarmPublishStats } from './stats.js'
import type { UploadJobs } from './uploads.js'

export type PublishCall = AnnounceCall

/** What is left of a call's time for the node to answer in, after the reply itself. */
export const REPLY_MARGIN_MS = 5_000

export interface PublisherDeps {
  readonly node: NodeApi
  /** Words that say why the node cannot take a request now, or undefined when it can: it starts the node when nothing has. */
  readonly nodeReady: () => Promise<string | undefined>
  /** Whether `cid` is a root `call.caller` keeps in its own space. A host that cannot say rejects: that is `unavailable`, never "not kept". */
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
