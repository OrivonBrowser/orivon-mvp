import { describe, expect, it } from 'vitest'
import { pinningReading, refreshPinningReading, setPinningReader, setPinningRefresh } from '../pinning-hook.js'

const COUNTS = { serviceSet: true, keeps: { asked: 2, funds: 1 }, releases: { released: 1 }, checks: { pinned: 3, queued: 1 } }

describe('the pinning reading of a report', () => {
  it('says no service is set and nothing was asked until the pinning service is installed', () => {
    expect(pinningReading()).toEqual({ serviceSet: false, keeps: {}, releases: {}, checks: {} })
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

  it('waits for what brings the reading up to date, and is still a report when that fails', async () => {
    let served = false
    setPinningRefresh(async () => { served = true })
    await refreshPinningReading()
    expect(served).toBe(true)
    setPinningRefresh(async () => { throw new Error('the service did not answer') })
    await expect(refreshPinningReading()).resolves.toBeUndefined()
  })
})
