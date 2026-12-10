import { describe, expect, it } from 'vitest'
import { setPinningReader } from '../pinning-hook.js'
import { publishingReading, setPublishingReader } from '../publishing-hook.js'

const PINNING = { serviceSet: true, releases: { released: 2 } }
const COUNTS = { relaySet: true, reach: { portOpening: true, mapping: 'mapped' as const, via: 'port' as const, fellBack: 'none' as const } }

describe('the publishing reading of a report', () => {
  it('says nothing was announced and no relay is set until publishing is installed', () => {
    expect(publishingReading()).toEqual({ relaySet: false, reach: { portOpening: false, mapping: 'off', via: 'none', fellBack: 'none' }, pinning: { serviceSet: false, releases: {} } })
  })

  it('reads what installed publishing reads, and what the pinning service was asked beside it', () => {
    setPublishingReader(() => COUNTS)
    expect(publishingReading()).toEqual({ ...COUNTS, pinning: { serviceSet: false, releases: {} } })
    setPinningReader(() => PINNING)
    expect(publishingReading()).toEqual({ ...COUNTS, pinning: PINNING })
  })

  it('is still a report when the reader throws', () => {
    setPublishingReader(() => { throw new Error('publishing is gone') })
    expect(publishingReading().relaySet).toBe(false)
    expect(publishingReading().reach).toEqual({ portOpening: false, mapping: 'off', via: 'none', fellBack: 'none' })
  })
})
