// What an earlier version kept of its built-in Nym tunnel, given to the package's row once: the switch that turned Nym off, and the answer
// that kept it out of private windows. The level of privacy is the listing's carry to the page. No Electron: the settings, the answer and the
// registry are given.

/** The setting an earlier version kept "Let Nym run" under. */
export const EARLIER_SWITCH = 'network.nym.enabled'

/** The row of an earlier version's built-in tunnel, whose saved choice `builtins.json` still holds. */
export const EARLIER_ROW = 'builtin:nym'

export interface CarryRow {
  readonly id: string
  /** The answer to 'Allow in private windows', when one was given. */
  readonly privateWindows?: boolean
}

export interface CarryDeps {
  readonly settings: {
    readonly loaded: () => boolean
    readonly retiredValue: (key: string) => unknown
    readonly dropRetired: (key: string) => void
  }
  /** The package's rows in the registry. */
  readonly rows: () => readonly CarryRow[]
  /** Turns a row off; false when the registry refused. */
  readonly switchOff: (row: CarryRow) => boolean
  /** What the earlier built-in row's saved choice says of private windows. */
  readonly earlierPrivateWindows: () => boolean | undefined
  readonly keepOutOfPrivate: (row: CarryRow) => void
  readonly say: (line: string) => void
}

/**
 * Carries the switch and the answer. The switch leaves the settings file once every row is off, which is what makes it happen once; a row the
 * person turns on later stays on. The answer is given only to a row the person has answered nothing for. Before the settings file is read, or
 * before the package's row is there, nothing is done and the next start tries.
 */
export function carryEarlierNym (deps: CarryDeps): void {
  if (!deps.settings.loaded()) return
  const rows = deps.rows()
  if (rows.length === 0) return
  if (deps.earlierPrivateWindows() === false) {
    for (const row of rows) if (row.privateWindows === undefined) deps.keepOutOfPrivate(row)
  }
  const value = deps.settings.retiredValue(EARLIER_SWITCH)
  if (value === undefined) return
  if (value === false) {
    if (!rows.every((row) => deps.switchOff(row))) return
    deps.say('[nym] the earlier switch was carried: Nym starts off')
  }
  deps.settings.dropRetired(EARLIER_SWITCH)
}
