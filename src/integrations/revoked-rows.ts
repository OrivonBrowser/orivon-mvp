// What a revocation does to the rows of the registry: an installed row the list names is off, and stays off until the list
// no longer names it. Nothing here reads a file or the clock.

import { entriesOf, groupOf } from './registry-model.js'
import type { IntegrationEntry } from './registry-model.js'
import { setState } from './registry-edit.js'
import { isBuiltIn, shippedRow } from './claim-order.js'
import type { IsOwn } from './claim-order.js'
import { subjectOfEntry } from './revocations.js'
import type { RevocationIndex } from './revocations.js'

export const TURNED_OFF_BY_ORIVON = 'Turned off by Orivon'

/** Why Orivon turned the row off, or undefined when the list does not name it. Code compiled into the browser is never named. */
export function revocationReasonOf (index: RevocationIndex, entry: IntegrationEntry): string | undefined {
  const subject = subjectOfEntry(entry)
  return subject === undefined ? undefined : index.reasonFor(subject)
}

/** The words a health card shows beside a revoked row. */
export const turnedOffWords = (reason: string): string => `${TURNED_OFF_BY_ORIVON}: ${reason}`

/** Whether some revoked row is on, idle or asking. The registry refuses a change that leaves one. */
export function leavesRevokedRowRunning (entries: readonly IntegrationEntry[], index: RevocationIndex): boolean {
  return entries.some((entry) => entry.state !== 'off' && revocationReasonOf(index, entry) !== undefined)
}

/**
 * `entries` with every row `isOff` names turned off. A row that was the active one of an exclusive group hands the place to the
 * built-in (or row `own` names) that waits beside it, so a code is never left with nothing behind it. The same array when no row changes.
 */
export function turnOffWhere (entries: readonly IntegrationEntry[], isOff: (entry: IntegrationEntry) => boolean, own: IsOwn = isBuiltIn): readonly IntegrationEntry[] {
  let rows = entries
  for (const entry of entries) {
    if (entry.state === 'off' || !isOff(entry)) continue
    const off = setState(rows, entry, 'off', { enforced: true })
    if (!off.ok) continue
    rows = off.entries
    if (entry.state !== 'on' || groupOf(entry.type, entry.key) !== 'exclusive') continue
    const standby = shippedRow(entriesOf(rows, entry.type, entry.key), own, (member) => member.state === 'idle' && !isOff(member))
    const back = standby === undefined ? undefined : setState(rows, standby, 'on')
    if (back?.ok === true) rows = back.entries
  }
  return rows
}

/** `entries` with every revoked row off (`turnOffWhere`). */
export const turnOffRevoked = (entries: readonly IntegrationEntry[], index: RevocationIndex, own: IsOwn = isBuiltIn): readonly IntegrationEntry[] =>
  turnOffWhere(entries, (entry) => revocationReasonOf(index, entry) !== undefined, own)
