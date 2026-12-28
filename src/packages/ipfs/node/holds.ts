// The page's own word of whether the node held something it announces or names when it was last asked, kept in the page's storage so that a launch that finds it held starts the node with its port and puts the
// names sites keep again (`page.ts`). The browser of an earlier version kept the same word in the profile; the page takes it once, as the browser offers it (`import-offered.ts`).
import { PUBLISHING_CARRY_VERSION } from '../publishing-file.js'

/** The name of the page's own storage item that says the node held something it announces or names when it was last asked. */
export const HOLDS_KEY = 'node-holds'
const HELD = 'held'

/** Where the word is kept. */
export type HoldsStorage = Pick<Storage, 'getItem' | 'setItem'>

/** Whether the node held something when it was last asked, as this page's storage says. */
export function heldBefore (storage: HoldsStorage): boolean {
  try { return storage.getItem(HOLDS_KEY) === HELD } catch { return false }
}

/** Keeps the word the node's last look found. A storage that cannot take it is left: the next look says it again. */
export function keepHolds (storage: HoldsStorage, holds: boolean): void {
  try { storage.setItem(HOLDS_KEY, holds ? HELD : '') } catch { /* the next look says it again */ }
}

/**
 * Takes the word an earlier version kept in the profile, as the browser offers it (`{ v, held }`); false when it is not that or the storage cannot keep it, which leaves the browser holding it. A page that already has a
 * word of its own (it ran, and the node's last look found something or nothing) keeps it: the earlier word is the older one. A word that held something is the page's own now, and `hold` is told.
 */
export function takeEarlierHolds (text: string, storage: HoldsStorage, hold: (now: boolean) => void): boolean {
  let said: { v?: unknown, held?: unknown }
  try {
    const parsed: unknown = JSON.parse(text)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return false
    said = parsed
  } catch {
    return false
  }
  if (said.v !== PUBLISHING_CARRY_VERSION || typeof said.held !== 'boolean') return false
  try {
    if (storage.getItem(HOLDS_KEY) !== null) return true
    if (said.held) storage.setItem(HOLDS_KEY, HELD)
  } catch {
    return false
  }
  if (said.held) hold(true)
  return true
}
