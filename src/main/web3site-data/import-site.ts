// Importing into a site's data from outside: a plain folder fills the site's files folder and nothing else. Every dependency is a
// parameter; the real ones are built in web3site-data-runner.ts.
import { basename } from 'node:path'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { folderReplaceQuestion } from './import-questions.js'
import type { ImportFolder, ImportWalk } from './import-folder.js'
import type { SwapResult } from './files-swap.js'
import type { SiteBusy } from './site-busy.js'

export type ImportFailure =
  | 'private' | 'open' | 'background' | 'copying' | 'no-files'
  | 'cancelled' | 'too-many' | 'too-large' | 'link' | 'special' | 'name' | 'quota' | 'failed'

export type ImportReply =
  | { readonly ok: true, readonly imported: { readonly files: number, readonly bytes: number }, readonly source: string }
  | { readonly ok: false, readonly reason: ImportFailure, /** The entry that was refused, or the quota in bytes. */ readonly detail?: string | number, /** For `quota`: what the import would have kept. */ readonly size?: number }

/** `C` is whatever says which window asked, handed back to the picker and the question untouched. */
export interface ImportDeps<C> {
  readonly isPrivate: boolean
  readonly busy: (origin: string) => Promise<SiteBusy>
  /** Whether the site declares, holds or already has files: a site that keeps none has nothing to import into. */
  readonly keepsFiles: (origin: string) => Promise<boolean>
  /** The domain as a person reads it. */
  readonly display: (origin: string) => string
  readonly pickFolder: (title: string, caller: C) => Promise<string | undefined>
  readonly walk: (folder: string) => Promise<ImportWalk>
  readonly ask: (spec: QuestionSpec, caller: C) => Promise<QuestionResult>
  /** What the site's manifest lets it keep (`fs.quotaBytes`); undefined for no limit or an unknown manifest. */
  readonly quotaBytes: (origin: string) => Promise<number | undefined>
  readonly replaceFiles: (origin: string, source: string, folder: ImportFolder, quotaBytes: number | undefined) => Promise<SwapResult>
  /** Tells the Settings page the site's numbers moved. */
  readonly changed: () => void
}

/** The busy reasons an import is refused for. */
function busyFailure (busy: SiteBusy): ImportFailure | undefined {
  return busy === null ? undefined : busy
}

/** The importer: one import into a site at a time. */
export function createFolderImporter<C> (deps: ImportDeps<C>): (origin: string, caller: C) => Promise<ImportReply> {
  const running = new Set<string>()
  return async (origin, caller) => {
    if (deps.isPrivate) return { ok: false, reason: 'private' }
    if (running.has(origin)) return { ok: false, reason: 'failed' }
    running.add(origin)
    try {
      return await importFolderOnce(deps, origin, caller)
    } catch (error) {
      console.error('[web3site-data] folder import failed', error)
      return { ok: false, reason: 'failed' }
    } finally {
      running.delete(origin)
    }
  }
}

async function importFolderOnce<C> (deps: ImportDeps<C>, origin: string, caller: C): Promise<ImportReply> {
  const busyNow = busyFailure(await deps.busy(origin))
  if (busyNow !== undefined) return { ok: false, reason: busyNow }
  if (!await deps.keepsFiles(origin)) return { ok: false, reason: 'no-files' }
  const domain = deps.display(origin)

  const source = await deps.pickFolder(`Import a folder into ${domain}`, caller)
  if (source === undefined) return { ok: false, reason: 'cancelled' }
  const walked = await deps.walk(source)
  if (!walked.ok) return 'name' in walked ? { ok: false, reason: walked.reason, detail: walked.name } : { ok: false, reason: walked.reason === 'unreadable' ? 'failed' : walked.reason }

  const quota = await deps.quotaBytes(origin)
  if (quota !== undefined && walked.folder.bytes > quota) return { ok: false, reason: 'quota', detail: quota, size: walked.folder.bytes }

  const name = basename(source)
  const answer = await deps.ask(folderReplaceQuestion(domain, name, walked.folder.files.length, walked.folder.bytes), caller)
  if (answer.response !== 0 || answer.clicked !== true) return { ok: false, reason: 'cancelled' }

  // Time has passed: a tab may have been opened while the person read the question.
  const busyAfter = busyFailure(await deps.busy(origin))
  if (busyAfter !== undefined) return { ok: false, reason: busyAfter }

  const swapped = await deps.replaceFiles(origin, source, walked.folder, quota)
  if (!swapped.ok) return swapped.reason === 'quota' && quota !== undefined ? { ok: false, reason: 'quota', detail: quota, size: swapped.bytes ?? walked.folder.bytes } : { ok: false, reason: 'failed' }
  deps.changed()
  return { ok: true, imported: { files: walked.folder.files.length, bytes: swapped.bytes }, source: name }
}
