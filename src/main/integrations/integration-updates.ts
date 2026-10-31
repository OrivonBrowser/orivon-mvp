// What happens to the integrations a site offered after they were added: the site's name can move to a new version, and the name
// can change hands. A new version that asks for more (or is another type) is asked about once for the whole site, and the person's
// answer moves every integration of the site together or leaves them all as they are. A change of the name's publisher stops the
// site's integrations until the person accepts it. Both are looked at from the origins the integrations came from, never from an
// open tab, and compared with what was accepted at the add, never with the site's own pin.
import { judgePublisher, publisherWords } from '../../integrations/publisher.js'
import type { Publisher, StopReason } from '../../integrations/publisher.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { ApplyDeps } from './update-apply.js'
import { applyUpdate } from './update-apply.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallRunDeps } from './install-runner.js'
import type { ItemAnswer } from './install-prompt.js'
import type { PublisherReader } from './publisher-reader.js'
import type { PlanItem } from './install-plan.js'
import { offerRestart, resolversAddedBy } from './restart-offer.js'
import type { Turns } from './turns.js'
import type { UpdateKept } from './update-kept.js'
import { installedOf, planUpdate } from './update-plan.js'
import type { InstalledRow, UpdatePlan } from './update-plan.js'
import { describeUpdate, keptOld, promptItemsOf, readUpdateAnswer, updateFits } from './update-prompt.js'

/** What the updates need beyond what an install does. */
export interface UpdateExtras {
  readonly hosts: ApplyDeps['hosts']
  readonly relaunch: ApplyDeps['relaunch']
  readonly publisher: PublisherReader
  readonly kept: UpdateKept
  /** Whether looking at `origin` must wait: it is routed through a tunnel, or it supplies the tunnel the browser needs. */
  readonly paused: (origin: string, suppliesTunnel: boolean) => boolean
  /** The tab a question about `origin` is drawn in, when one is open. */
  readonly callerFor?: (origin: string) => DialogCaller | undefined
}

export type UpdateOutcome =
  | { readonly outcome: 'none' }
  /** Looking at the site waits: it is routed through a tunnel. Nothing was asked of the network. */
  | { readonly outcome: 'paused' }
  /** An integration of the site waits for the person to accept its publisher; nothing else was looked at. */
  | { readonly outcome: 'stopped' }
  /** `restartFor`: the namespaces the update added that open after a restart, when the person was told. */
  | { readonly outcome: 'updated', readonly ids: readonly string[], readonly bundleHash: string | undefined, readonly restartFor?: readonly string[] }
  /** 'Keep the old version': nothing changes until the name moves again. */
  | { readonly outcome: 'kept' }
  /** The question was closed with no answer. */
  | { readonly outcome: 'cancelled' }
  | { readonly outcome: 'refused', readonly words: readonly string[] }

export type ReviewOutcome =
  | { readonly outcome: 'accepted' }
  | { readonly outcome: 'unknown' }
  /** No proven read of the publisher could be taken, so it stays stopped. */
  | { readonly outcome: 'unproven', readonly reason: string }
  | { readonly outcome: 'kept-off' }
  /** The publisher read after the press is not the one the question showed. */
  | { readonly outcome: 'changed' }

export interface IntegrationUpdates {
  /** Looks at the integrations installed from `origin`: their publisher first, then the version the name leads to. */
  check: (origin: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<UpdateOutcome>
  /** The origins that have an integration installed, for the watch. */
  origins: () => readonly string[]
  /** The person's OK on a stopped integration: shows who publishes the site now and, once accepted, records that as the baseline. */
  review: (id: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<ReviewOutcome>
  /**
   * An install from a site whose integrations run another version of its files asks this update first. `updated`: the files moved.
   * The name resolvers the update gave a new namespace are pushed onto `added`, for the install to offer the restart for once its turn is released.
   */
  beforeInstall: (hintedUrl: string, caller?: DialogCaller, signal?: AbortSignal, added?: PlanItem[]) => Promise<'updated' | 'kept' | 'cancelled' | 'none'>
}

export interface IntegrationUpdatesDeps extends Omit<InstallRunDeps, 'publisher' | 'updates'>, UpdateExtras {}

const BOUND_MS = 30_000
const ROUNDS = 2

type Asked =
  | { readonly outcome: 'update', readonly answers: ReadonlyMap<string, ItemAnswer> }
  | Exclude<UpdateOutcome, { readonly outcome: 'updated' | 'none' | 'paused' | 'stopped' }>

const notice = (title: string, message: string): Parameters<InstallRunDeps['ask']>[1] => ({ kind: 'notice', title, message, buttons: ['OK'], cancelId: 0 })

/** The same version offered over the same installed integrations. */
function sameBasis (a: UpdatePlan, b: UpdatePlan): boolean {
  return a.offeredKey === b.offeredKey && a.items.length === b.items.length && a.items.every((item, index) => b.items[index]?.id === item.id && b.items[index]?.installedHash === item.installedHash)
}

export function createIntegrationUpdates (deps: IntegrationUpdatesDeps, turns: Turns): IntegrationUpdates {
  const checking = new Set<string>()
  const planDeps = { ...deps, skipRunnableGate: true }
  const heldAt = (origin: string): readonly InstalledRow[] => installedOf(deps.integrations.entries(), origin)
  const callerOf = (origin: string, given: DialogCaller | undefined): DialogCaller | undefined => given ?? deps.callerFor?.(origin)

  async function stop (grant: IntegrationGrant, reason: StopReason, seen: Publisher | undefined): Promise<void> {
    // The host goes first: a disk that refuses the record must not leave the integration running under the new publisher.
    try {
      await deps.hosts.sleep(grant.principal)
    } catch (error) {
      console.warn(`[integrations] the host of ${grant.principal} did not stop when it was stopped: ${String(error)}`)
    }
    try {
      deps.integrations.grants.put({ ...grant, stopped: { reason, at: deps.now(), ...(seen === undefined ? {} : { seen }) } })
    } catch (error) {
      console.warn(`[integrations] the stop of ${grant.principal} could not be written, so it is held in memory: ${String(error)}`)
      deps.integrations.grants.forceStopped(grant.principal)
    }
  }

  /** Reads who publishes the site once and compares it with the baseline each integration recorded. 'stopped' while any integration of the site waits. */
  async function checkPublisher (origin: string, held: readonly InstalledRow[], signal: AbortSignal | undefined): Promise<'ok' | 'stopped'> {
    const grants = held.flatMap((row) => deps.integrations.grants.get(row.principal) ?? [])
    if (grants.length === 0) return 'ok'
    const read = await deps.publisher(origin, signal)
    const isStopped = (grant: IntegrationGrant): boolean => grant.stopped !== undefined || deps.integrations.grants.stopped().has(grant.principal)
    let waiting = grants.some(isStopped)
    for (const grant of grants) {
      if (isStopped(grant)) continue
      const verdict = judgePublisher(grant.publisher, read)
      if (verdict !== 'changed' && verdict !== 'unrecorded') continue
      await stop(grant, verdict === 'changed' ? 'new-publisher' : 'not-recorded', read.ok ? read.publisher : undefined)
      waiting = true
    }
    return waiting ? 'stopped' : 'ok'
  }

  /** The question for the update, and what the person answered. */
  async function ask (update: UpdatePlan, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<Asked> {
    const items = promptItemsOf(deps.standards, update)
    if (!updateFits(items)) return { outcome: 'refused', words: ['These integrations ask for more than one question can show, so they are not updated.'] }
    const content = describeUpdate({ origin: update.origin, score: update.offered.score, items, asks: update.asks })
    const result = await deps.ask(caller, content.question, signal)
    if (keptOld(result)) {
      if (update.asks) deps.kept.keep(update.origin, update.offeredKey)
      return { outcome: 'kept' }
    }
    const answer = readUpdateAnswer(content, result)
    if (!answer.accepted || signal?.aborted === true) return { outcome: 'cancelled' }
    return { outcome: 'update', answers: new Map(answer.items.map((given) => [given.id, given])) }
  }

  async function moveTo (update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, hintedUrl: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    const applied = await applyUpdate(deps, update, answers, hintedUrl, signal)
    if (applied.ok) {
      deps.kept.forget(update.origin)
      return { outcome: 'updated', ids: update.items.map((item) => item.id), bundleHash: applied.bundleHash }
    }
    console.warn(`[integrations] ${update.origin} was not updated: ${applied.refusal.words}`)
    await deps.ask(caller, notice('Not updated', applied.refusal.words), signal).catch(() => undefined)
    return { outcome: 'refused', words: [applied.refusal.words] }
  }

  /** The move, then the offer of the restart a name resolver's new namespace needs. Asked after the write: what the answer is never undoes it. */
  async function withRestartOffer (update: UpdatePlan, done: Extract<UpdateOutcome, { outcome: 'updated' }>, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    if (deps.restartOffer === undefined) return done
    const restartFor = await offerRestart(deps.restartOffer, deps.ask, resolversAddedBy(update.items), caller, signal)
    return restartFor.length === 0 ? done : { ...done, restartFor }
  }

  async function plan (origin: string, hintedUrl: string): Promise<UpdatePlan | undefined> {
    const planned = await buildInstallPlan(planDeps, { hintedUrl, boundMs: BOUND_MS })
    return planned.ok && planned.plan.origin === origin ? planUpdate(deps, heldAt(origin), planned.plan) : undefined
  }

  async function offer (origin: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    for (let round = 0; round < ROUNDS; round += 1) {
      const update = await plan(origin, origin)
      if (update === undefined || !update.asks) return { outcome: 'none' }
      if (update.refusals.length > 0) {
        console.warn(`[integrations] ${origin} offers a version that is not offered to the person: ${update.refusals.map((refusal) => refusal.words).join(' ')}`)
        return { outcome: 'refused', words: update.refusals.map((refusal) => refusal.words) }
      }
      if (deps.kept.has(origin, update.offeredKey)) return { outcome: 'kept' }
      const asked = await ask(update, callerOf(origin, caller), signal)
      if (asked.outcome !== 'update') return asked
      // The press moves what was asked about and nothing newer: a name that moved while the question was open is asked about again.
      const done = await turns(async () => {
        if (await checkPublisher(origin, heldAt(origin), signal) === 'stopped') return { outcome: 'stopped' } as const
        const fresh = await plan(origin, origin)
        return fresh === undefined || !sameBasis(update, fresh) ? undefined : await moveTo(update, asked.answers, origin, callerOf(origin, caller), signal)
      })
      if (done !== undefined) return done.outcome === 'updated' ? await withRestartOffer(update, done, callerOf(origin, caller), signal) : done
    }
    return { outcome: 'none' }
  }

  async function check (origin: string, caller?: DialogCaller, signal?: AbortSignal): Promise<UpdateOutcome> {
    if (deps.integrations.privateSession || checking.has(origin)) return { outcome: 'none' }
    const held = heldAt(origin)
    if (held.length === 0) return { outcome: 'none' }
    if (deps.paused(origin, held.some((row) => row.declaration.type === 'tunnel'))) return { outcome: 'paused' }
    checking.add(origin)
    try {
      if (await checkPublisher(origin, held, signal) === 'stopped') return { outcome: 'stopped' }
      return await offer(origin, caller, signal)
    } finally {
      checking.delete(origin)
    }
  }

  async function review (id: string, caller?: DialogCaller, signal?: AbortSignal): Promise<ReviewOutcome> {
    const row = deps.integrations.entries().find((entry) => entry.id === id && !entry.builtIn)
    const grant = row?.principal === undefined ? undefined : deps.integrations.grants.get(row.principal)
    if (row?.origin === undefined || grant === undefined || row.principal === undefined || !deps.integrations.grants.stopped().has(row.principal)) return { outcome: 'unknown' }
    const { origin, principal } = row
    const read = await deps.publisher(origin, signal)
    if (!read.ok) {
      await deps.ask(callerOf(origin, caller), notice('Cannot tell who publishes it', `${row.name} stays off: ${read.reason}`), signal).catch(() => undefined)
      return { outcome: 'unproven', reason: read.reason }
    }
    const display = formatOriginForDisplay(origin)
    const was = grant.publisher === undefined ? 'not recorded' : publisherWords(grant.publisher)
    const result = await deps.ask(callerOf(origin, caller), {
      kind: 'consent',
      origin: display,
      title: `Accept the new publisher of ${row.name}?`,
      message: `${row.name} from ${display} stays off until you accept who publishes it now.`,
      facts: [`Was: ${was}`, `Now: ${publisherWords(read.publisher)}`],
      buttons: ['Keep it off', 'Accept'],
      cancelId: 0,
      guarded: [1],
      doublePress: [1],
      focus: 'dialog'
    }, signal)
    if (result.clicked !== true || result.response !== 1) return { outcome: 'kept-off' }
    // The record is of a read taken at this moment, and it has to be the one that was shown.
    const again = await deps.publisher(origin, signal)
    if (!again.ok) return { outcome: 'unproven', reason: again.reason }
    if (judgePublisher(read.publisher, again) !== 'same') return { outcome: 'changed' }
    // The press is settled inside the install turn, against the record as it is now: an integration removed meanwhile stays removed.
    return await turns(async () => {
      const fresh = deps.integrations.grants.get(principal)
      if (fresh === undefined || !deps.integrations.grants.stopped().has(fresh.principal) || !deps.integrations.entries().some((entry) => entry.id === id && entry.principal === fresh.principal)) return { outcome: 'unknown' } as const
      const { stopped: _stopped, ...rest } = fresh
      deps.integrations.grants.put({ ...rest, publisher: again.publisher })
      deps.relaunch().catch((error: unknown) => { console.error('[integrations] starting the background hosts again failed:', error) })
      return { outcome: 'accepted' } as const
    })
  }

  return {
    check,
    review,
    origins: () => [...new Set(deps.integrations.entries().flatMap((entry) => entry.builtIn || entry.origin === undefined ? [] : [entry.origin]))],
    beforeInstall: async (hintedUrl, caller, signal, added) => {
      const planned = await buildInstallPlan(planDeps, { hintedUrl, boundMs: BOUND_MS })
      if (!planned.ok) return 'none'
      const { origin } = planned.plan
      const held = heldAt(origin)
      if (held.length === 0 || deps.integrations.grants.list().some((grant) => grant.origin === origin && (grant.stopped !== undefined || deps.integrations.grants.stopped().has(grant.principal)))) return 'none'
      if (await checkPublisher(origin, held, signal) === 'stopped') return 'none'
      const update = planUpdate(deps, held, planned.plan)
      if (update.refusals.length > 0) return 'none'
      const asked = await ask(update, callerOf(origin, caller), signal)
      if (asked.outcome === 'kept' || asked.outcome === 'cancelled') return asked.outcome
      if (asked.outcome !== 'update') return 'none'
      // Runs in the install's own turn, which already excludes every other install and removal.
      const moved = await moveTo(update, asked.answers, hintedUrl, callerOf(origin, caller), signal)
      if (moved.outcome !== 'updated') return 'none'
      added?.push(...resolversAddedBy(update.items))
      return 'updated'
    }
  }
}
