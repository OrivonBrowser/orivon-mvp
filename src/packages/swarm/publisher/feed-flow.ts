// The feeds a site publishes under. The host makes a key for each (caller, label) and signs every update itself; the node is only handed the signed
// chunk. The index an update is written at is the one kept for the feed; a feed whose last update ended in doubt is marked, and the next update
// asks the network where the feed ends rather than guess. Order matters: nothing is made or signed before a batch is known to take it.

import { nextUpdateIndex, signFeedUpdate } from '../../../protocols/swarm/feed-update.js'
import { CHUNK_BYTES } from '../node-protocol/storage-plan.js'
import { listBatches, pickBatch } from './batch-pick.js'
import type { Notify } from './batch-pick.js'
import { FEED_LABEL as LABEL, FEED_REFERENCE as REFERENCE } from './feed-arguments.js'
import { MAX_FEED_WRITES_PER_DAY, MAX_FEEDS_PER_CALLER } from './feed-limits.js'
import type { Stamped } from './feed-limits.js'
import { REPLY_MARGIN_MS } from './ports.js'
import type { BatchListed, FeedMade, FeedUpdated, NodeTarget, PublishCall, PublisherDeps } from './ports.js'
import type { FeedOutcome } from './stats.js'
import { targetOf } from './target.js'
import { asOrivonError, beforeSending, bounded, COUNT_NOT_KEPT, COUNT_UNREADABLE, feedFailedWords, feedsFullWords, NO_END, NOT_KEPT, NOT_NOTED, NOT_READABLE, READ_REFUSED, refused, unavailable, writesOverWords } from './words.js'

/** What a feed's manifest and one update stamp, with room to spare. */
const FEED_STAMP_BYTES = 8 * CHUNK_BYTES

export interface FeedFlow {
  create: (call: PublishCall, label: string) => Promise<FeedMade>
  update: (call: PublishCall, label: string, reference: string) => Promise<FeedUpdated>
  batches: (call: PublishCall) => Promise<readonly BatchListed[]>
}

type Count = (outcome: FeedOutcome) => void
type Decide = (outcome: FeedOutcome) => void

/** How a post that did not end well is counted: stopped when the call itself ended, failed when the node or the network did not. */
const endOf = (call: PublishCall): FeedOutcome => call.signal.aborted ? 'stopped' : 'failed'

/** Runs a feed call and counts how it ended: the outcome a step named, else done, else what the error says. */
async function counted<T> (call: PublishCall, count: Count, run: (decide: Decide) => Promise<T>): Promise<T> {
  let decided: FeedOutcome | undefined
  try {
    const value = await run((outcome) => { decided = outcome })
    count(decided ?? 'done')
    return value
  } catch (error) {
    const ended = asOrivonError(error)
    count(decided ?? (ended.code === 'invalid' ? 'invalid' : call.signal.aborted ? 'stopped' : 'unavailable'))
    throw ended
  }
}

export function createFeedFlow (deps: PublisherDeps, notify: Notify): FeedFlow {
  /** A signal that ends with the call and a little before its time is up, so the reply can still be made. */
  const within = (call: PublishCall): AbortSignal => AbortSignal.any([call.signal, AbortSignal.timeout(Math.max(1_000, call.ms - REPLY_MARGIN_MS))])

  async function ready (target: NodeTarget): Promise<void> {
    const why = await target.ready()
    if (why !== undefined) bounded(why)
  }

  /** Counts a write against what the caller may stamp on the batch in a day, before it is made: the words it ends with when it may not. */
  async function withinBound (call: PublishCall, batchId: string, decide: Decide): Promise<void> {
    const stamped: Stamped = await deps.feeds.stamp(call.caller, batchId, deps.now())
    if (stamped === 'ok') return
    if (stamped === 'over') { decide('bounded'); return bounded(writesOverWords(MAX_FEED_WRITES_PER_DAY)) }
    if (stamped === 'unreadable') { decide('unreadable'); return bounded(COUNT_UNREADABLE) }
    if (stamped === 'refused') { decide('refused'); return bounded(READ_REFUSED) }
    decide('failed')
    return bounded(COUNT_NOT_KEPT)
  }

  async function made (call: PublishCall, label: string, decide: Decide, target: NodeTarget): Promise<FeedMade> {
    const found = await deps.feeds.find(call.caller, label)
    if (found.state === 'unreadable') { decide('unreadable'); return bounded(NOT_READABLE) }
    if (found.state === 'refused') { decide('refused'); return bounded(READ_REFUSED) }
    if (found.state === 'ok' && found.record.manifest !== undefined) {
      decide('again')
      return { owner: found.record.owner, topic: found.record.topic, manifest: found.record.manifest, sealed: found.record.sealed }
    }
    await ready(target)
    const batch = await beforeSending(async () => await pickBatch(target, notify, call, FEED_STAMP_BYTES, () => { decide('no-batch') }))
    const key = await deps.feeds.create(call.caller, label)
    if (key.state === 'unreadable') { decide('unreadable'); return bounded(NOT_READABLE) }
    if (key.state === 'refused') { decide('refused'); return bounded(READ_REFUSED) }
    if (key.state === 'failed') { decide('failed'); return bounded(NOT_KEPT) }
    if (key.state === 'full') { decide('bounded'); return bounded(feedsFullWords(MAX_FEEDS_PER_CALLER)) }
    if (key.made) deps.stats.keyStood(key.record.sealed ? 'sealed' : 'session')
    const { owner, topic } = key.record
    await withinBound(call, batch.batchId, decide)
    const posted = await target.node.feedManifest(owner, topic, batch.batchId, within(call))
    if (!posted.ok) { decide(endOf(call)); return unavailable(feedFailedWords(posted.because, target.kind)) }
    // The manifest is posted, and the key is kept either way: a refused read is told as that, not as a key that could not be kept.
    const noted = await deps.feeds.setManifest(call.caller, label, posted.reference)
    if (noted === 'refused') { decide('refused'); return unavailable(READ_REFUSED) }
    if (!noted) { decide('failed'); return unavailable(NOT_KEPT) }
    return { owner, topic, manifest: posted.reference, sealed: key.record.sealed }
  }

  async function updated (call: PublishCall, label: string, reference: string, decide: Decide, target: NodeTarget): Promise<FeedUpdated> {
    const signal = within(call)
    const found = await deps.feeds.find(call.caller, label)
    if (found.state === 'none') return refused()
    if (found.state === 'unreadable') { decide('unreadable'); return bounded(NOT_READABLE) }
    if (found.state === 'refused') { decide('refused'); return bounded(READ_REFUSED) }
    await ready(target)
    const batch = await beforeSending(async () => await pickBatch(target, notify, call, FEED_STAMP_BYTES, () => { decide('no-batch') }))
    // One update of a feed at a time: two at once would be written at one index.
    return await deps.feeds.exclusive(call.caller, label, async () => {
      const now = await deps.feeds.find(call.caller, label)
      if (now.state === 'refused') { decide('refused'); return bounded(READ_REFUSED) }
      if (now.state !== 'ok') return refused()
      const record = now.record
      let index = record.next
      if (record.pending !== undefined) {
        const hint = await target.node.feedHint(record.owner, record.topic, signal)
        try {
          index = await nextUpdateIndex(async (at) => await target.node.updateExists(record.owner, record.topic, at, signal), hint ?? record.pending)
        } catch {
          decide('unavailable')
          return bounded(NO_END)
        }
      }
      await withinBound(call, batch.batchId, decide)
      deps.stats.indexFound(record.pending === undefined ? 'kept' : 'recovered')
      const marked = await deps.feeds.markPending(call.caller, label, index)
      if (marked === 'refused') { decide('refused'); return bounded(READ_REFUSED) }
      if (!marked) { decide('failed'); return bounded(NOT_NOTED) }
      const signed = signFeedUpdate(record.key, record.topic, index, Math.floor(deps.now() / 1000), reference)
      const posted = await target.node.postUpdate(signed, batch.batchId, signal)
      // The pending mark stays: whether the update reached the network is not known, and the next call asks.
      if (!posted.ok) { decide(endOf(call)); return unavailable(feedFailedWords(posted.because, target.kind)) }
      const advanced = await deps.feeds.advance(call.caller, label, index)
      if (advanced === 'refused') { decide('refused'); return unavailable(READ_REFUSED) }
      if (!advanced) { decide('failed'); return unavailable(NOT_NOTED) }
      return { owner: record.owner, index: Number(index) }
    })
  }

  const validLabel = (label: string): string => LABEL.test(label) ? label : refused()

  return {
    create: async (call, label) => {
      const target = targetOf(deps)
      return await counted(call, (outcome) => { deps.stats.feedMade(outcome, target.kind) }, async (decide) => await made(call, validLabel(label), decide, target))
    },
    update: async (call, label, reference) => {
      const target = targetOf(deps)
      return await counted(call, (outcome) => { deps.stats.feedUpdated(outcome, target.kind) }, async (decide) => {
        if (!REFERENCE.test(reference)) return refused()
        return await updated(call, validLabel(label), reference, decide, target)
      })
    },
    batches: async (call) => {
      const target = targetOf(deps)
      await ready(target)
      return await listBatches(target, call)
    }
  }
}
