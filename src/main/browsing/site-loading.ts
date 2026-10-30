// What the site-info popover offers about where a site loads from: the person's choice for it, whether a second source is
// compared, and the rows that could load it. Pure; the controller reads the store, the order and the evidence and hands them here.

import type { RecordType, SourceChecks } from '../../protocols/resolution/records.js'
import { rowTypeOf } from '../../protocols/resolution/load-order.js'
import type { InstalledRows, LoadRow } from '../../protocols/resolution/load-order.js'
import type { LoadChoice } from '../../protocols/verifier-host/protocol.js'
import type { NameEvidence } from '../verifier/name-evidence.js'

/** One row that could load the site. */
export interface LoadingCandidate {
  readonly row: string
  /** The type of the record the row would load. */
  readonly record: RecordType
  /** What would stand behind the bytes if the row loaded them. */
  readonly checks: SourceChecks
  /** The person's order has the row Off: choosing it loads the site from it for this site only. */
  readonly off: boolean
}

export interface SiteLoading {
  /** The row the person chose for this site, or null when it follows their order. */
  readonly choice: string | null
  readonly crossCheck: boolean
  /** One entry for each row, in the order the walk tries them. */
  readonly candidates: readonly LoadingCandidate[]
  /** What the rows an installed integration brought are called and load, for those among the candidates and the choice; absent when none is. */
  readonly installed?: InstalledRows
}

/**
 * What loading through a row would prove. A row that reads content by its hash is verified; a web server is checked only against
 * a DDOC tree, which the live mount shows by being rooted in one, and otherwise vouches for nothing (and over HTTP, not even the channel).
 */
function checksOf (record: RecordType, treeRooted: boolean): SourceChecks {
  if (record !== 'https' && record !== 'http') return 'verified'
  if (treeRooted) return 'ddoc'
  return record === 'http' ? 'unprotected' : 'unchecked'
}

export function buildSiteLoading (choice: LoadChoice, order: readonly LoadRow[], evidence: NameEvidence, installed: InstalledRows = {}): SiteLoading {
  const treeRooted = evidence.content !== undefined && 'tree' in evidence.content
  const modeOf = (row: string): string | undefined => order.find((listed) => listed.id === row)?.mode
  const seen = new Set<string>()
  const candidates: LoadingCandidate[] = []
  for (const { row, record } of evidence.candidates ?? []) {
    if (seen.has(row)) continue
    seen.add(row)
    candidates.push({ row, record, checks: checksOf(record, treeRooted), off: modeOf(row) === 'off' })
  }
  // The walk lists only the rows it would try: an Ask or Off row that could load a record of the name is still a row to choose for this site.
  const types = new Set<RecordType>([...(evidence.candidates ?? []).map((candidate) => candidate.record), ...(evidence.recordTypes ?? [])])
  for (const { id } of order) {
    const type = rowTypeOf(id, installed)
    if (id === 'owner' || type === undefined || seen.has(id) || !types.has(type)) continue
    seen.add(id)
    candidates.push({ row: id, record: type, checks: checksOf(type, treeRooted), off: modeOf(id) === 'off' })
  }
  const named = Object.fromEntries([...candidates.map((candidate) => candidate.row), ...(choice.from === undefined ? [] : [choice.from])].flatMap((row) => Object.hasOwn(installed, row) ? [[row, installed[row]!]] : []))
  return { choice: choice.from ?? null, crossCheck: choice.crossCheck, candidates, ...(Object.keys(named).length > 0 && { installed: named }) }
}
