// What the publisher needs from what runs it, as plain functions, so it is unit tested with no window, no node and no host: the folder a caller keeps, the
// node, and what is said to the person before something is sent. Plain TypeScript for a Chromium page: the process's own installation builds these from the real ones.

import type { FeedKeys } from './feed-keys.js'
import type { KeptSource } from './kept-folder.js'
import type { Notify } from './batch-pick.js'
import type { NodeApi } from './node-api.js'
import type { SwarmPublishStats } from './stats.js'
import type { UploadJobs } from './uploads.js'

/** One call of the publish group: whose it is, where it came from, how long it has, and when it ends. */
export interface PublishCall {
  readonly caller: string
  readonly origin: string | undefined
  readonly sender: number | undefined
  readonly ms: number
  readonly signal: AbortSignal
}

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

/** The book a yes to uploading is kept in: one for the browser's own node and one for the person's, so a yes to one is not a yes to the other. */
export type NodeNetwork = 'swarm' | 'swarm-own'

/** The node one call goes to, fixed when the call begins: a change of the person's choice meanwhile moves the next call and not this one. */
export interface NodeTarget {
  readonly kind: NodeKind
  readonly node: NodeApi
  readonly ready: () => Promise<string | undefined>
  readonly network: NodeNetwork
  /** The node's address as it may be shown, for a node the person named. */
  readonly shown: string | undefined
}

/** What an upload is, once the folder is listed and a batch is picked: all a sheet or a check before sending needs to say. */
export interface UploadPlan {
  readonly cid: string
  readonly origin: string | undefined
  readonly files: number
  readonly batchId: string
  readonly bytes: number
  readonly roomBytes: number
  readonly secondsLeft: number
  /** The node the person named, as it may be shown; absent for the browser's own. */
  readonly ownNode?: string
}

/**
 * What stands between the plan and the sending: whatever must say yes before storage is spent. It is the browser's own gate that checks the folder and asks the person
 * (`confirmEachCall`), and what builds the publisher says so by handing in a function that never holds anything back, or one that asks as it always did. Resolves to
 * what the caller is told when the upload must not go on, and to undefined when it may.
 */
export type ConfirmUpload = (call: PublishCall, plan: UploadPlan, target: NodeTarget) => Promise<NotUploaded | undefined>

/** Whether the feed of `owner` may be pointed at `reference`, which the caller did not upload here. */
export type ConfirmTarget = (call: PublishCall, owner: string, reference: string, target: NodeTarget) => Promise<boolean>

export interface PublisherDeps {
  /** The browser's own node. */
  readonly node: NodeApi
  /** Words that say why the browser's own node cannot take a request now, or undefined when it can: it starts the node when nothing has. */
  readonly nodeReady: () => Promise<string | undefined>
  /** Which node publishes; the browser's own unless the person chose theirs. */
  readonly chosen?: () => NodeKind
  /** The node the person named, once they have; none until then. */
  readonly own?: () => OwnNodeHandle | undefined
  /** Whether `cid` is a root `call.caller` keeps in its own space. A store that cannot say rejects: that is `unavailable`, never "not kept". */
  readonly keeps: (call: PublishCall, cid: string) => Promise<boolean>
  /** How the folder `cid` that `call.caller` keeps is listed and read. */
  readonly sourceOf: (call: PublishCall, cid: string) => KeptSource
  /** What must say yes before an upload is sent. */
  readonly confirmUpload: ConfirmUpload
  /** What decides whether a feed may be pointed at a reference its caller did not upload here. */
  readonly confirmTarget: ConfirmTarget
  /** Shows the person why nothing was sent, where something can; the words go back to the caller either way. */
  readonly notify?: Notify
  readonly feeds: FeedKeys
  readonly jobs: UploadJobs
  readonly stats: SwarmPublishStats
  readonly now: () => number
}

/** Why a folder was not uploaded, as the caller is told: the check's verdict, or the person's answer to the sheet. */
export type NotUploaded =
  | { readonly verdict: 'exclude', readonly paths: readonly string[] }
  | { readonly verdict: 'ask-agent', readonly kinds: readonly string[] }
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
