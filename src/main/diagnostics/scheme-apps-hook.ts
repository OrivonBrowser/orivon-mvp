// How a report reads for how many link schemes Orivon is the computer's app, without importing the os folder: `src/main/os/scheme-app-runner.ts` fills the
// reader once, when the internal pages start. Before that, and in a unit test, it is none. A count only: a scheme, a program or a site has no place in a report.

let reader: () => Promise<number> = async () => 0

export function setSchemeAppsReader (next: typeof reader): void {
  reader = next
}

const whole = (count: unknown): number => typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0

/** The count as of now, for the `browser` block of a report. It never throws: a report that cannot read it is still a report. */
export async function schemeAppsReading (): Promise<number> {
  try {
    return whole(await reader())
  } catch {
    return 0
  }
}

/** The reading restated: a reader that knows more cannot put it in a report. */
export const schemeAppsStated = whole
