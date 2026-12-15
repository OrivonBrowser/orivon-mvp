// How a report counts the pins of the installed apps: how many follow the latest version their address's source found, and how many are fixed to the content's own hash. A pin that names no content
// of its own (a website with no name to check) is neither. Counts only: an origin, an address, a content id or a version has no place in a report. A pin that cannot be read is not counted, and a
// report that cannot read any is still a report.
import type { PinRecord } from '../../broker/policy/pin.js'

/** The pins of the installed apps by what their content address says: followed to the latest version their source found, or fixed to the content's own hash. */
export interface PinCounts {
  readonly followed: number
  readonly fixed: number
}

/** What a reading needs of a pin: whether it names content, and whether that content was followed. */
type Pin = Pick<PinRecord, 'content'>

const NONE: PinCounts = { followed: 0, fixed: 0 }

/** `pins` counted by the word their content address gives them; a missing pin, and one with no content address, are neither followed nor fixed. */
export function pinCountsOf (pins: ReadonlyArray<Pin | null | undefined>): PinCounts {
  let followed = 0
  let fixed = 0
  for (const pin of pins) {
    if (pin?.content === undefined) continue
    if (pin.content.followed === true) followed += 1
    else fixed += 1
  }
  return { followed, fixed }
}

/**
 * The installed apps' pins as they stand now: each origin's pin is read in its own turn, and one that cannot be read is left out. Never throws.
 * `origins` are the apps the browser holds grants for (one each), `pinFor` reads a pin the way the loader does.
 */
export async function readPinCounts (origins: () => readonly string[], pinFor: ((origin: string) => Promise<Pin | null>) | undefined): Promise<PinCounts> {
  if (pinFor === undefined) return NONE
  try {
    const pins: Array<Pin | null> = []
    for (const origin of origins()) {
      try {
        pins.push(await pinFor(origin))
      } catch {
        pins.push(null)
      }
    }
    return pinCountsOf(pins)
  } catch {
    return NONE
  }
}

const whole = (count: unknown): number => typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0

/** The reading restated count by count: a reader that knows more cannot put it in a report. */
export function pinCountsStated (reading: PinCounts | undefined): PinCounts {
  return { followed: whole(reading?.followed), fixed: whole(reading?.fixed) }
}
