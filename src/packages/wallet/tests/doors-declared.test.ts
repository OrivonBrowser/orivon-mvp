// The doors the wallet declares, read the way a profile and a preload read them: a member the reader did not know would drop the whole door.
import { describe, expect, it } from 'vitest'
import { checkedDoor, drawnDoor } from '../../../main/wallet/page-doors.js'
import { ETHEREUM_DOOR } from '../integration/doors.js'

describe('the ethereum door', () => {
  it('is read whole, and drawn with what a page reads at once', () => {
    const checked = checkedDoor(ETHEREUM_DOOR, ['ETH_0_1'])
    expect(checked).toEqual(ETHEREUM_DOOR)
    const drawn = drawnDoor({ door: checked!, icon: '', codes: ['ETH_0_1'] })
    expect([drawn.values, drawn.connection, drawn.older, drawn.initialized]).toEqual([ETHEREUM_DOOR.values, ETHEREUM_DOOR.connection, ETHEREUM_DOOR.older, true])
  })
})
