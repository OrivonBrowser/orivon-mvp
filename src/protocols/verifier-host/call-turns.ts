// Who may ask a row, and when. A row answers a few calls at once; they are shared out by profile space, so a page that asks for a great deal holds a share of
// them and never all, and what it asks past its share waits in a queue of its own that is bounded.

import { Slots } from '../resolution/slots.js'

/** How many calls one row has outstanding at once, so a page loading many files at once cannot fill the calls in flight main allows one provider of the code. */
export const CALLS_AT_ONCE = 8
/** How many of those one profile space has at once: two spaces always find room beside a third that asks for everything it may. Provisional until a real protocol needs more. */
export const SPACE_CALLS_AT_ONCE = 4
/** How many calls one profile space has running or waiting for one row; a call past it is refused at once, since waiting behind that many would outlast its own deadline. */
export const SPACE_CALLS_QUEUED = 64

/** The profile space has as many calls running or waiting for the row as it may have. */
export class RowBusy extends Error {
  constructor () {
    super('the row has as many calls from this profile space as it may have')
  }
}

interface Space {
  readonly slots: Slots
  users: number
}

interface Row {
  readonly slots: Slots
  readonly spaces: Map<string, Space>
  users: number
}

export class CallTurns {
  private readonly rows = new Map<string, Row>()

  /** The rows with a call running or waiting: a row with none keeps nothing here. */
  get size (): number {
    return this.rows.size
  }

  /**
   * Runs `task` once `space` has a share free and the row has a call free, in the order the calls came within each. `signal` lets a call that is still
   * waiting give up, with its reason. Throws `RowBusy` when `space` already has `SPACE_CALLS_QUEUED` calls for the row.
   */
  async run<T> (row: string, space: string, task: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const heldRow = this.rows.get(row) ?? { slots: new Slots(CALLS_AT_ONCE), spaces: new Map<string, Space>(), users: 0 }
    const heldSpace = heldRow.spaces.get(space) ?? { slots: new Slots(SPACE_CALLS_AT_ONCE), users: 0 }
    if (heldSpace.users >= SPACE_CALLS_QUEUED) throw new RowBusy()
    this.rows.set(row, heldRow)
    heldRow.spaces.set(space, heldSpace)
    heldRow.users++
    heldSpace.users++
    try {
      return await heldSpace.slots.run(async () => await heldRow.slots.run(task, signal), signal)
    } finally {
      heldSpace.users--
      heldRow.users--
      if (heldSpace.users === 0 && heldRow.spaces.get(space) === heldSpace) heldRow.spaces.delete(space)
      if (heldRow.users === 0 && this.rows.get(row) === heldRow) this.rows.delete(row)
    }
  }
}
