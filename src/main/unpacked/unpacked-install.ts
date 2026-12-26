// Loads integrations from a folder on this computer through the install everybody else gets. The folder is read into memory once and served to the install
// runner at an origin no site can hold (`unpacked-runner.ts`), so what runs is the copy pinned at that moment and never the live folder; adding a folder, reloading it
// and removing it are the install, the update path and the removal, each asked the normal question. This file holds what only a folder needs: the record of which folders
// were loaded, the outcome of the last try for each, and a report note when a try is refused. A folder whose first add was refused is kept for the run only (never in the store), so it
// has a card that says why and a Reload that tries again.
import type { RemoveRefusal, RemoveResult } from '../integrations/remove-integration.js'
import type { RunRefusal } from '../integrations/run-refusals.js'
import type { DialogCaller } from '../consent/request-grant.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { Refusal } from '../integrations/install-refusals.js'
import type { InstallRunDeps } from '../integrations/install-runner.js'
import { createInstallRunner } from '../integrations/install-runner.js'
import { buildInstallPlan } from '../integrations/install-plan.js'
import { createIntegrationUpdates } from '../integrations/integration-updates.js'
import type { UpdateExtras, UpdateOutcome } from '../integrations/integration-updates.js'
import type { Turns } from '../integrations/turns.js'
import { folderNameOf } from './unpacked-words.js'
import { installedOf } from '../integrations/update-plan.js'
import type { InstalledRow } from '../integrations/update-plan.js'
import { integrationIdOf } from '../../trust/integration-subject.js'
import { KEEP, NO_CHANGES, REMOVE, changesLine, declaresWhatIsLoaded, changesOf, listOf, loadedWords, removalQuestion } from './folder-changes.js'
import { readFolder } from './folder-read.js'
import type { FolderRead } from './folder-read.js'
import { unpackedRunnerDeps } from './unpacked-runner.js'
import { createUnpackedStore } from './unpacked-store.js'
import type { UnpackedStore } from './unpacked-store.js'

export interface UnpackedInstallDeps {
  /** The install's own deps, as the pre-install is handed them. */
  readonly install: InstallRunDeps
  /** The turns the install and the removals share, so a load never overlaps either. */
  readonly turns: Turns
  /** The profile folder: where the pinned files are kept and, apart from a private session, where the folders are written down. */
  readonly userData: string
  readonly privateSession: boolean
  /** What an update needs beyond an install: stopping a host, starting the background hosts again, and the versions the person kept. */
  readonly updates: Pick<UpdateExtras, 'hosts' | 'relaunch' | 'kept'>
  /** The install's own removal, which goes through the turns every install shares. */
  readonly remove: (id: string) => Promise<RemoveResult>
}

/** What came of the last try for a folder: kept in memory, for the card and for the person who reports it. */
export interface LastOutcome {
  readonly kind: 'loaded' | 'unchanged' | 'cancelled' | 'refused'
  readonly words: string
  /** What a reload did to the folder's entries (added, updated, removed), when it did any: the sentence the card shows under the count. */
  readonly changes?: string
  /** What the check found, for a developer: the failed tests of a refused load, each with its reason. */
  readonly detail?: string
  /** Milliseconds since the epoch. */
  readonly at: number
  /** The hash of the folder's listed files when it was tried; absent when the folder could not be read. */
  readonly bundleHash?: string
  /** The id of the note a refused try left for the report (`problemReportPath`), when diagnostics took it. */
  readonly problem?: string
}

export type FolderOutcome =
  | { readonly outcome: 'loaded', readonly origin: string, readonly ids: readonly string[], readonly bundleHash: string }
  /** The files are the ones already running and every integration is as accepted. */
  | { readonly outcome: 'unchanged', readonly origin: string, readonly words: string }
  /** The person did not press the button that adds or updates, or kept the version that was loaded. Nothing was changed. */
  | { readonly outcome: 'cancelled', readonly origin: string }
  | { readonly outcome: 'refused', readonly origin: string | undefined, readonly words: string, readonly detail?: string }

export type RemoveFolderResult =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: RemoveRefusal | 'withdrawn', readonly words?: string }

export type FolderState =
  | { readonly kind: 'loaded', readonly count: number }
  /** The folder holds other files than the ones pinned: a Reload moves them. */
  | { readonly kind: 'changed' }
  | { readonly kind: 'not-found' }
  /** The folder cannot be read now, its last load was refused and it has not changed since, or it was never loaded and its first add was refused. */
  | { readonly kind: 'refused', readonly words: string, readonly detail?: string }

/** One folder as the Unpacked page draws it. */
export interface FolderCard {
  readonly origin: string
  readonly path: string
  readonly name: string
  /** The hash of the files loaded, which the SDK prints for the same files; absent for a folder whose files could not be hashed. */
  readonly bundleHash?: string
  readonly addedAt: number
  /** One for each declaration the folder loaded, with the id a Web3 Score provider files its verdict under. */
  readonly integrations: readonly { readonly declarationId: string, readonly name: string, readonly providerId: string | undefined }[]
  readonly state: FolderState
}

export interface UnpackedInstall {
  /** Reads the folder and loads what it offers, asking the install's question in the calling tab. A folder that is loaded already is reloaded instead. */
  readonly add: (folderPath: string, caller: DialogCaller | undefined, signal?: AbortSignal) => Promise<FolderOutcome>
  /** Reads the folder again and moves what runs to its files: no question unless a grant widens or a type changes. */
  readonly reload: (origin: string, caller: DialogCaller | undefined, signal?: AbortSignal) => Promise<FolderOutcome>
  /** Removes every integration loaded from the folder with the removal everyone gets, then forgets the folder. */
  readonly remove: (origin: string, caller?: DialogCaller, signal?: AbortSignal) => Promise<RemoveFolderResult>
  /** The folders loaded, with the state each is in now (the folder is read and hashed again), then the ones whose first add was refused. */
  readonly list: () => Promise<readonly FolderCard[]>
  /** The folders the list draws a card for, with no folder read: the ones written down and the ones whose first add was refused. What a row's site and a count need at every look at the list. */
  readonly folders: () => readonly { readonly origin: string, readonly path: string }[]
  readonly lastOutcome: (origin: string) => LastOutcome | undefined
}

type Read = Extract<FolderRead, { readonly ok: true }>

const AREA = 'integration'

/** How long reading what the folder declares may take: the folder is in memory, so this only bounds a stuck read. */
const PLAN_BOUND_MS = 30_000

/** What a reload answers when the files are the ones already running and every entry is as accepted. */
const UNCHANGED = 'Nothing changed since the last load'

/** `words`, after what a reload did before the step that stopped: "Removed A. Nothing was added." */
const said = (done: readonly string[], words: string): string => done.length === 0 ? words : `${done.join(' ')} ${words}`

/** What the card of a folder whose first add was refused says when no words of the try were kept. */
const NOT_LOADED = 'This folder was not loaded.'

/** What a report says of a folder that was not loaded: the words are the install's own, and the folder's path stays in the detail, which only the log line carries. */
function noteRefused (path: string, code: string, words: string, detail: string | undefined): string | undefined {
  return noteProblem({ area: AREA, code: `unpacked-refused:${code}`.slice(0, 64), summary: `An unpacked integration was not loaded: ${words}`, detail: `${path}: ${words}${detail === undefined ? '' : ` (${detail})`}` })
}

export function createUnpackedInstall (deps: UnpackedInstallDeps): UnpackedInstall {
  const store: UnpackedStore = createUnpackedStore({ userData: deps.privateSession ? undefined : deps.userData })
  const outcomes = new Map<string, LastOutcome>()
  /** The folders whose first add was refused, by origin, with the path to try again: in memory only, and never a row of the store, which holds what was loaded. */
  const tried = new Map<string, string>()
  const { install } = deps
  const rowsOf = (origin: string) => installedOf(install.integrations.entries(), origin)

  const note = (origin: string, outcome: Omit<LastOutcome, 'at'>): void => {
    outcomes.set(origin, { ...outcome, at: install.now() })
  }

  /** A refused try: remembered for the card and noted for the report. */
  function refuse (path: string, origin: string | undefined, code: string, words: string, detail: string | undefined, bundleHash?: string): FolderOutcome {
    const problem = noteRefused(path, code, words, detail)
    if (origin !== undefined) note(origin, { kind: 'refused', words, ...(detail === undefined ? {} : { detail }), ...(bundleHash === undefined ? {} : { bundleHash }), ...(problem === undefined ? {} : { problem }) })
    return { outcome: 'refused', origin, words, ...(detail === undefined ? {} : { detail }) }
  }

  const unread = (path: string, read: Extract<FolderRead, { readonly ok: false }>, origin?: string): FolderOutcome => refuse(path, origin ?? read.origin, 'folder', `Orivon cannot load this folder: ${read.reason}.`, undefined)

  /** Writes the folder down as it is loaded now, keeping the day it was first added. */
  function settle (read: Read): void {
    const before = store.get(read.origin)
    store.put({ origin: read.origin, path: read.path, bundleHash: read.bundleHash, addedAt: before?.addedAt ?? install.now() })
  }

  /** The folder is loaded: what it holds is `ids`, and `changes` says what a reload did to them. */
  function loaded (read: Read, ids: readonly string[], changes?: string): FolderOutcome {
    settle(read)
    note(read.origin, { kind: 'loaded', words: loadedWords(ids.length, changes), ...(changes === undefined ? {} : { changes }), bundleHash: read.bundleHash })
    return { outcome: 'loaded', origin: read.origin, ids, bundleHash: read.bundleHash }
  }

  function stopped (read: Read, kind: 'cancelled' | 'unchanged', words: string): FolderOutcome {
    note(read.origin, { kind, words, bundleHash: read.bundleHash })
    return kind === 'cancelled' ? { outcome: 'cancelled', origin: read.origin } : { outcome: 'unchanged', origin: read.origin, words }
  }

  const detailOf = (refusals: readonly (Refusal | RunRefusal)[] | undefined): string | undefined => {
    const lines = (refusals ?? []).flatMap((refusal) => 'detail' in refusal && refusal.detail !== undefined ? [refusal.detail] : [])
    return lines.length === 0 ? undefined : lines.join('; ')
  }

  /** The install of what the folder declares and nothing installed from it holds; `lead` says what a reload did before it, so a stop or a refusal does not read as if nothing had happened. */
  async function runInstall (read: Read, caller: DialogCaller | undefined, signal: AbortSignal | undefined, lead: readonly string[] = []): Promise<{ readonly ids: readonly string[] } | FolderOutcome> {
    const runner = createInstallRunner(unpackedRunnerDeps(install, deps.userData, read), deps.turns)
    let result: Awaited<ReturnType<typeof runner.install>>
    try {
      result = await runner.install({ hintedUrl: `${read.origin}/`, caller, signal })
    } catch (error) {
      console.error('[unpacked] the install of a folder failed:', error)
      return refuse(read.path, read.origin, 'error', said(lead, 'Orivon could not load this folder.'), String(error), read.bundleHash)
    }
    if (result.outcome === 'installed') return { ids: result.ids }
    if (result.outcome === 'cancelled') return stopped(read, 'cancelled', said(lead, 'Nothing was added.'))
    return refuse(read.path, read.origin, result.refusals[0]?.code ?? 'none', said(lead, result.refusals.map((refusal) => refusal.words).join(' ')), detailOf(result.refusals), read.bundleHash)
  }

  async function installFrom (read: Read, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<FolderOutcome> {
    const ran = await runInstall(read, caller, signal)
    return 'ids' in ran ? loaded(read, ran.ids) : ran
  }

  /** What the update path says of the entries already loaded: its outcome, or the outcome of a reload that failed outright. */
  async function updateHeld (read: Read, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<{ readonly result: UpdateOutcome } | { readonly failed: FolderOutcome }> {
    const updates = createIntegrationUpdates({ ...unpackedRunnerDeps(install, deps.userData, read), ...deps.updates, paused: () => false }, deps.turns)
    try {
      return { result: await updates.reload(read.origin, caller, signal) }
    } catch (error) {
      console.error('[unpacked] the reload of a folder failed:', error)
      return { failed: refuse(read.path, read.origin, 'error', 'Orivon could not reload this folder.', String(error), read.bundleHash) }
    }
  }

  /** Asks, and removes the entries the folder no longer declares once the person presses Remove. The names removed, or the outcome that stops the reload. */
  async function removeGone (read: Read, gone: readonly InstalledRow[], caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<{ readonly names: readonly string[] } | { readonly stop: FolderOutcome }> {
    const answer = await install.ask(caller, removalQuestion(read.path, gone), signal)
    if (answer.clicked !== true || answer.response !== REMOVE || signal?.aborted === true) return { stop: stopped(read, 'cancelled', answer.clicked === true && answer.response === KEEP ? 'The entries the folder no longer declares are kept.' : 'Nothing was changed.') }
    const names: string[] = []
    for (const row of gone) {
      const removed = await deps.remove(row.id)
      if (!removed.ok) return { stop: refuse(read.path, read.origin, 'remove', removed.words ?? `Orivon could not remove ${row.declaration.name}.`, undefined, read.bundleHash) }
      names.push(row.declaration.name)
    }
    return { names }
  }

  /**
   * Moves what runs to what the folder declares now. The entries it no longer declares go first, once the person says so (the update path refuses to move files under
   * an entry the folder dropped); the entries already loaded move by the update path, which asks only when a grant widens; and the entries the folder gained are installed
   * last, by the install everybody gets, which asks the install question for those alone. A try that stops after a step leaves that step done and says so.
   */
  async function reloadFrom (read: Read, caller: DialogCaller | undefined, signal: AbortSignal | undefined): Promise<FolderOutcome> {
    const planned = await buildInstallPlan(unpackedRunnerDeps(install, deps.userData, read), { hintedUrl: `${read.origin}/`, boundMs: PLAN_BOUND_MS })
    const changes = planned.ok ? changesOf(rowsOf(read.origin), planned.plan) : NO_CHANGES
    const unfit = changes.added.flatMap((item) => item.refusals)
    if (unfit.length > 0) return refuse(read.path, read.origin, unfit[0]?.code ?? 'plan', unfit.map((refusal) => refusal.words).join(' '), undefined, read.bundleHash)
    const done: string[] = []
    let removed: readonly string[] = []
    if (changes.gone.length > 0) {
      const gone = await removeGone(read, changes.gone, caller, signal)
      if ('stop' in gone) return gone.stop
      removed = gone.names
      done.push(`Removed ${listOf(removed)}.`)
    }
    let moved = false
    if (rowsOf(read.origin).length > 0) {
      const ran = await updateHeld(read, caller, signal)
      if ('failed' in ran) return ran.failed
      const { result } = ran
      const nothing = done.length === 0 ? 'Nothing was changed.' : 'Nothing else was changed.'
      switch (result.outcome) {
        case 'updated':
          moved = true
          settle(read)
          break
        case 'none':
          if (changes.added.length === 0 && done.length === 0) return stopped(read, 'unchanged', result.words ?? UNCHANGED)
          break
        case 'kept': return stopped(read, 'cancelled', said(done, 'The version that was loaded is kept.'))
        case 'cancelled': return stopped(read, 'cancelled', nothing)
        case 'refused': return refuse(read.path, read.origin, result.refusals?.[0]?.code ?? 'reload', said(done, result.words.join(' ')), detailOf(result.refusals), read.bundleHash)
        case 'stopped':
        case 'paused': return refuse(read.path, read.origin, result.outcome, said(done, 'Something loaded from this folder waits for your OK, so nothing was reloaded.'), undefined, read.bundleHash)
      }
    }
    let added: readonly string[] = []
    if (changes.added.length > 0) {
      const ran = await runInstall(read, caller, signal, moved ? [...done, 'The integrations already loaded were reloaded.'] : done)
      if (!('ids' in ran)) return ran
      added = changes.added.filter((item) => ran.ids.includes(item.id)).map((item) => item.declaration.name)
    }
    return loaded(read, rowsOf(read.origin).map((row) => row.id), changesLine({ added, updated: moved ? changes.moved : [], removed }))
  }

  async function loadFrom (read: FolderRead, path: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined, origin?: string): Promise<FolderOutcome> {
    if (!read.ok) return unread(path, read, origin)
    if (origin !== undefined && read.origin !== origin) return refuse(path, origin, 'moved', 'This folder is not where it was loaded from: its place leads somewhere else now. Remove it and add the folder again.', undefined)
    // The origin carries only part of the path's hash: what is installed there belongs to the path written down, and to no other.
    const held = store.get(read.origin)
    if (held !== undefined && held.path !== read.path) return refuse(path, read.origin, 'taken', 'Another folder is loaded under this folder\'s address. Remove that one first.', held.path)
    return rowsOf(read.origin).length > 0 ? await reloadFrom(read, caller, signal) : await installFrom(read, caller, signal)
  }

  /** The folder, loaded fresh when nothing is installed from it and reloaded when something is. A folder never loaded whose try is refused is kept to try again, and let go by any other outcome. */
  async function load (path: string, caller: DialogCaller | undefined, signal: AbortSignal | undefined, origin?: string): Promise<FolderOutcome> {
    const read = await readFolder(path)
    const outcome = await loadFrom(read, path, caller, signal, origin)
    if (read.origin === undefined) return outcome
    if (outcome.outcome === 'refused' && outcome.origin === read.origin && store.get(read.origin) === undefined) tried.set(read.origin, read.path ?? path)
    else tried.delete(read.origin)
    return outcome
  }

  /** The card of a folder whose first add was refused: nothing loaded from it, so the card is the refusal itself. */
  function triedCard (origin: string, path: string): FolderCard {
    const last = outcomes.get(origin)
    return {
      origin,
      path,
      name: folderNameOf(path),
      ...(last?.bundleHash === undefined ? {} : { bundleHash: last.bundleHash }),
      addedAt: last?.at ?? install.now(),
      integrations: [],
      state: { kind: 'refused', words: last?.words ?? NOT_LOADED, ...(last?.detail === undefined ? {} : { detail: last.detail }) }
    }
  }

  async function cardOf (path: string, origin: string, bundleHash: string, addedAt: number): Promise<FolderCard> {
    const rows = rowsOf(origin)
    const base = {
      origin,
      path,
      name: folderNameOf(path),
      bundleHash,
      addedAt,
      integrations: rows.map((row) => ({ declarationId: row.declaration.id, name: row.declaration.name, providerId: integrationIdOf({ kind: 'pinned', bundleHash, declarationId: row.declaration.id }) }))
    }
    const read = await readFolder(path)
    if (!read.ok) return { ...base, state: read.missing === true ? { kind: 'not-found' } : { kind: 'refused', words: `Orivon cannot read this folder: ${read.reason}.` } }
    if (read.origin !== origin) return { ...base, state: { kind: 'refused', words: 'This folder is not where it was loaded from: its place leads somewhere else now.' } }
    const last = outcomes.get(origin)
    if (last?.kind === 'refused' && last.bundleHash === read.bundleHash) return { ...base, state: { kind: 'refused', words: last.words, ...(last.detail === undefined ? {} : { detail: last.detail }) } }
    const pinned = await install.bundles.pinnedHash(origin) ?? bundleHash
    // A reload that found nothing to move for these very files has settled them: a folder whose integrations run none of its files keeps its old pin, so the pin cannot say.
    const settled = (last?.kind === 'unchanged' || last?.kind === 'loaded') && last.bundleHash === read.bundleHash
    return { ...base, state: (settled || read.bundleHash === pinned) && declaresWhatIsLoaded(read.manifest, origin, rows) ? { kind: 'loaded', count: rows.length } : { kind: 'changed' } }
  }

  return {
    add: async (folderPath, caller, signal) => await load(folderPath, caller, signal),
    reload: async (origin, caller, signal) => {
      const path = store.get(origin)?.path ?? tried.get(origin)
      return path === undefined ? refuse(origin, origin, 'unknown', 'That folder is not in the list.', undefined) : await load(path, caller, signal, origin)
    },
    remove: async (origin, _caller, signal) => {
      for (const row of rowsOf(origin).filter((held) => held.declaration.type !== 'library')) {
        if (signal?.aborted === true) return { ok: false, reason: 'withdrawn' }
        const removed = await deps.remove(row.id)
        if (!removed.ok) return { ok: false, reason: removed.reason, ...(removed.words === undefined ? {} : { words: removed.words }) }
      }
      store.remove(origin)
      tried.delete(origin)
      outcomes.delete(origin)
      return { ok: true }
    },
    list: async () => [
      ...await Promise.all(store.list().map(async (folder) => await cardOf(folder.path, folder.origin, folder.bundleHash, folder.addedAt))),
      ...[...tried].map(([origin, path]) => triedCard(origin, path))
    ],
    folders: () => [...store.list().map((folder) => ({ origin: folder.origin, path: folder.path })), ...[...tried].map(([origin, path]) => ({ origin, path }))],
    lastOutcome: (origin) => outcomes.get(origin)
  }
}
