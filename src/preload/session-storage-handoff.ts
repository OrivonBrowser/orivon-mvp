// The page side of carrying a tab's sessionStorage from one view to another of the same origin (src/main/shell/session-storage-handoff.ts).
// Two jobs, both in the top frame's isolated world, which reads and writes the same storage the page does:
//   - answers main's read with every key and value sessionStorage holds;
//   - in a view built to receive a snapshot, takes it from main as the document starts and writes it, before any script of the page runs.
// Nothing is exposed to the page.
import { ipcRenderer } from 'electron'
import { inMainFrame } from './frame.js'

/** The channels and the flag of src/main/shell/session-storage-handoff.ts (a unit test keeps the names equal). */
export const SESSION_STORAGE_READ_CHANNEL = 'orivon-session-storage:read'
export const SESSION_STORAGE_REPORT_CHANNEL = 'orivon-session-storage:report'
export const SESSION_STORAGE_TAKE_CHANNEL = 'orivon-session-storage:take'
export const SESSION_STORAGE_CARRY_FLAG = '--orivon-session-storage-carry'

function readEntries (): Array<[string, string]> {
  const entries: Array<[string, string]> = []
  try {
    for (let index = 0; index < sessionStorage.length; index++) {
      const key = sessionStorage.key(index)
      const value = key === null ? null : sessionStorage.getItem(key)
      if (key !== null && value !== null) entries.push([key, value])
    }
  } catch {
    // An origin with no storage has nothing to carry.
  }
  return entries
}

function writeHeld (held: unknown): void {
  if (!Array.isArray(held)) return
  try {
    for (const pair of held as unknown[]) {
      if (Array.isArray(pair) && typeof pair[0] === 'string' && typeof pair[1] === 'string') sessionStorage.setItem(pair[0], pair[1])
    }
  } catch {
    // Storage that refuses a write leaves the page as it would be without the carry.
  }
}

/** Top frame only: main answers for no other frame. */
export function installSessionStorageHandoff (): void {
  if (!inMainFrame()) return
  if (process.argv.includes(SESSION_STORAGE_CARRY_FLAG)) writeHeld(ipcRenderer.sendSync(SESSION_STORAGE_TAKE_CHANNEL))
  ipcRenderer.on(SESSION_STORAGE_READ_CHANNEL, (_event, id: unknown) => {
    ipcRenderer.send(SESSION_STORAGE_REPORT_CHANNEL, { id, entries: readEntries() })
  })
}
