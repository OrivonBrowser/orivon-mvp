import { describe, expect, it } from 'vitest'
import { AnnounceStats } from '../stats.js'

function stats (relay = true): { stats: AnnounceStats, lines: string[], set: (value: boolean) => void } {
  const lines: string[] = []
  let relaySet = relay
  return { stats: new AnnounceStats((line) => { lines.push(line) }, () => relaySet), lines, set: (value) => { relaySet = value } }
}

describe('what the report says of announcing', () => {
  it('starts at zero for every outcome, so the report always has the same shape', () => {
    const { stats: fresh } = stats()
    const reading = fresh.reading()
    expect(Object.keys(reading.announces)).toEqual(['ok', 'exclude', 'ask-agent', 'dismissed', 'unscanned', 'declined', 'invalid', 'limit', 'unavailable', 'no-relay', 'paused', 'stopped'])
    expect(Object.values(reading.announces).every((count) => count === 0)).toBe(true)
    expect(Object.keys(reading.names)).toEqual(Object.keys(reading.announces))
    expect(reading.relaySet).toBe(true)
  })

  it('counts each outcome under its own word and writes one line without an id', () => {
    const { stats: counted, lines } = stats()
    counted.announced('ok')
    counted.announced('ok')
    counted.announced('no-relay')
    counted.announced('paused')
    counted.withdrew('withdrawn')
    counted.withdrew('not-announced')
    counted.keyed('made')
    counted.named('declined')
    counted.listed('listed')
    counted.verdict('exclude')
    counted.sheetAnswer('remembered')
    const reading = counted.reading()
    expect(reading.announces).toMatchObject({ ok: 2, 'no-relay': 1, paused: 1 })
    expect(reading.withdrawals).toMatchObject({ withdrawn: 1, 'not-announced': 1 })
    expect(reading.keys).toMatchObject({ made: 1 })
    expect(reading.names).toMatchObject({ declined: 1 })
    expect(reading.lists).toMatchObject({ listed: 1 })
    expect(reading.verdicts).toMatchObject({ exclude: 1 })
    expect(reading.sheet).toMatchObject({ remembered: 1 })
    expect(reading.sheet).not.toHaveProperty('given-by-scan')
    expect(lines).toContain('[ipfs-announce] announce: no-relay')
    expect(lines).toContain('[ipfs-announce] announce: paused')
    expect(lines.every((line) => /^\[ipfs-announce\] [a-z]+: [a-z-]+$/.test(line))).toBe(true)
  })

  it('reads whether a relay is set at the time of the reading', () => {
    const { stats: counted, set } = stats(false)
    expect(counted.reading().relaySet).toBe(false)
    set(true)
    expect(counted.reading().relaySet).toBe(true)
  })

  it('hands out a reading that later counts do not change', () => {
    const { stats: counted } = stats()
    const before = counted.reading()
    counted.announced('ok')
    expect(before.announces['ok']).toBe(0)
  })
})
