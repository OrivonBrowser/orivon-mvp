import { describe, expect, it } from 'vitest'
import { setPinningReader } from '../pinning-hook.js'
import { publishingReading, setPublishingReader } from '../publishing-hook.js'

const KEEPING = { announcing: 'on', keyStorage: 'kept', nodeKeys: 'sealed', plainLeft: false, held: true, roots: 1, names: 0, republishes: { ok: 1, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } } as const
const PINNING = { serviceSet: true, keeps: { asked: 2 }, releases: {}, checks: { pinned: 1 }, setups: { kept: 1 } }
const COUNTS = { relaySet: true, reach: { portOpening: true, mapping: 'mapped' as const, reach: 'direct' as const, reason: 'none' as const, via: 'port' as const, fellBack: 'none' as const }, announces: { ok: 2 }, withdrawals: {}, keys: {}, names: {}, lists: {}, puts: {}, kept: { names: 0, sites: 0 }, verdicts: { ok: 2 }, sheet: { asked: 1 }, keeping: KEEPING, delete: { dropped: 1 } }

describe('the publishing reading of a report', () => {
  it('says nothing was announced and no relay is set until the announcer is installed', () => {
    expect(publishingReading()).toEqual({ relaySet: false, reach: { portOpening: false, mapping: 'off', reach: 'unknown', reason: 'none', via: 'none', fellBack: 'none' }, announces: {}, withdrawals: {}, keys: {}, names: {}, lists: {}, puts: {}, kept: { names: 0, sites: 0 }, verdicts: {}, sheet: {}, keeping: { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } }, delete: {}, pinning: { serviceSet: false, keeps: {}, releases: {}, checks: {}, setups: {} } })
  })

  it('reads what the installed announcer counts, and what the pinning service was asked beside it', () => {
    setPublishingReader(() => COUNTS)
    expect(publishingReading()).toEqual({ ...COUNTS, pinning: { serviceSet: false, keeps: {}, releases: {}, checks: {}, setups: {} } })
    setPinningReader(() => PINNING)
    expect(publishingReading()).toEqual({ ...COUNTS, pinning: PINNING })
  })

  it('is still a report when the reader throws', () => {
    setPublishingReader(() => { throw new Error('the announcer is gone') })
    expect(publishingReading().relaySet).toBe(false)
    expect(publishingReading().announces).toEqual({})
  })
})
