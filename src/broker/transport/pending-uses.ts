// The `use.call` requests a page may still withdraw with `use.cancel`: found by the id of their request, under the frame that
// sent them and the origin derived for it, exactly as a pending dial is (./pending-dials.ts, which this reuses). A second
// table, so that a cancel of one kind never reaches a request of the other.

export type { PendingDial as PendingUse, PendingDials as PendingUses } from './pending-dials.js'
export { createPendingDials as createPendingUses } from './pending-dials.js'
