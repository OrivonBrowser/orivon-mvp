import { describe, expect, it } from 'vitest'
import { publishingReading, setPublishingReader } from '../publishing-hook.js'

const KEEPING = { announcing: 'on', keyStorage: 'kept', nodeKeys: 'sealed', plainLeft: false, held: true, roots: 1, names: 0, republishes: { ok: 1, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok' } as const
const COUNTS = { relaySet: true, announces: { ok: 2 }, withdrawals: {}, keys: {}, names: {}, lists: {}, verdicts: { ok: 2 }, sheet: { asked: 1 }, keeping: KEEPING, delete: { dropped: 1 } }

describe('the publishing reading of a report', () => {
  it('says nothing was announced and no relay is set until the announcer is installed', () => {
    expect(publishingReading()).toEqual({ relaySet: false, announces: {}, withdrawals: {}, keys: {}, names: {}, lists: {}, verdicts: {}, sheet: {}, keeping: { announcing: 'on', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 0 }, record: 'ok' }, delete: {} })
  })

  it('reads what the installed announcer counts', () => {
    setPublishingReader(() => COUNTS)
    expect(publishingReading()).toEqual(COUNTS)
  })

  it('is still a report when the reader throws', () => {
    setPublishingReader(() => { throw new Error('the announcer is gone') })
    expect(publishingReading().relaySet).toBe(false)
    expect(publishingReading().announces).toEqual({})
  })
})
