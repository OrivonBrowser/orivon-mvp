// When the store may remove a copy nobody asked it to: at its start, and when the last site that used one is deleted. It may only when nothing is in
// doubt. A doubt is anything in the index or beside it that this build does not understand and so cannot say does not name the copy: an entry
// kept as written, a key or a member it does not know, an element of the inherited list it does not read, a copy of the index set aside, no index at
// all, or a record of the integrations that is kept as written or holds a value that could encode a hash. The hash reader (`hash-names.ts`) may
// spare more, but safety does not rest on it reading every form: a stray file costs disk, and a removed one can break an integration.
import { lstatSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import type { Kept, KeptLayout } from '../integrations/kept-list.js'
import type { Names } from './hash-names.js'
import { INDEX_FILE, hasUnknownKeys, listedHashes } from './library-index.js'
import type { LoadedIndex } from './library-index.js'

export const COPY_FILE = /^([0-9a-f]{64})\.wasm$/

export type Doubt = 'unreadable' | 'no-index' | 'entries' | 'keys' | 'members' | 'inherited' | 'index-copy' | 'records'

/** Each doubt in the words the log gives; no hash, address or path. */
export const DOUBT_WORDS: Readonly<Record<Doubt, string>> = {
  unreadable: 'the index could not be read as a whole',
  'no-index': 'there is no index',
  entries: 'entries of the index are kept as written',
  keys: 'an entry of the index has keys this version does not know',
  members: 'the index has members this version does not know',
  inherited: 'the inherited list holds an element this version does not read',
  'index-copy': 'a copy of the index is set aside',
  records: 'a record of the integrations is kept as written, cannot be told, or holds a value that could encode a hash'
}

/** What the sweep did, for the log and the report. */
export interface Swept {
  /** The copies in the folder that no readable entry lists, one past the copies the store keeps included, and that are still there. */
  readonly leftInPlace: number
  /** Of those, the ones left only because something was in doubt. */
  readonly byDoubt: number
  readonly doubts: readonly Doubt[]
}

export const doubtWords = (doubts: readonly Doubt[]): string => doubts.map((doubt) => DOUBT_WORDS[doubt]).join('; ')

/** What in the index leaves a copy that no readable entry lists in doubt. `settled` entries are accounted for and are not a doubt: they go with the copy. */
export function indexDoubts (layout: KeptLayout, inherited: KeptLayout, settled: (entry: Kept) => boolean = () => false): Doubt[] {
  const doubts: Doubt[] = []
  if (layout.kept.some((entry) => !settled(entry))) doubts.push('entries')
  if (layout.carried.size > 0) doubts.push('keys')
  if (layout.top !== '') doubts.push('members')
  if (inherited.kept.length > 0) doubts.push('inherited')
  return doubts
}

/** Whether a file beside the index is a copy of it set aside, whatever it is called (`index.json.corrupt`, `index.json.bak`); true when the folder cannot be read. */
export function hasCopyOfIndex (root: string): boolean {
  try {
    return readdirSync(root).some((name) => name.startsWith(`${INDEX_FILE}.`) && !name.endsWith('.tmp'))
  } catch {
    return true
  }
}

/** Whether an entry kept as written that this build reads is nothing but a repeat of the hash `named` names: it goes with the copy and holds nothing else. */
export const plainRepeatOf = (hashes: ReadonlySet<string>) => (entry: Kept): boolean =>
  entry.record !== undefined && hashes.has((entry.record as { readonly sha256: string }).sha256) && !hasUnknownKeys(entry)

/** What the records of the integrations leave in doubt, and the hashes they name; asked only when nothing else is in doubt. */
export function recordsDoubt (named: (() => Names | undefined) | undefined): { readonly doubt: boolean, readonly hashes: ReadonlySet<string> } {
  const names = named?.()
  return names === undefined || names.blind ? { doubt: true, hashes: new Set() } : { doubt: false, hashes: names.hashes }
}

/** The system's code for a failure (`EPERM`), or the name of its kind (`IndexFull`) when it has none; both name no path. The message of an error names the file, so it never reaches the log. */
export function codeOf (error: unknown): string {
  const code = typeof error === 'object' && error !== null ? (error as { readonly code?: unknown }).code : undefined
  if (typeof code === 'string') return code
  return error instanceof Error && error.constructor.name !== '' ? error.constructor.name : 'unknown'
}

/** Removes a file the sweep judged stray; a folder of that name, or a file that will not go, is left and said without its name, and never thrown out of the start. */
export function removeFile (root: string, name: string, log: (message: string) => void): boolean {
  try {
    const path = join(root, name)
    if (lstatSync(path).isDirectory()) {
      log('[libraries] a copy is a folder and is left alone')
      return false
    }
    rmSync(path, { force: true })
    return true
  } catch (error) {
    log(`[libraries] a copy could not be removed (${codeOf(error)})`)
    return false
  }
}

/**
 * Removes the half-written files, and the copies nobody lists when nothing is in doubt and no record of the integrations names them, which only a
 * crash leaves behind. The records of the integrations (`named`) are asked once, and only when nothing else is in doubt and a copy is left to judge.
 */
export function sweep (root: string, index: LoadedIndex, named: (() => Names | undefined) | undefined, log: (message: string) => void): Swept {
  const files = readdirSync(root)
  const copies = files.flatMap((name) => COPY_FILE.exec(name)?.[1] ?? [])
  if (index.state === 'unreadable') {
    if (copies.length > 0) log(`[libraries] the index could not be read as a whole; copies left in place: ${String(copies.length)}, and nothing is written`)
    return { leftInPlace: copies.length, byDoubt: copies.length, doubts: ['unreadable'] }
  }
  const listed = listedHashes(index.records.map((record) => record.sha256), index.layout)
  const inherited = new Set(index.inherited)
  const unlisted = copies.filter((sha256) => !listed.has(sha256))
  const doubts: Doubt[] = [...index.state === 'absent' ? ['no-index' as const] : [], ...indexDoubts(index.layout, index.inheritedLayout), ...hasCopyOfIndex(root) ? ['index-copy' as const] : []]
  for (const name of files) if (name.endsWith('.tmp')) removeFile(root, name, log)
  const judged = unlisted.filter((sha256) => !inherited.has(sha256))
  let others: ReadonlySet<string> = new Set()
  if (doubts.length === 0 && judged.length > 0) {
    const records = recordsDoubt(named)
    if (records.doubt) doubts.push('records')
    others = records.hashes
  }
  let left = unlisted.length
  let byDoubt = 0
  for (const sha256 of judged) {
    if (doubts.length > 0) byDoubt += 1
    else if (!others.has(sha256) && removeFile(root, `${sha256}.wasm`, log)) left -= 1
  }
  if (left > 0) log(`[libraries] copies in the folder that the list does not show: ${String(left)}; left only because something is in doubt: ${String(byDoubt)}${doubts.length > 0 ? ` (${doubtWords(doubts)})` : ''}`)
  return { leftInPlace: left, byDoubt, doubts }
}
