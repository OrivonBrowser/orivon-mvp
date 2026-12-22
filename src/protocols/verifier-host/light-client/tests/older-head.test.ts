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
  const known = async (): Promise<boolean> => true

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

  it.each([['the first server gave', minutes(5), true], ['that is recent', 24_000, false]])('lets go for an update %s', async (_what, age, fromFirst) => {
    const head = new OlderHead(known)
    await head.served(update(minutes(5)), false)
    await head.served(update(age), fromFirst)
    expect(heliosClockHeld()).toBe(false)
  })

  it('does not hold while the light client of another route follows the chain', async () => {
    const held = new OlderHead(known)
    const following = new OlderHead(known)
    await following.served(update(24_000), false)
    await held.served(update(minutes(5)), false)
    expect(heliosClockHeld()).toBe(false)
    vi.setSystemTime(NOW + 91_000)
    await held.served(update(minutes(5)), false)
    expect(heliosClockHeld(held)).toBe(true)
    expect(heliosClockHeld(following)).toBe(false)
    following.release()
    expect(heliosClockHeld(held)).toBe(true)
    await following.served(update(minutes(2)), true)
    expect(heliosClockHeld()).toBe(false)
  })

  it('drops an old answer that was overtaken while the time was asked', async () => {
    let answer: (known: boolean) => void = () => {}
    const head = new OlderHead(async () => await new Promise<boolean>((resolve) => { answer = resolve }))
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
    const head = new OlderHead(async () => false)
    await head.served(update(minutes(5)), false)
    expect(heliosClockHeld()).toBe(false)
  })

  it('judges the age by the chain\'s time, which a clock an hour ahead learns first', async () => {
    const head = new OlderHead(async () => { setHeliosClockLead(-minutes(60)); return true })
    vi.setSystemTime(NOW + minutes(60))
    await head.served(update(24_000), false)
    expect(heliosClockHeld()).toBe(false)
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
