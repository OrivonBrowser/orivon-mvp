// The folder of the workspace a tool sends to the browser: which folder it is, whether it fits what the browser takes, and its files, or the CAR the page
// makes of them itself, so the model never writes or reads a byte of it. The tools that keep and publish a folder read it this way, and answer with the
// words they are given.
import type { AgentToolResult } from '@earendil-works/pi-agent-core'
import { carOfFolder } from './folder-car.js'
import { OUTPUT_FOLDER } from '../build/bounds.js'
import { checkPath } from '../workspace/paths.js'
import type { WorkspaceStore } from '../workspace/store.js'
import type { CallCard } from './results.js'

/** What of the workspace a tool reads: the sizes of the files, and one file's text. */
export type FolderSource = Pick<WorkspaceStore, 'files' | 'read'>

export interface FolderLimits {
  /** Files in the folder. */
  readonly files: number
  /** Bytes of the CAR the folder makes. */
  readonly carBytes: number
  /** Blocks of the CAR, for a tool whose browser counts them; none for one that does not. */
  readonly blocks?: number
}

/** How a call ended, before it is turned into the result the loop reads. */
export interface Ended {
  readonly ok: boolean
  readonly words: string
  readonly card: string
  /** The person said no, which the card, the Record and the report read as their no and not as a failure. */
  readonly declined?: true
}

export const answered = (ended: Ended): AgentToolResult<CallCard> =>
  ({ content: [{ type: 'text', text: ended.words }], details: { card: ended.card, ...(ended.declined === true ? { declined: true as const } : {}) }, ...(ended.ok ? {} : { isError: true }) })

export const failed = (words: string, card: string, declined = false): Ended => ({ ok: false, words, card, ...(declined ? { declined: true as const } : {}) })

/** The words of a refusal that depend on what the tool does with the folder. */
export interface FolderWords {
  /** The verb: `keep`. */
  readonly to: string
  /** What was done: `kept`. */
  readonly done: string
  /** What one folder is sent as: `import`. */
  readonly unit: string
  /** The same with its article, for a sentence that opens on it: `an import`. */
  readonly article: string
  /** Said after a refusal for size, to tell the model what to do about it. */
  readonly hint: string
}

export const KEEP_WORDS: FolderWords = { to: 'keep', done: 'kept', unit: 'import', article: 'an import', hint: '' }
export const PUBLISH_WORDS: FolderWords = { to: 'publish', done: 'published', unit: 'upload', article: 'an upload', hint: '' }

/** The most file names a refusal lists. */
const LISTED = 6

export const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`

const MIB = 1024 * 1024

export const sizeWords = (bytes: number): string => bytes % MIB === 0 ? `${String(bytes / MIB)} MiB` : plural(bytes, 'byte')

/** Every folder of the workspace that holds a build output (a folder named `dist`, a site's or the workspace's own), by the files it holds. */
function outputsOf (paths: readonly string[]): string[] {
  const found = new Set<string>()
  for (const path of paths) {
    const names = path.split('/')
    const at = names.indexOf(OUTPUT_FOLDER)
    if (at >= 0 && at < names.length - 1) found.add(names.slice(0, at + 1).join('/'))
  }
  return [...found].sort()
}

const listed = (names: readonly string[]): string => names.length > LISTED ? `${names.slice(0, LISTED).join(', ')} and ${String(names.length - LISTED)} more` : names.join(', ')

/** The folder the tool is to use: the one named, or the one build output there is. */
function folderOf (given: unknown, paths: readonly string[], words: FolderWords): { readonly folder: string } | Ended {
  if (given !== undefined && given !== null && given !== '') {
    const checked = checkPath(typeof given === 'string' ? given.replace(/\/+$/, '') : given)
    return checked.ok ? { folder: checked.path } : failed(checked.words, `not ${words.done}: not a folder of the workspace`)
  }
  const outputs = outputsOf(paths)
  const [only] = outputs
  if (only !== undefined && outputs.length === 1) return { folder: only }
  return outputs.length === 0
    ? failed(`There is no build output to ${words.to}, so name the folder to ${words.to}. Build the site first with build, which writes its ${OUTPUT_FOLDER}/ folder.`, `not ${words.done}: no folder named, none built`)
    : failed(`More than one folder holds a build output (${listed(outputs)}), so name the one to ${words.to}.`, `not ${words.done}: no folder named`)
}

export interface FolderFiles {
  /** The folder, as a path of the workspace. */
  readonly folder: string
  /** The files, by the path inside the folder. */
  readonly files: ReadonlyArray<{ readonly path: string, readonly bytes: Uint8Array }>
  /** Bytes of the files. */
  readonly bytes: number
}

/** The files of the folder `given` names (or of the one build output there is), within `limits`, or the words for why it cannot be sent. */
export async function filesOfWorkspaceFolder (source: FolderSource, given: unknown, limits: FolderLimits, words: FolderWords): Promise<FolderFiles | Ended> {
  const held = await source.files()
  const where = folderOf(given, held.map((file) => file.path), words)
  if ('ok' in where) return where
  const { folder } = where
  const inside = held.filter((file) => file.path.startsWith(`${folder}/`))
  if (inside.length === 0) return failed(`There are no files in "${folder}". Build the site there first, or name the folder that holds it.`, `not ${words.done}: no files there`)
  const bytes = inside.reduce((sum, file) => sum + file.bytes, 0)
  if (inside.length > limits.files) return failed(`"${folder}" holds ${plural(inside.length, 'file')}, and a folder is ${words.done} with at most ${plural(limits.files, 'file')}. Nothing was ${words.done}.${words.hint}`, `not ${words.done}: too many files`)
  if (bytes > limits.carBytes) return failed(`"${folder}" holds ${plural(bytes, 'byte')}, more than the ${sizeWords(limits.carBytes)} one ${words.unit} takes. Nothing was ${words.done}.${words.hint}`, `not ${words.done}: too large`)
  const texts = await Promise.all(inside.map(async (file) => ({ file, text: await source.read(file.path) })))
  if (texts.some((each) => each.text === undefined)) return failed(`A file of the folder changed while it was read. Nothing was ${words.done}; try again.`, `not ${words.done}: the folder changed`)
  return { folder, bytes, files: texts.map(({ file, text }) => ({ path: file.path.slice(folder.length + 1), bytes: new TextEncoder().encode(text) })) }
}

export interface FolderMade {
  /** The folder, as a path of the workspace. */
  readonly folder: string
  readonly files: number
  /** Bytes of the files, before they are a CAR. */
  readonly bytes: number
  /** The root's content id. */
  readonly cid: string
  readonly car: Uint8Array
}

/** The folder `given` names (or the one build output there is) as the CAR the browser takes, or the words for why it cannot be one. */
export async function carOfWorkspaceFolder (source: FolderSource, given: unknown, limits: FolderLimits, words: FolderWords): Promise<FolderMade | Ended> {
  const found = await filesOfWorkspaceFolder(source, given, limits, words)
  if ('ok' in found) return found
  const { folder, bytes } = found
  const made = await carOfFolder([...found.files])
  if (made.car.length > limits.carBytes) return failed(`"${folder}" comes to ${plural(made.car.length, 'byte')} as one ${words.unit}, more than the ${sizeWords(limits.carBytes)} ${words.article} takes. Nothing was ${words.done}.${words.hint}`, `not ${words.done}: too large`)
  if (limits.blocks !== undefined && made.blocks > limits.blocks) return failed(`"${folder}" comes to ${plural(made.blocks, 'block')} as one ${words.unit}, more than the ${String(limits.blocks)} ${words.article} takes. Nothing was ${words.done}.${words.hint}`, `not ${words.done}: too many blocks`)
  return { folder, files: found.files.length, bytes, cid: made.cid, car: made.car }
}
