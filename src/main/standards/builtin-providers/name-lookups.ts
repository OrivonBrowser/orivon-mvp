// How the lookups of a name ended, counted for the report: counts only, never a name, a record or an address.

import { NAME_LOOKUP_ENDINGS } from '../../diagnostics/name-lookup-hook.js'
import type { NameLookupEnding, NameLookups } from '../../diagnostics/name-lookup-hook.js'

export type { NameLookupEnding }

/** Notes how a lookup ended; it never throws. */
export type NoteNameLookup = (ending: NameLookupEnding) => void

export function createNameLookupCounts (): { readonly note: NoteNameLookup, readonly read: () => NameLookups } {
  const counts = Object.fromEntries(NAME_LOOKUP_ENDINGS.map((ending) => [ending, 0])) as Record<NameLookupEnding, number>
  return {
    note: (ending) => {
      if (NAME_LOOKUP_ENDINGS.includes(ending)) counts[ending] += 1
    },
    read: () => ({ ...counts })
  }
}
