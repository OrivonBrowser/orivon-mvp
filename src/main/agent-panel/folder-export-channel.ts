// What an agent's panel may ask of the browser: to save the files it holds as a folder. The panel's main frame at the address main opened
// it at is answered, and nothing else; what it sends is checked here and never trusted. Only then is the person's folder picker opened, and
// what is written goes through ./folder-export.ts. The outcomes are tallied for a bug report as counts, never a path. No Electron import: the
// web contents are given as the slice used here.
import type { OrivonAgentPanel } from '../../contracts/index.js'
import { AGENT_PANEL_CHANNEL } from '../channels.js'
import type { PanelContents } from '../integration-host/panel-channel.js'
import { planExport, saveToFolder } from './folder-export.js'
import type { FolderFs } from './folder-export.js'
import { hiddenFiles } from './folder-rules.js'

/** How one save ended, as the panel is told. */
export type ExportResult = Awaited<ReturnType<OrivonAgentPanel['saveFolder']>>
export type ExportOutcome = ExportResult['outcome']

/** How the saves ended, as counts: never a path. */
export type ExportCounts = Readonly<Record<ExportOutcome, number>>

export interface FolderExportDeps {
  /** Asks the person, in the browser's own words, whether a save with these hidden files goes on to the picker. */
  readonly confirmHidden: (paths: readonly string[]) => Promise<boolean>
  /** Asks the person for a folder through the browser's own picker; undefined when they cancel. */
  readonly pick: () => Promise<string | undefined>
  /** Why the folder may not be written into (Orivon's own data, a system folder, the home folder), or null. */
  readonly blocked: (folder: string) => string | null
  readonly fs: FolderFs
  readonly tally: (outcome: ExportOutcome) => void
}

const BUSY = 'A save is already open. Finish it first.'
const NOT_PRESSED = 'Nothing is saved until you press Save as a folder.'

/** What the panel's bridge sends: the files, and whether the person's press that asked for them was still fresh (read in the panel's page, which the bridge's own code reads and the page cannot change). */
export interface SaveRequest {
  readonly files: unknown
  readonly pressed: boolean
}

/** One save as a folder: the press is checked and the files are planned before the person is asked for anything, so a list that cannot be saved never opens the picker. */
export async function exportFiles (request: SaveRequest, deps: FolderExportDeps): Promise<ExportResult> {
  const end = (result: ExportResult): ExportResult => { deps.tally(result.outcome); return result }
  if (!request.pressed) return end({ outcome: 'refused', words: NOT_PRESSED })
  const plan = planExport(request.files)
  if (!plan.ok) return end({ outcome: 'refused', words: plan.words })
  const hidden = hiddenFiles(plan.files.map((file) => file.path))
  if (hidden.length > 0 && !await deps.confirmHidden(hidden).catch(() => false)) return end({ outcome: 'cancelled' })
  let folder: string | undefined
  try {
    folder = await deps.pick()
  } catch {
    return end({ outcome: 'failed', words: 'The folder picker could not be opened.' })
  }
  if (folder === undefined) return end({ outcome: 'cancelled' })
  const reason = deps.blocked(folder)
  if (reason !== null) return end({ outcome: 'refused', words: `That folder cannot be used: ${reason}. Pick another.` })
  const saved = await saveToFolder(folder, plan.files, deps.fs)
  return end(saved.ok ? { outcome: 'saved', files: saved.written } : { outcome: saved.outcome, words: saved.words })
}

/** Registers the answer on `contents`, for the panel opened at `url`. One save at a time: a second press while the picker is open is refused. */
export function answerFolderExport (contents: PanelContents, url: string, save: (request: SaveRequest) => Promise<ExportResult>): void {
  let open = false
  contents.ipc.handle(AGENT_PANEL_CHANNEL, async (event, message) => {
    const frame = contents.mainFrame()
    if (frame === null || event.senderFrame !== frame || frame.url !== url) return undefined
    if (typeof message !== 'object' || message === null || (message as { type?: unknown }).type !== 'save-folder') return undefined
    if (open) return { outcome: 'refused', words: BUSY } satisfies ExportResult
    open = true
    try {
      const { files, pressed } = message as { files?: unknown, pressed?: unknown }
      return await save({ files, pressed: pressed === true })
    } finally {
      open = false
    }
  })
}

/** How many saves ended each way since the browser started. */
export function createExportTally (): { readonly add: (outcome: ExportOutcome) => void, readonly counts: () => ExportCounts } {
  const held: Record<ExportOutcome, number> = { saved: 0, cancelled: 0, refused: 0, failed: 0 }
  return {
    add: (outcome) => { if (Object.hasOwn(held, outcome)) held[outcome] += 1 },
    counts: () => ({ saved: held.saved, cancelled: held.cancelled, refused: held.refused, failed: held.failed })
  }
}
