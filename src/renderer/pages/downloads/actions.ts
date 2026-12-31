// What a person can do to a download in each state. Pure, so the table is tested without a document.
import type { DownloadEntry } from '../../../main/downloads/download-types.js'

export type ActionId = 'pause' | 'resume' | 'cancel' | 'retry' | 'remove' | 'showInFolder' | 'deleteFile' | 'keep' | 'discard'

export interface RowAction {
  readonly id: ActionId
  readonly label: string
  /** Asks for a second click: it cannot be taken back. */
  readonly confirm?: { readonly label: string }
  /** Drawn as a labelled button instead of an icon: the answer to a file held as dangerous. */
  readonly text?: boolean
}

const PAUSE: RowAction = { id: 'pause', label: 'Pause' }
const RESUME: RowAction = { id: 'resume', label: 'Resume' }
const CANCEL: RowAction = { id: 'cancel', label: 'Cancel' }
const RETRY: RowAction = { id: 'retry', label: 'Retry' }
const REMOVE: RowAction = { id: 'remove', label: 'Remove from list' }
const SHOW: RowAction = { id: 'showInFolder', label: 'Show in folder' }
const KEEP: RowAction = { id: 'keep', label: 'Keep', text: true }
const DISCARD: RowAction = { id: 'discard', label: 'Discard', text: true }
const DELETE: RowAction = { id: 'deleteFile', label: 'Delete file', confirm: { label: 'Click again to delete the file' } }

export function actionsFor (entry: DownloadEntry): readonly RowAction[] {
  switch (entry.state) {
    case 'progressing': return [PAUSE, CANCEL]
    case 'paused': return [RESUME, CANCEL]
    case 'held': return [DISCARD, KEEP]
    case 'completed': return entry.missing === true ? [RETRY, REMOVE] : [SHOW, DELETE, REMOVE]
    case 'cancelled':
    case 'interrupted': return [RETRY, REMOVE]
  }
}

/** Whether the file's name opens it: finished, still there, and not a type that runs code. */
export function opensFile (entry: DownloadEntry): boolean {
  return entry.state === 'completed' && entry.missing !== true && !entry.danger
}

/** Delete and Backspace take a row off the list only when nothing is running in it. */
export function isRemovable (entry: DownloadEntry): boolean {
  return entry.state !== 'progressing' && entry.state !== 'paused' && entry.state !== 'held'
}

/** Space pauses a running download and resumes a paused one; it does nothing to any other. */
export function spaceAction (entry: DownloadEntry): ActionId | null {
  if (entry.state === 'progressing') return 'pause'
  return entry.state === 'paused' ? 'resume' : null
}

/** What the page says when main answers that an action did not happen; null where the row already shows it. */
export function failureText (action: ActionId | 'open' | 'drag', fileName: string): string | null {
  switch (action) {
    case 'open': return `${fileName} could not be opened.`
    case 'drag': return `${fileName} could not be dragged. It may have been moved or deleted.`
    case 'showInFolder': return `${fileName} could not be shown in its folder.`
    case 'deleteFile': return `${fileName} could not be moved to the trash. It is still on this computer.`
    case 'retry': return `${fileName} could not be downloaded again.`
    case 'keep': return `${fileName} could not be kept.`
    default: return null
  }
}
