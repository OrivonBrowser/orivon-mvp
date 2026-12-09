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

  it('starts what brings the reading up to date and returns at once, and is still a report when that fails', async () => {
    let served = false
    let release: () => void = () => {}
    setPinningRefresh(async () => { served = true; await new Promise<void>((resolve) => { release = resolve }) })
    refreshPinningReading()
    expect(served).toBe(true)
    release()
    setPinningRefresh(async () => { throw new Error('the service did not answer') })
    expect(() => { refreshPinningReading() }).not.toThrow()
    setPinningRefresh(() => { throw new Error('the service did not answer') })
    expect(() => { refreshPinningReading() }).not.toThrow()
    await new Promise<void>((resolve) => { setImmediate(resolve) })
  })
})
