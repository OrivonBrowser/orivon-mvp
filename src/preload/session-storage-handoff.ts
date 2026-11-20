// The page side of carrying a tab's sessionStorage from one view to another of the same origin (src/main/shell/session-storage-handoff.ts).
// Two jobs, both in the top frame's isolated world, which reads and writes the same storage the page does:
//   - answers main's read with every key and value sessionStorage holds, and with what it held when the document began;
//   - in a view built to receive a snapshot, takes it from main as the document starts and writes it, before any script of the page runs.
// Nothing is exposed to the page.
import { ipcRenderer } from 'electron'
import { inMainFrame } from './frame.js'

/** The channels and the flag of src/main/shell/session-storage-handoff.ts (a unit test keeps the names equal). */
export const SESSION_STORAGE_READ_CHANNEL = 'orivon-session-storage:read'
export const SESSION_STORAGE_REPORT_CHANNEL = 'orivon-session-storage:report'
export const SESSION_STORAGE_TAKE_CHANNEL = 'orivon-session-storage:take'
export const SESSION_STORAGE_CARRY_FLAG = '--orivon-session-storage-carry'
/** What main takes of a storage (session-storage-snapshot.ts holds the same number): a larger one is not copied when the document begins. */
const SESSION_STORAGE_LIMIT_CHARS = 5 * 1024 * 1024

/** Every key and value, or none when there are more than `limit` characters of them. */
function readEntries (limit = Infinity): Array<[string, string]> {
  const entries: Array<[string, string]> = []
  let chars = 0
  try {
    for (let index = 0; index < sessionStorage.length; index++) {
      const key = sessionStorage.key(index)
      const value = key === null ? null : sessionStorage.getItem(key)
      if (key === null || value === null) continue
      chars += key.length + value.length
      if (chars > limit) return []
      entries.push([key, value])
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
  // Copied before any script of the page runs, after what a swap carried in: a page that is run again finds what it found.
  const atStart = readEntries(SESSION_STORAGE_LIMIT_CHARS)
  ipcRenderer.on(SESSION_STORAGE_READ_CHANNEL, (_event, id: unknown) => {
    ipcRenderer.send(SESSION_STORAGE_REPORT_CHANNEL, { id, entries: readEntries(), atStart })
  })
}
