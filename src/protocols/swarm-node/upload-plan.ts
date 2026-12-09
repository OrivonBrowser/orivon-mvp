// What an upload to Swarm needs and which batch pays for it, as plain values and words: the chunks a folder will stamp, the room a batch has left
// and the batch an upload is stamped with. Pure: the node's list of batches in, a choice or the words that send the person to the Swarm package out.
import { batchStateOf, CHUNK_BYTES, effectiveBytes, fillOf, sizeWords } from './storage-plan.js'
import type { BatchState, Stamp } from './storage-plan.js'

const BRANCHES = 128
/** The most the node takes in one upload: 64 MiB of archive. */
export const NODE_UPLOAD_CAP_BYTES = 64 * 1024 * 1024
/** What a manifest entry takes in a node, rounded up: its fork, the file's name and type, and a share of the padding. */
const MANIFEST_ENTRY_BYTES = 200

export interface UploadFile { readonly path: string, readonly size: number }

/** The chunks of one file's tree: its leaves, and each level of 128 above them up to the root. An empty file is one chunk. */
function treeChunks (size: number): number {
  let level = Math.max(1, Math.ceil(size / CHUNK_BYTES))
  let total = level
  while (level > 1) {
    level = Math.ceil(level / BRANCHES)
    total += level
  }
  return total
}

/** How many distinct folders the paths sit in, at any depth. */
export function directoriesOf (paths: readonly string[]): number {
  const folders = new Set<string>()
  for (const path of paths) {
    const parts = path.split('/')
    for (let end = 1; end < parts.length; end += 1) folders.add(parts.slice(0, end).join('/'))
  }
  return folders.size
}

/**
 * The chunks an upload of `files` stamps, counted so as never to fall short: every file's tree, and a manifest with a node for each file, each
 * folder and the root, at a generous size for each. The batch's own count is the node's; this is what the person is told before anything is sent.
 */
export function uploadChunks (files: readonly UploadFile[]): number {
  const data = files.reduce((sum, file) => sum + treeChunks(file.size), 0)
  const nodes = files.length + directoriesOf(files.map((file) => file.path)) + 1
  return data + nodes + Math.ceil(nodes * MANIFEST_ENTRY_BYTES / CHUNK_BYTES)
}

export const uploadBytes = (files: readonly UploadFile[]): number => uploadChunks(files) * CHUNK_BYTES

export interface BatchView {
  readonly batchId: string
  readonly depth: number
  readonly capacityBytes: number
  readonly usedBytes: number
  readonly roomBytes: number
  /** Seconds the batch lasts at today's price, -1 for a price of nothing. */
  readonly secondsLeft: number
  readonly state: BatchState
}

/** A batch as an upload sees it: how much it holds, how much of that is spent, and how long it lasts. */
export function batchView (stamp: Stamp): BatchView {
  const capacityBytes = effectiveBytes(stamp.depth)
  const usedBytes = Math.round(capacityBytes * fillOf(stamp))
  return { batchId: stamp.batchId, depth: stamp.depth, capacityBytes, usedBytes, roomBytes: Math.max(0, capacityBytes - usedBytes), secondsLeft: stamp.ttlSeconds, state: batchStateOf(stamp) }
}

const SPENDABLE: readonly BatchState[] = ['usable', 'nearly-full', 'nearly-expired']

export type WhyNot = 'no-batch' | 'waiting' | 'full' | 'expired' | 'rejected' | 'too-big'
export type BatchChoice = { readonly ok: true, readonly batch: BatchView } | { readonly ok: false, readonly why: WhyNot, readonly words: string }

/** Whose node holds the storage a batch is on: the browser's own, which buys none, or the one the person named (who buys its storage themselves). */
export type StorageOwner = 'builtin' | 'own'

const TO_PACKAGE = 'Open the Swarm package in Integrations'
const PRECEDENCE: readonly BatchState[] = ['waiting', 'full', 'expired', 'rejected']

const NOT_SPENDABLE_WORDS: Readonly<Record<StorageOwner, Readonly<Record<'waiting' | 'full' | 'expired' | 'rejected', string>>>> = {
  builtin: {
    waiting: `The storage on this browser's Swarm node is still being learned of by the network, which takes about a minute. Try again soon: ${TO_PACKAGE} shows when it is ready.`,
    full: `The storage on this browser's Swarm node is full. ${TO_PACKAGE} to publish through a Swarm node of your own instead.`,
    expired: `The storage on this browser's Swarm node has expired, so nothing more can be sent with it. ${TO_PACKAGE} to publish through a Swarm node of your own instead.`,
    rejected: `The network does not accept the storage on this browser's Swarm node. ${TO_PACKAGE} to see its state, or to publish through a Swarm node of your own.`
  },
  own: {
    waiting: 'The newest batch of your Swarm node is not usable yet: the network takes a few minutes to know a new one. Try again soon.',
    full: 'The batches of your Swarm node are full. Buy a larger one on your node, then publish again.',
    expired: 'The batches of your Swarm node have expired, so nothing more can be sent with them. Buy a new one on your node, then publish again.',
    rejected: 'The network does not accept the batch of your Swarm node. Check its state on your node, and buy a new one if need be.'
  }
}

const NO_BATCH_WORDS: Readonly<Record<StorageOwner, string>> = {
  builtin: `This browser's Swarm node holds no storage to publish onto. ${TO_PACKAGE} to choose a Swarm node of your own, then publish again.`,
  own: 'Your Swarm node lists no postage batch. Buy one on your node (for example with swarm-cli), wait until it is usable, then publish again. Orivon does not pay for your node\'s storage.'
}

const TOO_BIG_REMEDY: Readonly<Record<StorageOwner, string>> = {
  builtin: `${TO_PACKAGE} to publish through a Swarm node of your own instead.`,
  own: 'Buy a larger batch on your node, then publish again.'
}

/**
 * Which of the person's batches an upload of `neededBytes` is stamped with, or why none can be and the words to show. The longest-lasting batch with
 * room wins. `owner` says whose node the batches are on, because what the person can do about it differs.
 */
export function chooseBatch (stamps: readonly Stamp[], neededBytes: number, owner: StorageOwner = 'builtin'): BatchChoice {
  const views = stamps.map(batchView)
  if (views.length === 0) return { ok: false, why: 'no-batch', words: NO_BATCH_WORDS[owner] }
  const spendable = views.filter((view) => SPENDABLE.includes(view.state))
  const fits = spendable.filter((view) => view.roomBytes >= neededBytes)
  const best = [...fits].sort((a, b) => longer(b.secondsLeft, a.secondsLeft) || b.roomBytes - a.roomBytes)[0]
  if (best !== undefined) return { ok: true, batch: best }
  if (spendable.length > 0) {
    const roomiest = Math.max(...spendable.map((view) => view.roomBytes))
    return { ok: false, why: 'too-big', words: `This folder needs about ${sizeWords(neededBytes)} of storage and the batch with the most room has ${sizeWords(roomiest)} left. ${TOO_BIG_REMEDY[owner]}` }
  }
  const state = PRECEDENCE.find((each) => views.some((view) => view.state === each)) ?? 'rejected'
  const why = state as 'waiting' | 'full' | 'expired' | 'rejected'
  return { ok: false, why, words: NOT_SPENDABLE_WORDS[owner][why] }
}

/** Compares two lasting times where -1 is without end: positive when `a` outlasts `b`. */
function longer (a: number, b: number): number {
  const [x, y] = [a < 0 ? Number.POSITIVE_INFINITY : a, b < 0 ? Number.POSITIVE_INFINITY : b]
  return x === y ? 0 : x > y ? 1 : -1
}
