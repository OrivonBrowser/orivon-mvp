// Whether a write fits the workspace: the file's bytes, the number of files, the bytes of all of them, and the names that cannot live side by
// side. Pure over what the workspace holds, so the store and the tests ask the same question.
import { MAX_FILE_BYTES, MAX_WORKSPACE_BYTES, MAX_WORKSPACE_FILES } from './bounds.js'
import { foldKey } from './paths.js'

export interface HeldFile {
  readonly bytes: number
}

export type WriteRefusal = 'file-too-big' | 'not-text' | 'too-many-files' | 'workspace-full' | 'case-clash' | 'file-in-the-way' | 'folder-in-the-way'

export type WritePlan =
  | { readonly ok: true, readonly bytes: number }
  | { readonly ok: false, readonly reason: WriteRefusal, readonly words: string }

const WORDS: Readonly<Record<WriteRefusal, string>> = {
  'file-too-big': `A file may hold at most ${String(MAX_FILE_BYTES / 1024)} KiB. Split it into smaller files.`,
  'not-text': 'A file holds text, and this has a NUL character.',
  'too-many-files': `The workspace holds at most ${String(MAX_WORKSPACE_FILES)} files.`,
  'workspace-full': `The workspace holds at most ${String(MAX_WORKSPACE_BYTES / (1024 * 1024))} MiB in all.`,
  'case-clash': 'Another file has a name that differs from this one only in letter case, which many computers keep as one name.',
  'file-in-the-way': 'A file already has the name of a folder in this path.',
  'folder-in-the-way': 'A folder already has the name of this file.'
}

const refuse = (reason: WriteRefusal): WritePlan => ({ ok: false, reason, words: WORDS[reason] })

const encoder = new TextEncoder()

/** Whether `text` may be written at `path`, given the files held now. A rewrite of a file is counted by its new bytes only. */
export function planWrite (held: ReadonlyMap<string, HeldFile>, path: string, text: string): WritePlan {
  if (text.includes('\u0000')) return refuse('not-text')
  const bytes = encoder.encode(text).length
  if (bytes > MAX_FILE_BYTES) return refuse('file-too-big')
  const key = foldKey(path)
  let total = bytes
  for (const [other, file] of held) {
    const otherKey = foldKey(other)
    if (otherKey === key) {
      if (other !== path) return refuse('case-clash')
      continue
    }
    if (key.startsWith(`${otherKey}/`)) return refuse('file-in-the-way')
    if (otherKey.startsWith(`${key}/`)) return refuse('folder-in-the-way')
    total += file.bytes
  }
  if (!held.has(path) && held.size >= MAX_WORKSPACE_FILES) return refuse('too-many-files')
  if (total > MAX_WORKSPACE_BYTES) return refuse('workspace-full')
  return { ok: true, bytes }
}

export interface NewFile {
  readonly path: string
  readonly text: string
}

export type ReplacePlan =
  | { readonly ok: true, readonly entries: ReadonlyArray<{ readonly path: string, readonly text: string, readonly bytes: number }> }
  | { readonly ok: false, readonly reason: WriteRefusal, readonly words: string, readonly path: string }

/**
 * Whether `files` may take the place of everything held under `folder/` at once: each file is planned on top of what stays and the files planned before
 * it, so the bounds, the names that clash and the file that is in a folder's way are asked of the whole result, and none is written unless all fit.
 */
export function planReplace (held: ReadonlyMap<string, HeldFile>, folder: string, files: readonly NewFile[]): ReplacePlan {
  const next = new Map([...held].filter(([path]) => !path.startsWith(`${folder}/`)))
  const entries = []
  for (const file of files) {
    const plan = planWrite(next, file.path, file.text)
    if (!plan.ok) return { ...plan, path: file.path }
    next.set(file.path, { bytes: plan.bytes })
    entries.push({ path: file.path, text: file.text, bytes: plan.bytes })
  }
  return { ok: true, entries }
}
