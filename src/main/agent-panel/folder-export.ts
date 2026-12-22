// Saving the agent's workspace as a folder on the person's computer: the files the panel hands over are checked again, here, as if the panel
// were not to be trusted, and then written only inside the folder the person picked. Nothing is overwritten and a link is never followed. A save
// that stops part-way removes what it wrote. Pure over an injected file system, so the tests make every refusal happen.
import * as nodePath from 'node:path'
import { checkPath } from '../../packages/agent/integration/workspace/paths.js'
import { planWrite } from '../../packages/agent/integration/workspace/plan.js'
import type { HeldFile } from '../../packages/agent/integration/workspace/plan.js'
import { MAX_WORKSPACE_FILES } from '../../packages/agent/integration/workspace/bounds.js'
import type { ExportFile } from '../../packages/agent/integration/protocol.js'

export type ExportPlan =
  | { readonly ok: true, readonly files: readonly ExportFile[] }
  | { readonly ok: false, readonly words: string }

const refuse = (words: string): ExportPlan => ({ ok: false, words })

/**
 * The files to write, or the words for why none are: a list of at most the workspace's file count, each with a path exactly as the workspace
 * writes it and text within the workspace's bounds. The paths go through the rules the workspace keeps, so a path the agent could not have
 * written is not one that is written here.
 */
export function planExport (input: unknown): ExportPlan {
  if (!Array.isArray(input)) return refuse('The files to save were not a list.')
  if (input.length === 0) return refuse('The workspace holds no files to save.')
  if (input.length > MAX_WORKSPACE_FILES) return refuse(`The workspace holds at most ${String(MAX_WORKSPACE_FILES)} files, and more were sent.`)
  const held = new Map<string, HeldFile>()
  const files: ExportFile[] = []
  for (const each of input as unknown[]) {
    const { path, text } = (typeof each === 'object' && each !== null ? each : {}) as Record<string, unknown>
    if (typeof path !== 'string' || typeof text !== 'string') return refuse('A file to save had no name or no text.')
    const checked = checkPath(path)
    if (!checked.ok) return refuse(`A file has a name that is not saved to a folder. ${checked.words}`)
    if (checked.path !== path) return refuse('A file has a name that is not written the way the workspace writes names.')
    if (held.has(path)) return refuse('Two files have the same name.')
    const planned = planWrite(held, path, text)
    if (!planned.ok) return refuse(planned.words)
    held.set(path, { bytes: planned.bytes })
    files.push({ path, text })
  }
  return { ok: true, files }
}

/** What an entry of the folder is, or null when nothing is there. A link is a link, whatever it points to. */
export type EntryKind = 'file' | 'directory' | 'link' | 'other'

/** The file system the save works on. `writeNew` fails when anything, a link included, is already at the path. */
export interface FolderFs {
  readonly kindOf: (path: string) => Promise<EntryKind | null>
  readonly realpath: (path: string) => Promise<string>
  readonly makeDirectory: (path: string) => Promise<void>
  readonly writeNew: (path: string, text: string) => Promise<void>
  readonly removeFile: (path: string) => Promise<void>
  /** Removes an empty directory; fails when it is not empty. */
  readonly removeDirectory: (path: string) => Promise<void>
}

export type SaveResult =
  | { readonly ok: true, readonly written: number }
  | { readonly ok: false, readonly outcome: 'refused' | 'failed', readonly words: string }

const refused = (words: string): SaveResult => ({ ok: false, outcome: 'refused', words })

/** Whether `target` is strictly inside `folder`, by the path alone. `flavour` is the computer's own unless a test names another. */
export function isInside (folder: string, target: string, flavour: Pick<typeof nodePath, 'relative' | 'isAbsolute' | 'sep'> = nodePath): boolean {
  const from = flavour.relative(folder, target)
  return from !== '' && from !== '..' && !from.startsWith(`..${flavour.sep}`) && !flavour.isAbsolute(from)
}

/** Every directory a file needs, outermost first: `a/b/c.txt` needs `a` and `a/b`. */
function directoriesOf (path: string): string[] {
  const parts = path.split('/').slice(0, -1)
  return parts.map((_part, index) => parts.slice(0, index + 1).join('/'))
}

/**
 * Writes `files` (already planned) into `folder`, which must be a directory that exists or a link to one, and is written where it leads. Every target is checked against the folder again, and
 * against the disk: nothing is overwritten, no link on the way is followed, and every directory made is made at a place that is still inside the
 * folder once links are resolved. Either every file is written or none is.
 */
export async function saveToFolder (folder: string, files: readonly ExportFile[], fs: FolderFs): Promise<SaveResult> {
  let root: string
  try {
    root = await fs.realpath(folder)
    if (await fs.kindOf(root) !== 'directory') return refused('That is not a folder.')
  } catch {
    return refused('That folder could not be opened.')
  }
  const at = (name: string): string => nodePath.join(root, ...name.split('/'))
  const needed = new Set<string>()
  try {
    for (const file of files) {
      if (!isInside(root, at(file.path))) return refused('A file would land outside the folder, so nothing was saved.')
      for (const directory of directoriesOf(file.path)) needed.add(directory)
      const existing = await fs.kindOf(at(file.path))
      if (existing !== null) return refused(`The folder already holds ${existing === 'directory' ? 'a folder' : 'a file'} named ${file.path}. Nothing was saved: pick a folder that does not.`)
    }
    for (const directory of needed) {
      const kind = await fs.kindOf(at(directory))
      if (kind === 'link') return refused(`The folder holds a link named ${directory}, which is not followed. Nothing was saved.`)
      if (kind !== null && kind !== 'directory') return refused(`The folder holds a file named ${directory}, where a folder is needed. Nothing was saved.`)
    }
  } catch {
    return { ok: false, outcome: 'failed', words: 'The folder could not be read. Nothing was saved.' }
  }
  const madeDirectories: string[] = []
  const madeFiles: string[] = []
  try {
    for (const directory of [...needed].sort((first, second) => first.length - second.length)) {
      if (await fs.kindOf(at(directory)) === null) {
        await fs.makeDirectory(at(directory))
        madeDirectories.push(at(directory))
      }
      if (!isInside(root, await fs.realpath(at(directory)))) throw new Error('a link took the place of a folder')
    }
    for (const file of files) {
      await fs.writeNew(at(file.path), file.text)
      madeFiles.push(at(file.path))
    }
    return { ok: true, written: files.length }
  } catch {
    for (const made of madeFiles.reverse()) await fs.removeFile(made).catch(() => undefined)
    for (const made of madeDirectories.reverse()) await fs.removeDirectory(made).catch(() => undefined)
    return { ok: false, outcome: 'failed', words: 'Saving stopped part-way, so what was written was removed and nothing was saved.' }
  }
}
