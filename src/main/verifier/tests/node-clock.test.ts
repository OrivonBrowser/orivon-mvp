import { describe, expect, it } from 'vitest'
import { lendNodeClock, nodeClockLead, onNodeClockLead } from '../node-clock.js'

const DAY = 24 * 60 * 60_000
const synced = { state: 'synced', block: 1, at: 0 } as const

describe('the lead lent to the nodes\' wall clocks', () => {
  it('is the checkpoint fetch\'s three-operator lead until the light client syncs, then only a three-operator one of its own', () => {
    const told: number[] = []
    const stop = onNodeClockLead(() => told.push(nodeClockLead()))

    lendNodeClock({ state: 'starting' }, 2 * DAY)
    lendNodeClock({ ...synced, clockLeadMs: -3 * DAY, clockLeadBroad: true }, 2 * DAY)
    // Catching up again changes nothing.
    lendNodeClock({ state: 'starting' }, 2 * DAY)
    // A lead two servers gave alone never reaches the nodes, whatever the fetch said before.
    lendNodeClock({ ...synced, clockLeadMs: DAY }, 2 * DAY)
    lendNodeClock({ state: 'off' }, 0)

    expect(told).toEqual([2 * DAY, -3 * DAY, 0])
    stop()
  })
})
