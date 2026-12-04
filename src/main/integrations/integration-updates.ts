// What happens to the integrations a site offered after they were added: the site's name can move to a new version, and the name
// can change hands. A new version that asks for more (or is another type) is asked about once for the whole site, and the person's
// answer moves every integration of the site together or leaves them all as they are. A change of the name's publisher stops the
// site's integrations until the person accepts it. Both are looked at from the origins the integrations came from, never from an
// open tab, and compared with what was accepted at the add, never with the site's own pin.
import { judgePublisher, publisherWords } from '../../integrations/publisher.js'
import { BoundedNotes, noteProblem } from '../diagnostics/problem-hook.js'
import type { Publisher, StopReason } from '../../integrations/publisher.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import { formatOriginForDisplay } from '../consent/grant-prompt-origin.js'
import type { DialogCaller } from '../consent/request-grant.js'
import type { ApplyDeps } from './update-apply.js'
import { applyUpdate } from './update-apply.js'
import { buildInstallPlan } from './install-plan.js'
import type { InstallPlan } from './install-plan.js'
import type { InstallRunDeps } from './install-runner.js'
import type { ItemAnswer } from './install-prompt.js'
import type { PublisherReader } from './publisher-reader.js'
import type { PlanItem, Refusal } from './install-plan.js'
import { nameNotProven } from './install-refusals.js'
import { keptBundleOf } from './kept-bundle.js'
import { createKeyFiles } from './key-files.js'
import { liveOriginsOf } from './package-names.js'
import { offerReplace } from './replace-offer.js'
import { notSaved } from './run-refusals.js'
import { noteRefusedAdds } from './unread-problems.js'
import type { Turns } from './turns.js'
import type { UpdateKept } from './update-kept.js'
import { filesNeededBy, installedOf, planUpdate, protocolRowsAddedBy } from './update-plan.js'
import type { InstalledRow, UpdatePlan } from './update-plan.js'
import { describeUpdate, keptOld, promptItemsOf, readUpdateAnswer, updateFits } from './update-prompt.js'
import type { RunRefusal } from './run-refusals.js'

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
  /** Nothing to move. `words` is set when the person asked for the look (`reload`) and is told so. */
  | { readonly outcome: 'none', readonly words?: string }
  /** Looking at the site waits: it is routed through a tunnel. Nothing was asked of the network. */
  | { readonly outcome: 'paused' }
  /** An integration of the site waits for the person to accept its publisher; nothing else was looked at. */
  | { readonly outcome: 'stopped' }
  | { readonly outcome: 'updated', readonly ids: readonly string[], readonly bundleHash: string | undefined }
  /** 'Keep the old version': nothing changes until the name moves again. */
  | { readonly outcome: 'kept' }
  /** The question was closed with no answer. */
  | { readonly outcome: 'cancelled' }
  /** `refusals` holds what refused it, with the detail a report carries, when a check or the plan did. */
  | { readonly outcome: 'refused', readonly words: readonly string[], readonly refusals?: readonly (Refusal | RunRefusal)[] }

export type ReviewOutcome =
  | { readonly outcome: 'accepted' }
  | { readonly outcome: 'unknown' }
  /** No proven read of the publisher could be taken, so it stays stopped. */
  | { readonly outcome: 'unproven', readonly reason: string }
  | { readonly outcome: 'kept-off' }
  /** The publisher read after the press is not the one the question showed. */
  | { readonly outcome: 'changed' }

export interface IntegrationUpdates {
  /** Looks at the integrations installed from `origin`: their publisher first, then the version the name leads to. A publisher that cannot be proven pauses the look (`none`); a private session only stops. */
  check: (origin: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<UpdateOutcome>
  /**
   * The person's own request to move the integrations installed from `origin` to the files the deps now serve, whatever those files are: nothing is asked of the
   * network, `update-kept` is not consulted, and a version that asks for no more is applied with no question. `none` when the files are the ones pinned and every
   * integration is as accepted; the update question only when a grant widens or a type changes.
   */
  reload: (origin: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<UpdateOutcome>
  /** The origins that have an integration installed, for the watch. */
  origins: () => readonly string[]
  /** The person's OK on a stopped integration: shows who publishes the site now and, once accepted, records that as the baseline. */
  review: (id: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<ReviewOutcome>
  /**
   * An install from a site whose integrations run another version of its files asks this update first. `updated`: the files moved.
   * The protocol rows the update gave a new scheme are pushed onto `added`, for the install to offer the replace for once its turn is released.
   */
  beforeInstall: (hintedUrl: string, caller?: DialogCaller, signal?: AbortSignal, added?: PlanItem[]) => Promise<'updated' | 'kept' | 'cancelled' | 'none' | { readonly refused: Refusal | RunRefusal }>
  /** Why the newer version of `origin` is not applied, when the integrations of the site are held back by a record this version cannot read; undefined when nothing holds them back. */
  heldBack: (origin: string) => string | undefined
  /** Forgets the version of `origin` the person kept, so the same version is asked about again. */
  forgetKept: (origin: string) => void
  /** Forgets every version the person kept. */
  forgetAllKept: () => void
}

export interface IntegrationUpdatesDeps extends Omit<InstallRunDeps, 'publisher' | 'updates'>, UpdateExtras {}

const BOUND_MS = 30_000
const ROUNDS = 2

/** What the person is told when an update they pressed could not go on because the name behind the site was not proven. */
const NOT_PROVEN = 'Who publishes this site could not be proven just now, so nothing was updated. Try again when Helios, the Ethereum light client, has synced.'

/** What a reload answers when the files are the ones already running. */
const UNCHANGED = 'Nothing changed since the last load'

/** What a reload answers when the integrations of the place it was asked for are gone. */
const NOTHING_LOADED = 'Nothing is loaded from there now, so there is nothing to reload.'

/** What a reload answers when the integrations changed under it while the person was asked. */
const CHANGED_WHILE_ASKED = 'The integrations changed while you were asked, so nothing was reloaded. Try again.'

/** The words a report carries when the integrations of a site are held back: fixed, since a report names no site. */
const HELD_BACK = 'An integration this version of Orivon cannot read runs from the files of a site, so the integrations of that site are not updated.'

/** Whether a baseline is of a kind a read that was not proven could have contradicted: an account that owns a name, or the key a DNS name names. */
const comparable = (baseline: Publisher | undefined): boolean => baseline?.kind === 'owner' || baseline?.kind === 'dnslink'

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
  /** Why the newer version of a site is not applied, by site, while a record this version cannot read holds its integrations back. */
  const heldBack = new Map<string, string>()
  /** The notes made for the sites held back, so the report is told once for each version offered and not at every look. */
  const noted = new BoundedNotes()
  const planDeps = { ...deps, skipRunnableGate: true }
  const heldAt = (origin: string): readonly InstalledRow[] => installedOf(deps.integrations.entries(), origin)
  const keyFiles = createKeyFiles(deps)

  /** The update of `held` to what `offered` carries, planned with the files read for the integrations that hold keys: their code is replaced when only the files moved, and the person is asked. The refusal when those files cannot be fetched. */
  async function planWith (origin: string, held: readonly InstalledRow[], offered: InstallPlan, signal: AbortSignal | undefined): Promise<{ readonly plan: UpdatePlan } | { readonly refusal: RunRefusal }> {
    const files = await keyFiles.read(held, offered, signal)
    return files.ok ? { plan: planUpdate(deps, held, offered, await keptBundleOf(deps, origin), files.files) } : { refusal: files.refusal }
  }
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

  /**
   * Reads who publishes the site once and compares it with the baseline each integration recorded. 'stopped' while any integration of
   * the site waits; 'unproven' when the read could not be proven and a baseline needed it, which says nothing either way, so nothing
   * of the site moves until a proven read comes back.
   */
  async function checkPublisher (origin: string, held: readonly InstalledRow[], signal: AbortSignal | undefined): Promise<'ok' | 'stopped' | 'unproven'> {
    const grants = held.flatMap((row) => deps.integrations.grants.get(row.principal) ?? [])
    if (grants.length === 0) return 'ok'
    const read = await deps.publisher(origin, signal)
    const isStopped = (grant: IntegrationGrant): boolean => grant.stopped !== undefined || deps.integrations.grants.stopped().has(grant.principal)
    let waiting = grants.some(isStopped)
    let unproven = false
    for (const grant of grants) {
      if (isStopped(grant)) continue
      const verdict = judgePublisher(grant.publisher, read)
      if (verdict === 'unread') unproven ||= comparable(grant.publisher)
      if (verdict !== 'changed' && verdict !== 'unrecorded') continue
      await stop(grant, verdict === 'changed' ? 'new-publisher' : 'not-recorded', read.ok ? read.publisher : undefined)
      waiting = true
    }
    return waiting ? 'stopped' : unproven ? 'unproven' : 'ok'
  }

  /** Whether `update` is of a `.eth` name that no proving node said where it points: its files would come from an answer nobody checked. */
  function nameUnproven (update: UpdatePlan): boolean {
    return update.offered.root?.pointersVerified === false && update.items.some((item) => deps.integrations.grants.get(item.principal)?.publisher?.kind === 'owner')
  }

  /** The press found the name unproven: nothing moves, and the person is told, as they are of any update that is refused. */
  async function notProven (origin: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    console.warn(`[integrations] ${origin} was not updated: ${NOT_PROVEN}`)
    await deps.ask(caller, notice('Not updated', NOT_PROVEN), signal).catch(() => undefined)
    return { outcome: 'refused', words: [NOT_PROVEN] }
  }

  /** The question for the update, and what the person answered. `remember` is false for a reload, which never records a version as kept. */
  async function ask (update: UpdatePlan, caller: DialogCaller | undefined, signal: AbortSignal | undefined, remember = true): Promise<Asked> {
    const items = promptItemsOf(deps.standards, update)
    if (!updateFits(items)) return { outcome: 'refused', words: ['These integrations ask for more than one question can show, so they are not updated.'] }
    const content = describeUpdate({ origin: update.origin, score: update.offered.score, items, asks: update.asks, ...(deps.source === undefined ? {} : { source: deps.source }) })
    const result = await deps.ask(caller, content.question, signal)
    if (keptOld(result)) {
      if (update.asks && remember) deps.kept.keep(update.origin, update.offeredKey)
      return { outcome: 'kept' }
    }
    const answer = readUpdateAnswer(content, result)
    if (!answer.accepted || signal?.aborted === true) return { outcome: 'cancelled' }
    return { outcome: 'update', answers: new Map(answer.items.map((given) => [given.id, given])) }
  }

  /** The move. A refusal carries what refused it (with the detail a report holds) only when `detailed`, which `reload` asks for: the outcomes of a look are as they were. */
  async function moveTo (update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, hintedUrl: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined, detailed = false): Promise<UpdateOutcome> {
    // The package's record moves with its rows: the title and description the new version gives, and the name when the site changed it.
    const { package: made } = update.offered
    const restoreNames = made === undefined ? undefined : deps.packageNames.keep(made.record, liveOriginsOf(deps.integrations).has)
    const applied = restoreNames === undefined ? { ok: false, refusal: notSaved() } as const : await applyUpdate(deps, update, answers, hintedUrl, signal)
    if (applied.ok) {
      deps.kept.forget(update.origin)
      return { outcome: 'updated', ids: update.items.map((item) => item.id), bundleHash: applied.bundleHash }
    }
    restoreNames?.()
    console.warn(`[integrations] ${update.origin} was not updated: ${applied.refusal.words}`)
    await deps.ask(caller, notice('Not updated', applied.refusal.words), signal).catch(() => undefined)
    return { outcome: 'refused', words: [applied.refusal.words], ...(detailed ? { refusals: [applied.refusal] } : {}) }
  }

  /** The move, then the question about each scheme a protocol now serves. Asked after the write: what the answer is never undoes it. */
  async function withReplaceOffer (update: UpdatePlan, done: Extract<UpdateOutcome, { outcome: 'updated' }>, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    await offerReplace(deps.replaceOffer, caller, signal, protocolRowsAddedBy(update.items))
    return done
  }

  async function plan (origin: string, hintedUrl: string, signal: AbortSignal | undefined): Promise<UpdatePlan | undefined> {
    const planned = await buildInstallPlan(planDeps, { hintedUrl, boundMs: BOUND_MS })
    if (!planned.ok || planned.plan.origin !== origin) return undefined
    const made = await planWith(origin, heldAt(origin), planned.plan, signal)
    if ('refusal' in made) console.warn(`[integrations] ${origin} was not looked at: ${made.refusal.words}`)
    return 'plan' in made ? made.plan : undefined
  }

  /** Records that a record this version cannot read holds the site's integrations back, and notes it once for the version offered, where the person and a report can read it. */
  function holdBack (update: UpdatePlan, words: string): void {
    heldBack.set(update.origin, words)
    noted.once(`${update.origin}\n${update.offeredKey}`, () => noteProblem({ area: 'integration', summary: HELD_BACK, code: 'update-held-back', detail: `${update.origin} ${words}` }))
  }

  async function offer (origin: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    for (let round = 0; round < ROUNDS; round += 1) {
      const update = await plan(origin, origin, signal)
      // A site that cannot be read now says nothing about a hold a record keeps: the line stays until a plan that was made says otherwise.
      if (update === undefined) return { outcome: 'none' }
      if (!update.asks) {
        heldBack.delete(origin)
        return { outcome: 'none' }
      }
      const kept = update.refusals.find((refusal) => refusal.code === 'kept-bundle')
      if (kept === undefined) heldBack.delete(origin)
      else holdBack(update, kept.words)
      if (update.refusals.length > 0) {
        console.warn(`[integrations] ${origin} offers a version that is not offered to the person: ${update.refusals.map((refusal) => refusal.words).join(' ')}`)
        noteRefusedAdds(update.refusals.map((refusal) => refusal.code))
        return { outcome: 'refused', words: update.refusals.map((refusal) => refusal.words) }
      }
      if (deps.kept.has(origin, update.offeredKey)) return { outcome: 'kept' }
      if (nameUnproven(update)) {
        console.warn(`[integrations] ${origin} offers a version that is not offered to the person: ${NOT_PROVEN}`)
        return { outcome: 'refused', words: [NOT_PROVEN] }
      }
      const asked = await ask(update, callerOf(origin, caller), signal)
      if (asked.outcome !== 'update') return asked
      // The press moves what was asked about and nothing newer: a name that moved while the question was open is asked about again.
      const done = await turns(async () => {
        const looked = await checkPublisher(origin, heldAt(origin), signal)
        if (looked === 'stopped') return { outcome: 'stopped' } as const
        const fresh = await plan(origin, origin, signal)
        if (looked === 'unproven' || (fresh !== undefined && nameUnproven(fresh))) return await notProven(origin, callerOf(origin, caller), signal)
        return fresh === undefined || !sameBasis(update, fresh) ? undefined : await moveTo(update, asked.answers, origin, callerOf(origin, caller), signal)
      })
      if (done !== undefined) return done.outcome === 'updated' ? await withReplaceOffer(update, done, callerOf(origin, caller), signal) : done
    }
    return { outcome: 'none' }
  }

  /** Whether the files on offer are the ones pinned and every integration is as accepted, so a reload has nothing to move. The bundle is staged only to read the hash the loader gives it, then thrown away. */
  async function unchanged (update: UpdatePlan, signal: AbortSignal | undefined): Promise<boolean> {
    if (update.items.some((item) => item.kind !== 'same')) return false
    if (filesNeededBy(update.items).length === 0) return true
    const staged = await deps.bundles.stage(update.offered.read, update.origin, signal)
    if (!staged.ok) return false
    const offered = staged.tree.root
    await staged.discard()
    return offered === await deps.bundles.pinnedHash(update.origin)
  }

  async function reload (origin: string, caller?: DialogCaller, signal?: AbortSignal): Promise<UpdateOutcome> {
    const refused = (refusal: Refusal | RunRefusal): UpdateOutcome => ({ outcome: 'refused', words: [refusal.words], refusals: [refusal] })
    const held = heldAt(origin)
    if (held.length === 0) return { outcome: 'refused', words: [NOTHING_LOADED] }
    const planned = await buildInstallPlan(planDeps, { hintedUrl: origin, boundMs: BOUND_MS })
    if (!planned.ok) return refused(planned.refusal)
    const made = await planWith(origin, held, planned.plan, signal)
    if ('refusal' in made) return refused(made.refusal)
    const { plan: update } = made
    if (update.refusals.length > 0) {
      console.warn(`[integrations] ${origin} was not reloaded: ${update.refusals.map((refusal) => refusal.words).join(' ')}`)
      return { outcome: 'refused', words: update.refusals.map((refusal) => refusal.words), refusals: update.refusals }
    }
    if (await unchanged(update, signal)) return { outcome: 'none', words: UNCHANGED }
    const asked = update.asks ? await ask(update, callerOf(origin, caller), signal, false) : undefined
    if (asked !== undefined && asked.outcome !== 'update') return asked
    const done = await turns(async () => {
      const looked = await checkPublisher(origin, heldAt(origin), signal)
      if (looked === 'stopped') return { outcome: 'stopped' } as const
      const fresh = await plan(origin, origin, signal)
      if (looked === 'unproven' || fresh === undefined || !sameBasis(update, fresh)) return { outcome: 'refused', words: [CHANGED_WHILE_ASKED] } as const
      return await moveTo(update, asked?.answers ?? new Map(), origin, callerOf(origin, caller), signal, true)
    })
    return done.outcome === 'updated' ? await withReplaceOffer(update, done, callerOf(origin, caller), signal) : done
  }

  async function check (origin: string, caller?: DialogCaller, signal?: AbortSignal): Promise<UpdateOutcome> {
    if (checking.has(origin)) return { outcome: 'none' }
    const held = heldAt(origin)
    if (held.length === 0) return { outcome: 'none' }
    if (deps.paused(origin, held.some((row) => row.declaration.type === 'tunnel'))) return { outcome: 'paused' }
    checking.add(origin)
    try {
      const looked = await checkPublisher(origin, held, signal)
      if (looked === 'stopped') return { outcome: 'stopped' }
      // A private session stops an integration whose publisher changed after it opened, and offers nothing: what it runs is what it started with.
      return looked === 'unproven' || deps.integrations.privateSession ? { outcome: 'none' } : await offer(origin, caller, signal)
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
    reload,
    review,
    heldBack: (origin) => deps.integrations.grants.keepsBundleOf(origin) ? heldBack.get(origin) : undefined,
    forgetKept: (origin) => { deps.kept.forget(origin) },
    forgetAllKept: () => { deps.kept.forgetAll() },
    origins: () => [...new Set(deps.integrations.entries().flatMap((entry) => entry.builtIn || entry.origin === undefined ? [] : [entry.origin]))],
    beforeInstall: async (hintedUrl, caller, signal, added) => {
      const planned = await buildInstallPlan(planDeps, { hintedUrl, boundMs: BOUND_MS })
      if (!planned.ok) return 'none'
      const { origin } = planned.plan
      const held = heldAt(origin)
      if (held.length === 0 || deps.integrations.grants.list().some((grant) => grant.origin === origin && (grant.stopped !== undefined || deps.integrations.grants.stopped().has(grant.principal)))) return 'none'
      const looked = await checkPublisher(origin, held, signal)
      if (looked === 'unproven') return { refused: nameNotProven(NOT_PROVEN) }
      if (looked !== 'ok') return 'none'
      const made = await planWith(origin, held, planned.plan, signal)
      if ('refusal' in made) return { refused: made.refusal }
      const { plan: update } = made
      if (update.refusals[0] !== undefined) {
        noteRefusedAdds(update.refusals.map((refusal) => refusal.code))
        return { refused: update.refusals[0] }
      }
      if (nameUnproven(update)) {
        console.warn(`[integrations] ${origin} was not updated before the add: ${NOT_PROVEN}`)
        return { refused: nameNotProven(NOT_PROVEN) }
      }
      const asked = await ask(update, callerOf(origin, caller), signal)
      if (asked.outcome === 'kept' || asked.outcome === 'cancelled') return asked.outcome
      if (asked.outcome !== 'update') return 'none'
      // Runs in the install's own turn, which already excludes every other install and removal.
      const moved = await moveTo(update, asked.answers, hintedUrl, callerOf(origin, caller), signal)
      if (moved.outcome !== 'updated') return 'none'
      added?.push(...protocolRowsAddedBy(update.items))
      return 'updated'
    }
  }
}
