// How a report reads what the browser still owes the hosts integrations run in when it retires what it kept for a site (a Delete, a clear), without importing the integration host folder:
// `src/main/standards/hosted-providers.ts` fills the reader once, when the sender of those retirements is made. Before that, and in a unit test, nothing is owed. Counts only: a host,
// a stamp, a site or a time has no place in a report.

/** What is owed to the hosts: how many hosts have not heard a retirement they were owed (one by one, as the one clear, or an id a Delete ended; a host owed only an id counts as a host), and how many retired spaces are owed to them one by one in all (the ids are not counted). */
export interface ForgetOwedReading {
  readonly hosts: number
  readonly spaces: number
}

const NONE: ForgetOwedReading = { hosts: 0, spaces: 0 }

let reader: () => ForgetOwedReading = () => NONE

export function setForgetOwedReader (next: typeof reader): void {
  reader = next
}

/** What is owed as of now, for the `integrationHosts` block of a report. It never throws: a report that cannot read it is still a report. */
export function forgetOwedReading (): ForgetOwedReading {
  try {
    return reader()
  } catch {
    return NONE
  }
}

const whole = (count: unknown): number => typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0

/** The reading restated count by count: a reader that knows more cannot put it in a report. */
export function forgetOwedStated (reading: ForgetOwedReading | undefined): ForgetOwedReading {
  return { hosts: whole(reading?.hosts), spaces: whole(reading?.spaces) }
}
