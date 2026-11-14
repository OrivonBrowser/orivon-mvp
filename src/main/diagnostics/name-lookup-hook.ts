// How a report reads how the browser's lookups of a name ended, without importing the standards folder: src/main/standards/ fills the reader once, when
// the providers are installed. A lookup is one of a name's records or of the account it is paid to. Before that, and in a unit test, nothing was looked up.
// Counts only: a name, a record, an account or a gateway has no place in a report.

/** `refusedOffchain`: the name is answered off the chain and the lookup follows no offchain gateway (an AI agent's does not). `failed`: every other way a lookup did not answer. */
export const NAME_LOOKUP_ENDINGS = ['answered', 'refusedOffchain', 'failed'] as const

export type NameLookupEnding = typeof NAME_LOOKUP_ENDINGS[number]

export type NameLookups = Readonly<Record<NameLookupEnding, number>>

const NONE: NameLookups = Object.fromEntries(NAME_LOOKUP_ENDINGS.map((ending) => [ending, 0])) as NameLookups

let reader: () => NameLookups = () => NONE

export function setNameLookupReader (next: typeof reader): void {
  reader = next
}

/** The lookups' ends as of now, for the `browser` block of a report. It never throws: a report that cannot read them is still a report. */
export function nameLookupReading (): NameLookups {
  try {
    return reader()
  } catch {
    return NONE
  }
}

/** The reading restated ending by ending: a reader that knows more cannot put it in a report. */
export function nameLookupsStated (reading: NameLookups): NameLookups {
  return Object.fromEntries(NAME_LOOKUP_ENDINGS.map((ending) => [ending, reading[ending]])) as NameLookups
}
