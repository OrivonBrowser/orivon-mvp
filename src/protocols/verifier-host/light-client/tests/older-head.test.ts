import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { heliosClockHeld, installHeliosClock, resetHeliosClock, setHeliosClockLead } from '../clock.js'
import { MAX_HEAD_AGE_MS, OlderHead, finalityTimes } from '../older-head.js'

const GENESIS_MS = 1_606_824_023_000
const NOW = GENESIS_MS + 12_000 * 10_000_000

/** A finality update attesting the block `ageMs` old, signed a slot later. */
const update = (ageMs: number): string => {
  const slot = (NOW - ageMs - GENESIS_MS) / 12_000
  return JSON.stringify({ data: { signature_slot: String(slot + 1), attested_header: { beacon: { slot: String(slot) } }, finality_branch: [] } })
}

/** What a caller in Helios's own chunk reads: the wrapper tells it apart by the frame in the stack. */
const heliosNow = (): number => new Function('return Date.now()\n//# sourceURL=/x/@a16z/helios/index.js')() as number

const minutes = (n: number): number => n * 60_000

beforeEach(() => { vi.useFakeTimers({ now: NOW }); installHeliosClock() })
afterEach(() => { resetHeliosClock(); vi.useRealTimers() })

describe('OlderHead', () => {
  const known = { known: () => true, learn: async () => true }

  it('holds Helios at the moment a fallback\'s old update was signed, and nobody else', async () => {
    const head = new OlderHead(known)
    await head.served(update(minutes(5)), false)
    expect(heliosClockHeld()).toBe(true)
    expect(heliosNow()).toBe(NOW - minutes(5) + 12_000)
    expect(Date.now()).toBe(NOW)
  })

  it('lets go once the block is past the limit, though nothing more is heard', async () => {
    const head = new OlderHead(known)
    await head.served(update(MAX_HEAD_AGE_MS - 36_000), false)
    expect(heliosClockHeld()).toBe(true)
    vi.setSystemTime(NOW + 36_000)
    expect(heliosClockHeld()).toBe(false)
    expect(heliosNow()).toBe(Date.now())
  })

  it('lets go when the fallback stops answering', async () => {
    const head = new OlderHead(known)
    await head.served(update(minutes(2)), false)
    vi.setSystemTime(NOW + 91_000)
    expect(heliosNow()).toBe(Date.now())
  })

  it('refuses a block past the limit, and says how old it is', async () => {
    const head = new OlderHead(known)
    await head.served(update(minutes(20)), false)
    expect(heliosClockHeld()).toBe(false)
    expect(head.refusedMinutes).toBe(20)
  })

  it.each([['old', minutes(5)], ['recent', 24_000]])('lets go for an %s update of the first server', async (_what, age) => {
    const head = new OlderHead(known)
    await head.served(update(minutes(5)), false)
    await head.served(update(age), true)
    expect(heliosClockHeld()).toBe(false)
  })

  it('goes back to the block before a new one while that is asked for, and on to the new one at the next answer', async () => {
    const head = new OlderHead(known)
    await head.served(update(minutes(7)), false)
    await head.served(update(36_000), false)
    // Helios checks the new update by the moment it was signed.
    expect(heliosNow()).toBe(NOW - 24_000)
    head.blockAsked()
    expect(heliosNow()).toBe(NOW - minutes(7) + 12_000)
    await head.served(update(36_000), false)
    expect(heliosNow()).toBe(NOW - 24_000)
  })

  it('does not go back to a block that would pass the limit before the next answer', async () => {
    const head = new OlderHead(known)
    await head.served(update(MAX_HEAD_AGE_MS - 60_000), false)
    await head.served(update(minutes(7)), false)
    head.blockAsked()
    expect(heliosNow()).toBe(NOW - minutes(7) + 12_000)
  })

  it('touches nothing for a block asked for while the first server is followed', async () => {
    const head = new OlderHead(known)
    await head.served(update(minutes(5)), true)
    await head.served(update(24_000), true)
    head.blockAsked()
    expect(heliosClockHeld()).toBe(false)
  })

  it('gives a recent update over at once, by the true time, while the servers have not told it, and asks them', async () => {
    let asked = 0
    const head = new OlderHead({ known: () => false, learn: async () => { asked++; return await new Promise<boolean>(() => {}) } })
    await head.served(update(24_000), false)
    expect(heliosClockHeld()).toBe(false)
    expect(asked).toBe(1)
  })

  it('holds for a recent update as soon as the servers have told the time, not at the next poll', async () => {
    let tell: (known: boolean) => void = () => {}
    const head = new OlderHead({ known: () => false, learn: async () => await new Promise<boolean>((resolve) => { tell = resolve }) })
    await head.served(update(60_000), false)
    expect(heliosClockHeld()).toBe(false)
    tell(true)
    await vi.advanceTimersByTimeAsync(0)
    vi.setSystemTime(NOW + 10_000)
    expect(heliosNow()).toBe(NOW - 60_000 + 12_000)
  })

  it.each([['the first server answered meanwhile', true], ['they cannot tell it', false]])('holds nothing for a recent update when %s', async (_why, told) => {
    let tell: (known: boolean) => void = () => {}
    const head = new OlderHead({ known: () => false, learn: async () => await new Promise<boolean>((resolve) => { tell = resolve }) })
    await head.served(update(60_000), false)
    if (told) await head.served(update(24_000), true)
    tell(told)
    await vi.advanceTimersByTimeAsync(0)
    expect(heliosClockHeld()).toBe(false)
  })

  it('says how old the block read is only once it is older than Helios allows by itself', async () => {
    const head = new OlderHead(known)
    await head.served(update(24_000), false)
    expect(head.minutesAt(NOW - 24_000)).toBeUndefined()
    await head.served(update(24_000), false)
    expect(head.minutesAt(NOW - minutes(5))).toBe(5)
    await head.served(update(24_000), true)
    expect(head.minutesAt(NOW - minutes(5))).toBeUndefined()
  })

  it('does not hold while the light client of another route follows the chain', async () => {
    const held = new OlderHead(known)
    const following = new OlderHead(known)
    await following.served(update(24_000), true)
    await held.served(update(minutes(5)), false)
    expect(heliosClockHeld()).toBe(false)
    vi.setSystemTime(NOW + 91_000)
    await held.served(update(minutes(5)), false)
    expect(heliosClockHeld()).toBe(true)
    following.start()
    expect(heliosClockHeld()).toBe(true)
    following.updates()
    expect(heliosClockHeld()).toBe(false)
    await following.served(update(minutes(2)), true)
    expect(heliosClockHeld()).toBe(false)
  })

  it('holds for two routes that both follow a second server, from the poll after a fresh update on', async () => {
    const direct = new OlderHead(known)
    const tunnel = new OlderHead(known)
    const given = update(24_000)
    await direct.served(given, false)
    await tunnel.served(given, false)
    vi.setSystemTime(NOW + 60_000)
    await direct.served(given, false)
    await tunnel.served(given, false)
    expect(heliosClockHeld()).toBe(true)
  })

  it('keeps the head inside the minute Helios allows between a fresh update and the poll after it', async () => {
    const head = new OlderHead(known)
    const block = NOW - 60_000
    await head.served(update(60_000), false)
    for (const later of [0, 5_000, 12_000, 14_000]) {
      vi.setSystemTime(NOW + later)
      expect(heliosNow() - block).toBeLessThanOrEqual(60_000)
    }
  })

  it('drops an old answer that was overtaken while the time was asked', async () => {
    let answer: (known: boolean) => void = () => {}
    const head = new OlderHead({ known: () => false, learn: async () => await new Promise<boolean>((resolve) => { answer = resolve }) })
    const old = head.served(update(minutes(5)), false)
    await head.served(update(24_000), true)
    answer(true)
    await old
    expect(heliosClockHeld()).toBe(false)
  })

  it('never steps back to an older update while it holds', async () => {
    const head = new OlderHead(known)
    await head.served(update(minutes(5)), false)
    await head.served(update(minutes(9)), false)
    expect(heliosNow()).toBe(NOW - minutes(5) + 12_000)
  })

  it('holds nothing when the servers cannot say what the time is', async () => {
    const head = new OlderHead({ known: () => false, learn: async () => false })
    await head.served(update(minutes(5)), false)
    expect(heliosClockHeld()).toBe(false)
  })

  it('judges the age by the chain\'s time, which a clock an hour ahead learns first', async () => {
    const head = new OlderHead({ known: () => false, learn: async () => { setHeliosClockLead(-minutes(60)); return true } })
    vi.setSystemTime(NOW + minutes(60))
    await head.served(update(24_000), false)
    expect(heliosNow()).toBe(NOW - 24_000 + 12_000)
    expect(head.refusedMinutes).toBeUndefined()
    await head.served(update(minutes(5)), false)
    // Helios still holds the newer head from before.
    expect(heliosNow()).toBe(NOW - 24_000 + 12_000)
  })

  it('takes no time from an update signed long after its block, or in the future', async () => {
    const head = new OlderHead(known)
    await head.served(JSON.stringify({ data: { signature_slot: '10000000', attested_header: { beacon: { slot: '9999000' } }, finality_branch: [] } }), false)
    await head.served(update(-minutes(10)), false)
    expect(heliosClockHeld()).toBe(false)
  })

  it('reads no times from anything but a finality update', () => {
    expect(finalityTimes('{"data":{"signature_slot":"5"}}')).toBeUndefined()
    expect(finalityTimes('not json')).toBeUndefined()
  })
})
