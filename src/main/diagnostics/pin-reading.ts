// How a report counts the pins of the installed apps: how many follow the latest version their address's source found, how many are fixed to the content's own hash, and how many installed apps
// a report left unread past its bound. An installed app is one the Apps page lists: a folder under the profile's `apps/` holding a pin, whatever grants it holds. A pin that names no content of its
// own (a website with no name to check) is neither followed nor fixed. Counts only: an origin, an address, a content id or a version has no place in a report. A pin that cannot be read is not
// counted, and a report that cannot read any is still a report.
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import type { PinRecord } from '../../broker/policy/pin.js'

/**
 * The most pins one report reads in full. Each read parses the pin and checks every asset it lists, in its own turn, so a profile with a great many installed apps costs the main process
 * a bounded amount for each report; the apps past the bound are counted in `unread`, never read. Provisional: no profile holds nearly this many installed apps today, and a measured read
 * of a large profile would settle whether it is too high or too low.
 */
export const MAX_PINS_READ = 256

/** The installed apps' pins by what their content address says, and how many apps were left unread past `MAX_PINS_READ`. */
export interface PinCounts {
  /** Pins followed to the latest version their source found. */
  readonly followed: number
  /** Pins fixed to the content's own hash. */
  readonly fixed: number
  /** Installed apps whose pin was not read because the report reads at most `MAX_PINS_READ`: nonzero says the two counts are of the first apps only. */
  readonly unread: number
}

/** What a reading needs of a pin: whether it names content, and whether that content was followed. */
type Pin = Pick<PinRecord, 'content'>

const NONE: PinCounts = { followed: 0, fixed: 0, unread: 0 }

/** `pins` counted by the word their content address gives them, and `unread` as given; a missing pin, and one with no content address, are neither followed nor fixed. */
export function pinCountsOf (pins: ReadonlyArray<Pin | null | undefined>, unread = 0): PinCounts {
  let followed = 0
  let fixed = 0
  for (const pin of pins) {
    if (pin?.content === undefined) continue
    if (pin.content.followed === true) followed += 1
    else fixed += 1
  }
  return { followed, fixed, unread }
}

/**
 * The installed apps' pins as they stand now: `origins` lists them (asynchronously, so no read of this holds up the main process), each of the first `MAX_PINS_READ` is read in its own turn
 * by `pinFor` the way the loader reads a pin, and one that cannot be read is left out. Never throws.
 */
export async function readPinCounts (origins: () => Promise<readonly string[]>, pinFor: ((origin: string) => Promise<Pin | null>) | undefined): Promise<PinCounts> {
  if (pinFor === undefined) return NONE
  try {
    const listed = await origins()
    const pins: Array<Pin | null> = []
    for (const origin of listed.slice(0, MAX_PINS_READ)) {
      try {
        pins.push(await pinFor(origin))
      } catch {
        pins.push(null)
      }
    }
    return pinCountsOf(pins, Math.max(0, listed.length - MAX_PINS_READ))
  } catch {
    return NONE
  }
}

/** The pins of the apps installed in the profile at `userDataPath`: the listing the Apps page uses, so an app that holds no grant is counted, and one a person has not installed is not. */
export async function readInstalledPinCounts (userDataPath: string, pinFor: ((origin: string) => Promise<Pin | null>) | undefined): Promise<PinCounts> {
  return await readPinCounts(async () => await nodeLoaderStorage(userDataPath).listPinnedOrigins(), pinFor)
}

const whole = (count: unknown): number => typeof count === 'number' && Number.isSafeInteger(count) && count > 0 ? count : 0

/** The reading restated count by count: a reader that knows more cannot put it in a report. */
export function pinCountsStated (reading: PinCounts | undefined): PinCounts {
  return { followed: whole(reading?.followed), fixed: whole(reading?.fixed), unread: whole(reading?.unread) }
}
