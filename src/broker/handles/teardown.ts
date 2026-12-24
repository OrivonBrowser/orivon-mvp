// Closing many handles at once: what a withdrawn grant, a revoked pick or an ended session leaves behind. An origin may
// hold a hundred thousand files, and closing them in one turn of the main thread stops the whole browser for seconds.

import type { HandleRecord, OriginTable } from './handle-store.js'
import type { CloseReason, HandleTableFault } from './handle-contracts.js'

/** Idle files closed in one turn of the main loop: a few milliseconds of it. */
export const FILES_PER_TURN = 200

/**
 * Closes `records`. Every one of them is refused to the app from this moment (`HandleRecord.ending`), and every socket
 * and every file with work in flight is closed before this first gives up the thread; the idle files follow, some in
 * each turn. Resolves once all are torn down.
 */
export async function closeAll (table: OriginTable, records: Iterable<HandleRecord>, reason: CloseReason, onFault: (fault: HandleTableFault) => void): Promise<void> {
  const idleFiles: HandleRecord[] = []
  const first: HandleRecord[] = []
  for (const record of records) {
    record.ending = true
    if (record.entry.kind === 'file' && record.operations.size === 0) idleFiles.push(record)
    else first.push(record)
  }

  const closing: Array<Promise<void>> = []
  const close = (record: HandleRecord): void => {
    // Absent means an earlier one's cascade, or the app's own close, already took it.
    if (table.handles.get(record.entry.id) === record) closing.push(table.closeTree(record, reason, onFault))
  }
  first.forEach(close)
  for (let at = 0; at < idleFiles.length; at += FILES_PER_TURN) {
    if (at > 0) await new Promise<void>((resolve) => { setImmediate(resolve) })
    idleFiles.slice(at, at + FILES_PER_TURN).forEach(close)
  }
  await Promise.all(closing)
}

/** `closeAll` for a caller that does not wait for the teardown. `done` runs once it is over. */
export function closeAllSoon (table: OriginTable, records: Iterable<HandleRecord>, reason: CloseReason, onFault: (fault: HandleTableFault) => void, done: () => void): void {
  void closeAll(table, records, reason, onFault).then(done).catch((error: unknown) => { console.error('[broker] closing handles failed:', error) })
}
