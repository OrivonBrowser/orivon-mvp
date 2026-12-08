// Who may ask a row, and when. A row answers a few calls at once; they are shared out by profile space, so a page that asks for a great deal holds a share of
// them and never all, and what it asks past its share waits in a queue of its own that is bounded.

import { Slots } from '../resolution/slots.js'
import type { SlotClaim } from '../resolution/slots.js'

/** How many calls one row has outstanding at once, so a page loading many files at once cannot fill the calls in flight main allows one provider of the code. */
export const CALLS_AT_ONCE = 8
/**
 * How many of those one profile space has at once. A page reads its files over the six connections Chromium keeps to one host, so six is what a page has asked for at once: with fewer, a file the page
 * waits on is not asked of the row while other files, slow ones among them, hold every call, and the page waits behind files it has no use for yet. A space that asks for everything it may still leaves
 * the row two calls for another. Main refuses a call past the same number of one profile space's open to one provider (`MAX_PARTITION_PROTOCOL_CALLS`), so the two move together. Provisional: a protocol that reads more than a chunk a request would settle it.
 */
export const SPACE_CALLS_AT_ONCE = 6
/**
 * How many calls only being kept for later (a first visit's own copy of the app a page is loading) one profile space has at once while a call something waits on is queued or running in it: a call in flight
 * cannot be slowed by what comes after it, and one of these asks the row for a chunk of a large file that the row fetches in parallel inside, so more than one at a time takes the connections the page's own files need.
 * With no call something waits on in the space, they have its whole share.
 */
export const SPACE_LATER_CALLS_AT_ONCE = 1
/**
 * The most a read only being kept for later asks of the row while a call something waits on is queued or running in its profile space: a quarter of the longest a read may ask. A row fetches the pieces of one
 * call in parallel, whatever the call is for, so a long read from behind takes as many of its connections as the page's own calls need; a short one takes a quarter as many, and the page's calls are asked in
 * between. Asked the full length again once nothing waited on is queued or running in the space. Provisional: a row told that a call is for later could choose its own pace, which would settle the number.
 */
export const BEHIND_READ_BYTES = 256 * 1024
/** How many calls one profile space has running or waiting for one row; a call past it is refused at once, since waiting behind that many would outlast its own deadline. */
export const SPACE_CALLS_QUEUED = 64

/** The profile space has as many calls running or waiting for the row as it may have. */
export class RowBusy extends Error {
  constructor () {
    super('the row has as many calls from this profile space as it may have')
  }
}

/** What a call is told when its turn comes. */
export interface Turn {
  /**
   * The call is only being kept for later and a call something waits on is queued or running in its profile space (a page of it is reading): it asks the row for no more than `BEHIND_READ_BYTES`.
   * Judged when the turn comes, from the claim as it reads then, so a call a page joined while it waited asks for all it was made for.
   */
  readonly givesWay: boolean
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
   * Runs `task` once `space` has a share free and the row has a call free, in the order the calls came within each; it is told whether it gives way (`Turn`). `signal` lets a call that is still
   * waiting give up, with its reason. `claim` marks a call only being kept for later (a first visit's own copy of the app the page is loading): a call
   * something waits on is let in before it, in the space's share and in the row's, and it still gets one turn in `FRONT_TURNS + 1` while both wait; while one such call waits for the
   * space's share, no more than `SPACE_LATER_CALLS_AT_ONCE` of them run at once in the space.
   * Throws `RowBusy` when `space` already has `SPACE_CALLS_QUEUED` calls for the row.
   */
  async run<T> (row: string, space: string, task: (turn: Turn) => Promise<T>, signal?: AbortSignal, claim?: SlotClaim): Promise<T> {
    const heldRow = this.rows.get(row) ?? { slots: new Slots(CALLS_AT_ONCE), spaces: new Map<string, Space>(), users: 0 }
    const heldSpace = heldRow.spaces.get(space) ?? { slots: new Slots(SPACE_CALLS_AT_ONCE, SPACE_LATER_CALLS_AT_ONCE), users: 0 }
    if (heldSpace.users >= SPACE_CALLS_QUEUED) throw new RowBusy()
    this.rows.set(row, heldRow)
    heldRow.spaces.set(space, heldSpace)
    heldRow.users++
    heldSpace.users++
    try {
      return await heldSpace.slots.run(async () => await heldRow.slots.run(async () => await task({ givesWay: claim?.behind === true && heldSpace.slots.frontBusy }), signal, claim), signal, claim)
    } finally {
      heldSpace.users--
      heldRow.users--
      if (heldSpace.users === 0 && heldRow.spaces.get(space) === heldSpace) heldRow.spaces.delete(space)
      if (heldRow.users === 0 && this.rows.get(row) === heldRow) this.rows.delete(row)
    }
  }
}
