// A source that names a server to read from, for a record type whose reader reads it from this computer alone: no row of the source would load anything, so install refuses one and an
// installed one says why it does nothing. The reader is the protocol integration that lists a row for the record type: it reads servers only for the record types it declares in `readsEndpoints`.
import type { Integration } from '../../contracts/index.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

/** What a row of such a source says beside its name, and what the refusal to add one says in the same words. */
export const UNREAD_SERVER_WORDS = 'This build reads that content only from the node on this computer, so this server is never asked.'

/** Whether `declaration` names a server for a record type whose reader, among the protocol integrations of `entries`, declares no `readsEndpoints` for it. */
export function serverUnread (declaration: Integration | undefined, entries: readonly IntegrationEntry[]): boolean {
  if (declaration?.type !== 'data-gathering' || declaration.endpoint === undefined) return false
  const readers = entries.flatMap((entry) => entry.declaration?.type === 'protocol' ? [entry.declaration] : [])
  return declaration.records.some((record) => readers.some((reader) => (reader.loadRows ?? []).some((row) => row.record === record) && !(reader.readsEndpoints ?? []).includes(record)))
}
