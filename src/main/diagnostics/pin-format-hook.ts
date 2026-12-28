// How a report reads where the one-time rewrite of the stored pins stands, without importing the loader: `src/loader/subsystem.ts` fills the reader once, when the loader starts. Before that, and in a unit test, no rewrite has run.
// A state, a count of tries, a closed word for why a try did not finish, counts of files (and, for a try that stopped on records that fit no form, counts by four closed words for the kind of file): an app, an address or a path has no place in a report.

/** `idle`: no rewrite has run in this run. `running`, `done`, `failed`: the last try did not finish, and the next start tries again. */
export const PIN_FORMAT_STATES = ['idle', 'running', 'done', 'failed'] as const

/** Why a try did not finish: `unreadable` (a file could not be read), `unfit` (a content id fits no form of its type), `unwritable` (a file could not be written), `changed` (a file changed under the rewrite), `commit` (a rename failed), `other`. */
export const PIN_FORMAT_REASONS = ['unreadable', 'unfit', 'unwritable', 'changed', 'commit', 'other'] as const

/** Which file a count is of: an installed app's pin, a consent waiting, a pin of the integrations' bundle store, a pin of an earlier tree it keeps. */
export const PIN_FORMAT_KINDS = ['pin', 'pending', 'bundle', 'kept'] as const

/**
 * `rewritten`: the files rewritten in this run. `skipped`: the files this build reads in no schema, left as they are. `unfit`: for a try that stopped as `unfit`, how many files of each kind fit no form.
 * `earlierRead`: the files read in the earlier form in this run, one count for each file however often it was read.
 */
export interface PinFormatReading {
  readonly state: typeof PIN_FORMAT_STATES[number]
  readonly attempts: number
  readonly reason?: typeof PIN_FORMAT_REASONS[number]
  readonly rewritten: number
  readonly skipped: number
  readonly unfit?: Readonly<Partial<Record<typeof PIN_FORMAT_KINDS[number], number>>>
  readonly earlierRead: number
}

const NONE: PinFormatReading = { state: 'idle', attempts: 0, rewritten: 0, skipped: 0, earlierRead: 0 }

let reader: () => PinFormatReading = () => NONE

export function setPinFormatReader (next: typeof reader): void {
  reader = next
}

/** The reading as of now, for the `browser` block of a report. It never throws: a report that cannot read it is still a report. */
export function pinFormatReadingNow (): PinFormatReading {
  try {
    return reader()
  } catch {
    return NONE
  }
}

const whole = (count: unknown): number => typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0

/** The reading restated field by field: a reader that knows more cannot put it in a report. */
export function pinFormatStated (reading: PinFormatReading): PinFormatReading {
  const state = PIN_FORMAT_STATES.find((known) => known === reading.state) ?? 'idle'
  const reason = PIN_FORMAT_REASONS.find((known) => known === reading.reason)
  const unfit = Object.fromEntries(PIN_FORMAT_KINDS.flatMap((kind) => whole(reading.unfit?.[kind]) > 0 ? [[kind, whole(reading.unfit?.[kind])]] : []))
  return { state, attempts: whole(reading.attempts), ...(reason === undefined ? {} : { reason }), rewritten: whole(reading.rewritten), skipped: whole(reading.skipped), ...(Object.keys(unfit).length === 0 ? {} : { unfit }), earlierRead: whole(reading.earlierRead) }
}
