// The agent's workspace, kept in the IndexedDB of the session its host runs in: the session is the agent's own, so no site and no other integration
// can read it, and removing the agent's data removes it. A file is a path and a version; a version is its text, kept once however many checkpoints
// name it, so a checkpoint is a list of names and costs what changed. Each operation is one transaction: a change and the checkpoint before it,
// or a restore, are all done or none is.
import { MAX_NOTE_CHARS } from './bounds.js'
import { diffManifests, needsCheckpoint, overflow, referenced, summarise } from './checkpoints.js'
import type { Checkpoint, HeldEntry, StepKey, Summary } from './checkpoints.js'
import { planReplace, planWrite } from './plan.js'
import type { NewFile, WriteRefusal } from './plan.js'

export const WORKSPACE_DATABASE = 'orivon-agent-workspace'

/** The tools of the workspace, which the report counts calls of. */
export const TOOL_NAMES = ['list_files', 'read_file', 'write_file', 'edit_file', 'search_files'] as const
export type ToolName = typeof TOOL_NAMES[number]

export interface FileInfo {
  readonly path: string
  readonly bytes: number
}

/** What putting the workspace back to a checkpoint would do to the files there are now. */
export interface Effect {
  /** Files held now that the checkpoint has not: they go. */
  readonly removed: number
  /** Files the checkpoint has that are gone now: they come back. */
  readonly restored: number
  /** Files held in both with other text: they go back to the checkpoint's text. */
  readonly reverted: number
}

export interface CheckpointInfo extends Summary {
  readonly seq: number
  readonly kind: 'step' | 'restore'
  readonly task: string
  readonly step: number
  readonly note: string
  readonly at: number
  /** A restore to this one, from the files there are now. */
  readonly effect: Effect
}

export interface WorkspaceCounts {
  readonly files: number
  readonly bytes: number
  readonly checkpoints: number
  readonly restores: number
  readonly calls: Readonly<Record<ToolName, { readonly ok: number, readonly error: number }>>
}

/** What a change makes of the text there is: the new text, or the words for why not. */
export type Produced = { readonly ok: true, readonly text: string } | { readonly ok: false, readonly words: string }

export type ChangeResult =
  | { readonly ok: true, readonly changed: boolean, readonly created: boolean, readonly checkpointed: boolean, readonly bytes: number }
  | { readonly ok: false, readonly reason: WriteRefusal | 'refused', readonly words: string }

export type ReplaceResult =
  | { readonly ok: true, readonly changed: boolean, readonly checkpointed: boolean, readonly written: number, readonly removed: number }
  | { readonly ok: false, readonly reason: WriteRefusal | 'not-empty', readonly words: string, readonly path: string }

/** Named counts of things the agent did, by group and name: the builds by how they ended, the templates by which was used. Counts only. */
export type Tallies = Readonly<Record<string, Readonly<Record<string, number>>>>

export type RestoreResult =
  | { readonly ok: true, readonly files: number, readonly restored: CheckpointInfo }
  | { readonly ok: false, readonly reason: 'gone' | 'same' }

export interface WorkspaceStore {
  /** By path. */
  files: () => Promise<FileInfo[]>
  read: (path: string) => Promise<string | undefined>
  /** Every file with its text, for a search and for the person to take out. */
  readAll: () => Promise<Array<{ readonly path: string, readonly text: string }>>
  /** Replaces the text at `path` with what `produce` makes of the text there now, within the bounds; the first change of a step takes a checkpoint first. */
  change: (path: string, produce: (current: string | undefined) => Produced, key: StepKey) => Promise<ChangeResult>
  /**
   * Makes the files under `folder/` exactly `files`: the ones not named go, the ones named are written, and a file whose text is the same stays as it is. It is
   * one transaction and the first change of a step takes its checkpoint first, so the folder is replaced whole or not at all. With `emptyOnly` it is refused
   * when the folder holds anything, or a file has the folder's name, at the moment of the write.
   */
  replaceFolder: (folder: string, files: readonly NewFile[], key: StepKey, options?: { readonly emptyOnly?: boolean }) => Promise<ReplaceResult>
  /** Newest first, each with what the step after it changed. */
  checkpoints: () => Promise<CheckpointInfo[]>
  /** Puts the files back as they were at checkpoint `seq`; what they were is kept as a checkpoint of its own. */
  restore: (seq: number) => Promise<RestoreResult>
  count: (tool: ToolName, outcome: 'ok' | 'error') => Promise<void>
  /** Adds one to the count of `name` in `group`. */
  tally: (group: string, name: string) => Promise<void>
  tallies: () => Promise<Tallies>
  usage: () => Promise<WorkspaceCounts>
  /** Called after a change or a restore. Returns the way to stop. */
  onChange: (listener: () => void) => () => void
}

const FILES = 'files'
const VERSIONS = 'versions'
const CHECKPOINTS = 'checkpoints'
const META = 'meta'
const COUNTERS = 'counters'

interface Counters {
  readonly key: typeof COUNTERS
  readonly restores: number
  readonly calls: Readonly<Record<string, { readonly ok: number, readonly error: number }>>
  readonly tallies?: Tallies
}

const NO_COUNTERS: Counters = { key: COUNTERS, restores: 0, calls: {} }

function settled<T> (request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => { resolve(request.result) }
    request.onerror = () => { reject(request.error ?? new Error('the request failed')) }
  })
}

function finished (transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => { resolve() }
    transaction.onerror = () => { reject(transaction.error ?? new Error('the transaction failed')) }
    transaction.onabort = () => { reject(transaction.error ?? new Error('the transaction was cut off')) }
  })
}

async function open (factory: IDBFactory): Promise<IDBDatabase> {
  const request = factory.open(WORKSPACE_DATABASE, 1)
  request.onupgradeneeded = () => {
    const database = request.result
    database.createObjectStore(FILES, { keyPath: 'path' })
    database.createObjectStore(VERSIONS, { keyPath: 'id', autoIncrement: true })
    database.createObjectStore(CHECKPOINTS, { keyPath: 'seq', autoIncrement: true })
    database.createObjectStore(META, { keyPath: 'key' })
  }
  return await settled(request)
}

const byPath = (a: HeldEntry, b: HeldEntry): number => a.path < b.path ? -1 : a.path > b.path ? 1 : 0
const bySeq = (a: Checkpoint, b: Checkpoint): number => a.seq - b.seq

function infoOf (checkpoint: Checkpoint, next: readonly HeldEntry[], current: readonly HeldEntry[]): CheckpointInfo {
  const now = diffManifests(checkpoint.files, current)
  return {
    seq: checkpoint.seq, kind: checkpoint.kind, task: checkpoint.task, step: checkpoint.step, note: checkpoint.note, at: checkpoint.at,
    ...summarise(diffManifests(checkpoint.files, next)),
    effect: { removed: now.added.length, restored: now.removed.length, reverted: now.changed.length }
  }
}

export async function openWorkspaceStore (factory: IDBFactory = indexedDB, now: () => number = Date.now): Promise<WorkspaceStore> {
  const database = await open(factory)
  const listeners = new Set<() => void>()
  const tell = (): void => { for (const listener of [...listeners]) listener() }

  const entriesOf = async (store: IDBObjectStore): Promise<HeldEntry[]> => ((await settled(store.getAll())) as HeldEntry[]).sort(byPath)
  const checkpointsOf = async (store: IDBObjectStore): Promise<Checkpoint[]> => ((await settled(store.getAll())) as Checkpoint[]).sort(bySeq)

  /** Deletes the checkpoints that overflow, then the versions nothing names. `current` and `checkpoints` are the state the transaction leaves. */
  async function trim (transaction: IDBTransaction, checkpoints: Checkpoint[], current: readonly HeldEntry[]): Promise<void> {
    const drop = overflow(checkpoints, current)
    for (const seq of drop) transaction.objectStore(CHECKPOINTS).delete(seq)
    const named = referenced(checkpoints.filter((each) => !drop.includes(each.seq)), current)
    const versions = transaction.objectStore(VERSIONS)
    for (const id of (await settled(versions.getAllKeys())) as number[]) if (!named.has(id)) versions.delete(id)
  }

  return {
    files: async () => (await entriesOf(database.transaction(FILES).objectStore(FILES))).map(({ path, bytes }) => ({ path, bytes })),
    read: async (path) => {
      const transaction = database.transaction([FILES, VERSIONS])
      const entry = (await settled(transaction.objectStore(FILES).get(path))) as HeldEntry | undefined
      if (entry === undefined) return undefined
      return ((await settled(transaction.objectStore(VERSIONS).get(entry.version))) as { text: string } | undefined)?.text
    },
    readAll: async () => {
      const transaction = database.transaction([FILES, VERSIONS])
      const entries = await entriesOf(transaction.objectStore(FILES))
      const versions = transaction.objectStore(VERSIONS)
      return await Promise.all(entries.map(async (entry) => ({ path: entry.path, text: ((await settled(versions.get(entry.version))) as { text: string } | undefined)?.text ?? '' })))
    },
    change: async (path, produce, key) => {
      const transaction = database.transaction([FILES, VERSIONS, CHECKPOINTS], 'readwrite')
      const files = transaction.objectStore(FILES)
      const versions = transaction.objectStore(VERSIONS)
      const entries = await entriesOf(files)
      const existing = entries.find((entry) => entry.path === path)
      const current = existing === undefined ? undefined : ((await settled(versions.get(existing.version))) as { text: string } | undefined)?.text
      const made = produce(current)
      if (!made.ok) { transaction.abort(); return { ok: false, reason: 'refused', words: made.words } }
      if (made.text === current) { transaction.abort(); return { ok: true, changed: false, created: false, checkpointed: false, bytes: existing?.bytes ?? 0 } }
      const plan = planWrite(new Map(entries.map((entry) => [entry.path, entry])), path, made.text)
      if (!plan.ok) { transaction.abort(); return { ok: false, reason: plan.reason, words: plan.words } }
      const checkpoints = await checkpointsOf(transaction.objectStore(CHECKPOINTS))
      const checkpointed = needsCheckpoint(checkpoints.at(-1), key)
      if (checkpointed) {
        const taken = { kind: 'step' as const, task: key.task, step: key.step, note: key.note.slice(0, MAX_NOTE_CHARS), at: now(), files: entries }
        const seq = (await settled(transaction.objectStore(CHECKPOINTS).add(taken))) as number
        checkpoints.push({ ...taken, seq })
      }
      const version = (await settled(versions.add({ text: made.text }))) as number
      const entry: HeldEntry = { path, version, bytes: plan.bytes }
      files.put(entry)
      await trim(transaction, checkpoints, [...entries.filter((each) => each.path !== path), entry])
      await finished(transaction)
      tell()
      return { ok: true, changed: true, created: existing === undefined, checkpointed, bytes: plan.bytes }
    },
    replaceFolder: async (folder, files, key, options) => {
      const transaction = database.transaction([FILES, VERSIONS, CHECKPOINTS], 'readwrite')
      const held = transaction.objectStore(FILES)
      const versions = transaction.objectStore(VERSIONS)
      const entries = await entriesOf(held)
      const plan = planReplace(new Map(entries.map((entry) => [entry.path, entry])), folder, files)
      if (!plan.ok) { transaction.abort(); return { ok: false, reason: plan.reason, words: plan.words, path: plan.path } }
      const under = entries.filter((entry) => entry.path.startsWith(`${folder}/`))
      if (options?.emptyOnly === true && (under.length > 0 || entries.some((entry) => entry.path === folder))) {
        transaction.abort()
        return { ok: false, reason: 'not-empty', words: `${folder} already holds files.`, path: folder }
      }
      const texts = new Map<string, string | undefined>(await Promise.all(under.map(async (entry) => [entry.path, ((await settled(versions.get(entry.version))) as { text: string } | undefined)?.text] as const)))
      const named = new Set(plan.entries.map((entry) => entry.path))
      const gone = under.filter((entry) => !named.has(entry.path))
      const stays = (path: string, text: string): boolean => texts.get(path) === text
      const written = plan.entries.filter((entry) => !stays(entry.path, entry.text))
      if (gone.length + written.length === 0) { transaction.abort(); return { ok: true, changed: false, checkpointed: false, written: 0, removed: 0 } }
      const checkpoints = await checkpointsOf(transaction.objectStore(CHECKPOINTS))
      const checkpointed = needsCheckpoint(checkpoints.at(-1), key)
      if (checkpointed) {
        const taken = { kind: 'step' as const, task: key.task, step: key.step, note: key.note.slice(0, MAX_NOTE_CHARS), at: now(), files: entries }
        const seq = (await settled(transaction.objectStore(CHECKPOINTS).add(taken))) as number
        checkpoints.push({ ...taken, seq })
      }
      for (const entry of gone) held.delete(entry.path)
      const made: HeldEntry[] = []
      for (const entry of written) {
        const version = (await settled(versions.add({ text: entry.text }))) as number
        const fresh: HeldEntry = { path: entry.path, version, bytes: entry.bytes }
        held.put(fresh)
        made.push(fresh)
      }
      const kept = under.filter((entry) => named.has(entry.path) && !written.some((each) => each.path === entry.path))
      await trim(transaction, checkpoints, [...entries.filter((entry) => !entry.path.startsWith(`${folder}/`)), ...kept, ...made])
      await finished(transaction)
      tell()
      return { ok: true, changed: true, checkpointed, written: written.length, removed: gone.length }
    },
    checkpoints: async () => {
      const transaction = database.transaction([FILES, CHECKPOINTS])
      const current = await entriesOf(transaction.objectStore(FILES))
      const all = await checkpointsOf(transaction.objectStore(CHECKPOINTS))
      return all.map((checkpoint, index) => infoOf(checkpoint, all[index + 1]?.files ?? current, current)).reverse()
    },
    restore: async (seq) => {
      const transaction = database.transaction([FILES, VERSIONS, CHECKPOINTS, META], 'readwrite')
      const files = transaction.objectStore(FILES)
      const current = await entriesOf(files)
      const checkpoints = await checkpointsOf(transaction.objectStore(CHECKPOINTS))
      const target = checkpoints.find((each) => each.seq === seq)
      if (target === undefined) { transaction.abort(); return { ok: false, reason: 'gone' } }
      const { added, changed, removed } = diffManifests(target.files, current)
      if (added.length + changed.length + removed.length === 0) { transaction.abort(); return { ok: false, reason: 'same' } }
      const taken = { kind: 'restore' as const, task: '', step: 0, note: '', at: now(), files: current }
      const takenSeq = (await settled(transaction.objectStore(CHECKPOINTS).add(taken))) as number
      files.clear()
      for (const entry of target.files) files.put(entry)
      const counters = ((await settled(transaction.objectStore(META).get(COUNTERS))) as Counters | undefined) ?? NO_COUNTERS
      transaction.objectStore(META).put({ ...counters, restores: counters.restores + 1 })
      await trim(transaction, [...checkpoints, { ...taken, seq: takenSeq }], target.files)
      await finished(transaction)
      tell()
      return { ok: true, files: target.files.length, restored: infoOf(target, current, current) }
    },
    count: async (tool, outcome) => {
      const transaction = database.transaction(META, 'readwrite')
      const meta = transaction.objectStore(META)
      const counters = ((await settled(meta.get(COUNTERS))) as Counters | undefined) ?? NO_COUNTERS
      const soFar = counters.calls[tool] ?? { ok: 0, error: 0 }
      meta.put({ ...counters, calls: { ...counters.calls, [tool]: { ...soFar, [outcome]: soFar[outcome] + 1 } } })
      await finished(transaction)
    },
    tally: async (group, name) => {
      const transaction = database.transaction(META, 'readwrite')
      const meta = transaction.objectStore(META)
      const counters = ((await settled(meta.get(COUNTERS))) as Counters | undefined) ?? NO_COUNTERS
      const tallies = counters.tallies ?? {}
      meta.put({ ...counters, tallies: { ...tallies, [group]: { ...tallies[group], [name]: (tallies[group]?.[name] ?? 0) + 1 } } })
      await finished(transaction)
    },
    tallies: async () => {
      const transaction = database.transaction(META)
      return ((await settled(transaction.objectStore(META).get(COUNTERS))) as Counters | undefined)?.tallies ?? {}
    },
    usage: async () => {
      const transaction = database.transaction([FILES, CHECKPOINTS, META])
      const entries = await entriesOf(transaction.objectStore(FILES))
      const counters = ((await settled(transaction.objectStore(META).get(COUNTERS))) as Counters | undefined) ?? NO_COUNTERS
      const held = (await settled(transaction.objectStore(CHECKPOINTS).count())) as number
      const calls = Object.fromEntries(TOOL_NAMES.map((tool) => [tool, { ok: counters.calls[tool]?.ok ?? 0, error: counters.calls[tool]?.error ?? 0 }])) as WorkspaceCounts['calls']
      return { files: entries.length, bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0), checkpoints: held, restores: counters.restores, calls }
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
