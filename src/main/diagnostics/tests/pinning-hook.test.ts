import { describe, expect, it } from 'vitest'
import { pinningReading, setPinningReader } from '../pinning-hook.js'

const COUNTS = { serviceSet: true, keeps: { asked: 2, funds: 1 }, releases: { released: 1 }, checks: { pinned: 3, queued: 1 }, setups: { kept: 1 } }

describe('the pinning reading of a report', () => {
  it('says no service is set and nothing was asked until the pinning service is installed', () => {
    expect(pinningReading()).toEqual({ serviceSet: false, keeps: {}, releases: {}, checks: {}, setups: {} })
  })

  it('reads what the installed service counts', () => {
    setPinningReader(() => COUNTS)
    expect(pinningReading()).toEqual(COUNTS)
  })

  it('is still a report when the reader throws', () => {
    setPinningReader(() => { throw new Error('the service is gone') })
    expect(pinningReading().serviceSet).toBe(false)
    expect(pinningReading().keeps).toEqual({})
  })
})
