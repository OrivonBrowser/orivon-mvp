// What happens to the integrations a site offered after they were added: the site's name can move to a new version, and the name
// can change hands. A new version that asks for more (or is another type) is asked about once for the whole site, and the person's
// answer moves every integration of the site together or leaves them all as they are. A version whose declarations are the ones accepted
// and whose files are others moves at the look as it does at a reload, with no question. A change of the name's publisher stops the
// site's integrations until the person accepts it. Both are looked at from the origins the integrations came from, never from an open
// tab, and compared with what was accepted at the add, never with the site's own pin.
import { judgePublisher, publisherWords } from '../../integrations/publisher.js'
import { BoundedNotes, noteProblem } from '../diagnostics/problem-hook.js'
import type { Publisher, StopReason } from '../../integrations/publisher.js'
import type { IntegrationGrant } from '../../integrations/grant-record.js'
import type { Principal } from '../../broker/policy/principal.js'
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
import { hiddenIn } from './on-the-fly-sinks.js'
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
  readonly addressesHeld?: ApplyDeps['addressesHeld']
  readonly publisher: PublisherReader
  readonly kept: UpdateKept
  /** Whether `origin` is never looked at: a folder loaded as an integration, which no site publishes. */
  readonly paused: (origin: string) => boolean
  /** The tab a question about `origin` is drawn in, when one is open. */
  readonly callerFor?: (origin: string) => DialogCaller | undefined
  /** What the update takes as agreed to, given what its question answered: for a caller that answers with nobody there. Absent, the answer as it is. */
  readonly answered?: (update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>) => ReadonlyMap<string, ItemAnswer>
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
const NOT_PROVEN = 'Who publishes this site could not be proven just now, so nothing was updated. Try again when the Ethereum node has synced.'

/** What the person is told when they review an integration whose list and record disagree because an update could not be taken back completely: nothing says which files its declaration belongs to. */
const UPDATE_UNDONE = 'An update of this integration could not be taken back completely, so what is listed no longer matches what you accepted for it. It stays off. Remove it and add it again.'

/** What a reload answers when the files are the ones already running. */
const UNCHANGED = 'Nothing changed since the last load'

/** What a reload answers when the integrations of the place it was asked for are gone. */
const NOTHING_LOADED = 'Nothing is loaded from there now, so there is nothing to reload.'

/** What a reload answers when the integrations changed under it while the person was asked. */
const CHANGED_WHILE_ASKED = 'The integrations changed while you were asked, so nothing was reloaded. Try again.'

/** The words a report carries when the integrations of a site are held back: fixed, since a report names no site. */
const HELD_BACK = 'An integration this version of Orivon cannot read runs from the files of a site, so the integrations of that site are not updated.'

/** What a report says of a version whose files did not pass their checks at a look, so the earlier files keep running: fixed, since a report names no site. */
const NOT_APPLIED = 'An update of an integration was not applied because its new files did not pass their checks, so the earlier files keep running.'

/** The refusals that say nothing of the files: the site did not answer, or the write failed. The next look tries the same files again. */
const TRANSIENT: ReadonlySet<string> = new Set(['bundle-unavailable', 'not-saved', 'files-changed'])

/** Whether a baseline is of a kind a read that was not proven could have contradicted: an account that owns a name, or the key a DNS name names. */
const comparable = (baseline: Publisher | undefined): boolean => baseline?.kind === 'owner' || baseline?.kind === 'dnslink'

type Asked =
  | { readonly outcome: 'update', readonly answers: ReadonlyMap<string, ItemAnswer> }
  | Exclude<UpdateOutcome, { readonly outcome: 'updated' | 'none' | 'paused' | 'stopped' }>

/**
 * What a look at the version on offer found when it asks for nothing more: `same` when the files are the ones pinned and every integration is as accepted; `files` (with their
 * tree root) when every declaration is as accepted and the files are others; `declared` when a declaration differs, which a reload moves and a look leaves; `unread` when the files could not be fetched.
 */
type Seen =
  | { readonly seen: 'same' }
  | { readonly seen: 'files', readonly root: string }
  | { readonly seen: 'declared' }
  | { readonly seen: 'unread' }

/** How a move is told: `asked` after the person's answer, `reload` at the person's press (the refusal's detail comes back), `quiet` at a look that asked nothing, which tells only the report. */
type Told = 'asked' | 'reload' | 'quiet'

const notice = (title: string, message: string): Parameters<InstallRunDeps['ask']>[1] => ({ kind: 'notice', title, message, buttons: ['OK'], cancelId: 0 })

/** The same version offered over the same installed integrations. */
function sameBasis (a: UpdatePlan, b: UpdatePlan): boolean {
  return a.offeredKey === b.offeredKey && a.items.length === b.items.length && a.items.every((item, index) => b.items[index]?.id === item.id && b.items[index]?.installedHash === item.installedHash)
}

export function createIntegrationUpdates (deps: IntegrationUpdatesDeps, turns: Turns): IntegrationUpdates {
  /** A line of this part: in a private session its principals are labelled and its addresses cut, as a site's own integrations' lines are; any other session's goes out as written. */
  const say = (message: string): void => { console.warn(deps.integrations.privateSession ? hiddenIn(message) : message) }
  const checking = new Set<string>()
  /** Why the newer version of a site is not applied, by site, while a record this version cannot read holds its integrations back. */
  const heldBack = new Map<string, string>()
  /** The notes made for the sites held back, so the report is told once for each version offered and not at every look. */
  const noted = new BoundedNotes()
  const planDeps = { ...deps, skipRunnableGate: true }
  const heldAt = (origin: string): readonly InstalledRow[] => installedOf(deps.integrations.entries(), origin)
  const keyFiles = createKeyFiles(deps)
  /** The version of each site a look moved and its checks refused, by what it carried (the root of its files, then its offered key): the look after it finds the same files and leaves them alone until others are offered. Kept in memory, so a restart looks again. */
  const refusedAt = new Map<string, { readonly version: string, readonly words: string }>()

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
      say(`[integrations] the host of ${grant.principal} did not stop when it was stopped: ${String(error)}`)
    }
    try {
      deps.integrations.grants.put({ ...grant, stopped: { reason, at: deps.now(), ...(seen === undefined ? {} : { seen }) } })
    } catch (error) {
      say(`[integrations] the stop of ${grant.principal} could not be written, so it is held in memory: ${String(error)}`)
      deps.integrations.grants.forceStopped(grant.principal, reason)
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

  /**
   * Whether `update` brings files that a pointer nobody proved (a DNS answer, a reader's word) named, to an integration whose site is not its own content. A move nobody is
   * asked about never takes them: `judgePublisher` cannot tell who answered.
   */
  function unprovenFiles (update: UpdatePlan): boolean {
    return update.offered.root?.pointersVerified === false && update.items.some((item) => deps.integrations.grants.get(item.principal)?.publisher?.kind !== 'fixed')
  }

  /** The press found the name unproven: nothing moves, and the person is told, as they are of any update that is refused. */
  async function notProven (origin: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    say(`[integrations] ${origin} was not updated: ${NOT_PROVEN}`)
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
    const answers = new Map(answer.items.map((given) => [given.id, given]))
    return { outcome: 'update', answers: deps.answered?.(update, answers) ?? answers }
  }

  /** The move. A refusal carries what refused it (with the detail a report holds) unless `told` is `asked`: what the person's answer led to is told as it was. A `quiet` move shows no sheet. */
  async function moveTo (update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, hintedUrl: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined, told: Told = 'asked'): Promise<UpdateOutcome> {
    // The package's record moves with its rows: the title and description the new version gives, and the name when the site changed it.
    const { package: made } = update.offered
    const restoreNames = made === undefined ? undefined : deps.packageNames.keep(made.record, liveOriginsOf(deps.integrations).has)
    const applied = restoreNames === undefined ? { ok: false, refusal: notSaved() } as const : await applyUpdate(deps, update, answers, hintedUrl, signal)
    if (applied.ok) {
      deps.kept.forget(update.origin)
      return { outcome: 'updated', ids: update.items.map((item) => item.id), bundleHash: applied.bundleHash }
    }
    restoreNames?.()
    say(`[integrations] ${update.origin} was not updated: ${applied.refusal.words}`)
    if (told !== 'quiet') await deps.ask(caller, notice('Not updated', applied.refusal.words), signal).catch(() => undefined)
    return { outcome: 'refused', words: [applied.refusal.words], ...(told === 'asked' ? {} : { refusals: [applied.refusal] }) }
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
    if ('refusal' in made) say(`[integrations] ${origin} was not looked at: ${made.refusal.words}`)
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
      // Declarations as accepted over other files are moved as a reload moves them, with no question. One that differs and asks for nothing more is left to a reload, and files that cannot be fetched now say nothing either way.
      const seen = update.asks ? undefined : await look(update, signal)
      if (seen !== undefined && seen.seen !== 'files') {
        if (seen.seen !== 'unread') heldBack.delete(origin)
        return { outcome: 'none' }
      }
      const version = seen === undefined ? undefined : `${seen.root}\n${update.offeredKey}`
      const refusedBefore = refusedAt.get(origin)
      if (version !== undefined && refusedBefore?.version === version) return { outcome: 'refused', words: [refusedBefore.words] }
      const kept = update.refusals.find((refusal) => refusal.code === 'kept-bundle')
      if (kept === undefined) heldBack.delete(origin)
      else holdBack(update, kept.words)
      if (update.refusals.length > 0) {
        say(`[integrations] ${origin} offers a version that is not offered to the person: ${update.refusals.map((refusal) => refusal.words).join(' ')}`)
        noteRefusedAdds(update.refusals.map((refusal) => refusal.code))
        return { outcome: 'refused', words: update.refusals.map((refusal) => refusal.words) }
      }
      if (deps.kept.has(origin, update.offeredKey)) return { outcome: 'kept' }
      if (nameUnproven(update)) {
        say(`[integrations] ${origin} offers a version that is not offered to the person: ${NOT_PROVEN}`)
        return { outcome: 'refused', words: [NOT_PROVEN] }
      }
      if (version !== undefined && unprovenFiles(update)) {
        say(`[integrations] ${origin} has other files, which a pointer nobody proved names, so they wait for a version that asks`)
        return { outcome: 'none' }
      }
      if (version !== undefined) return await moveQuietly(update, version, caller, signal)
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

  /** Whether the files on offer are the ones pinned and every integration is as accepted, so there is nothing to move. The bundle is staged only to read the root the loader gives it (once for a content address), then thrown away. */
  async function look (update: UpdatePlan, signal: AbortSignal | undefined): Promise<Seen> {
    if (update.items.some((item) => item.kind !== 'same')) return { seen: 'declared' }
    if (filesNeededBy(update.items).length === 0) return { seen: 'same' }
    const read = update.files === undefined ? await keyFiles.root(update.offered, signal) : { root: update.files.root }
    if ('refusal' in read) return { seen: 'unread' }
    return read.root === await deps.bundles.pinnedHash(update.origin) ? { seen: 'same' } : { seen: 'files', root: read.root }
  }

  /**
   * The move a reload makes, and a look makes of a version whose declarations are as accepted, so the two are one path: inside the install's turn the publisher is read again, the plan is made again and
   * found to be the version looked at, and then the files are checked (a page integration in a host, over the new files), pinned and moved. `quiet`: no one pressed anything, so a name that moved
   * meanwhile is left to the next look, a `.eth` name no proving node checked is refused, and a refusal tells only the report.
   */
  async function moveChecked (update: UpdatePlan, answers: ReadonlyMap<string, ItemAnswer>, caller: DialogCaller | undefined, signal: AbortSignal | undefined, quiet: boolean): Promise<UpdateOutcome> {
    const { origin } = update
    const done = await turns(async () => {
      const looked = await checkPublisher(origin, heldAt(origin), signal)
      if (looked === 'stopped') return { outcome: 'stopped' } as const
      const fresh = await plan(origin, origin, signal)
      if (looked === 'unproven' || fresh === undefined || !sameBasis(update, fresh)) return quiet ? { outcome: 'none' } as const : { outcome: 'refused', words: [CHANGED_WHILE_ASKED] } as const
      if (quiet && unprovenFiles(fresh)) {
        say(`[integrations] ${origin} was not updated: ${NOT_PROVEN}`)
        return { outcome: 'refused', words: [NOT_PROVEN] } as const
      }
      return await moveTo(update, answers, origin, callerOf(origin, caller), signal, quiet ? 'quiet' : 'reload')
    })
    if (done.outcome !== 'updated') return done
    refusedAt.delete(origin)
    return await withReplaceOffer(update, done, callerOf(origin, caller), signal)
  }

  /** A look's move of declarations as accepted over other files. A version refused at its checks is remembered, so the look after it does not fetch and test the same files again, and the report says it was refused. */
  async function moveQuietly (update: UpdatePlan, version: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<UpdateOutcome> {
    const moved = await moveChecked(update, new Map(), caller, signal, true)
    if (moved.outcome === 'refused' && moved.refusals?.some((refusal) => !TRANSIENT.has(refusal.code)) === true) {
      refusedAt.set(update.origin, { version, words: moved.words.join(' ') })
      noteProblem({ area: 'integration', summary: NOT_APPLIED, code: 'update-not-applied', detail: `${update.origin} ${moved.words.join(' ')}` })
    }
    return moved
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
      say(`[integrations] ${origin} was not reloaded: ${update.refusals.map((refusal) => refusal.words).join(' ')}`)
      return { outcome: 'refused', words: update.refusals.map((refusal) => refusal.words), refusals: update.refusals }
    }
    if ((await look(update, signal)).seen === 'same') return { outcome: 'none', words: UNCHANGED }
    const asked = update.asks ? await ask(update, callerOf(origin, caller), signal, false) : undefined
    if (asked !== undefined && asked.outcome !== 'update') return asked
    return await moveChecked(update, asked?.answers ?? new Map(), caller, signal, false)
  }

  async function check (origin: string, caller?: DialogCaller, signal?: AbortSignal): Promise<UpdateOutcome> {
    if (checking.has(origin)) return { outcome: 'none' }
    const held = heldAt(origin)
    if (held.length === 0) return { outcome: 'none' }
    if (deps.paused(origin)) return { outcome: 'paused' }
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

  /** Whether a row of the record's principal holds another declaration than the record: an update that was undone left the rows, or the records, as it wrote them, so the files the record names are not the ones the row's declaration was made for. */
  const rowsMixed = (grant: IntegrationGrant): boolean => deps.integrations.entries().some((entry) => !entry.builtIn && entry.principal === grant.principal && entry.declarationHash !== grant.declarationHash)

  /**
   * Lifts the stop of `principal` inside the install turn, against the record as it is now: an integration removed meanwhile stays removed, and no stop is lifted while the rows and the record say different things.
   * `publisher` is recorded when the stop was a publisher's, and left out for an undone update's, which has nothing to say of who publishes.
   */
  async function lift (id: string, principal: Principal, publisher: Publisher | undefined): Promise<ReviewOutcome> {
    return await turns(async () => {
      const fresh = deps.integrations.grants.get(principal)
      if (fresh === undefined || !deps.integrations.grants.stopped().has(fresh.principal) || !deps.integrations.entries().some((entry) => entry.id === id && entry.principal === fresh.principal)) return { outcome: 'unknown' } as const
      if (rowsMixed(fresh) || deps.integrations.grants.forcedStop(principal) === 'update-undone') return { outcome: 'kept-off' } as const
      const { stopped: _stopped, ...rest } = fresh
      deps.integrations.grants.put({ ...rest, ...(publisher === undefined ? {} : { publisher }) })
      deps.relaunch().catch((error: unknown) => { console.error('[integrations] starting the background hosts again failed:', error) })
      return { outcome: 'accepted' } as const
    })
  }

  async function review (id: string, caller?: DialogCaller, signal?: AbortSignal): Promise<ReviewOutcome> {
    const row = deps.integrations.entries().find((entry) => entry.id === id && !entry.builtIn)
    const grant = row?.principal === undefined ? undefined : deps.integrations.grants.get(row.principal)
    if (row?.origin === undefined || grant === undefined || row.principal === undefined || !deps.integrations.grants.stopped().has(row.principal)) return { outcome: 'unknown' }
    const { origin, principal } = row
    // Nothing lifts a stop while the row holds a declaration the record does not: the host would run it over the files the record names, and Accept would be a press on a question that does not name the problem.
    // The same holds for a stop kept only in memory after an update was taken back: the ledger, the standards and the kinds went back while the record holds what the update wrote.
    if (rowsMixed(grant) || deps.integrations.grants.forcedStop(principal) === 'update-undone') {
      await deps.ask(callerOf(origin, caller), notice(`${row.name} stays off`, UPDATE_UNDONE), signal).catch(() => undefined)
      return { outcome: 'kept-off' }
    }
    // An undone update's stop is about the files, not about who publishes: no publisher is asked about.
    if (grant.stopped?.reason === 'update-undone') return await lift(id, principal, undefined)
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
    return await lift(id, principal, again.publisher)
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
        say(`[integrations] ${origin} was not updated before the add: ${NOT_PROVEN}`)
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
