// `net.listenSecure` and `net.connectSecure` carry a private key, a bundle or a CA list that the broker parses on its own
// thread, so each draws on the control budget in proportion to the bytes of credentials it carries: a stream of maximal
// calls cannot keep the main thread busy at the price of one token each (security-model.md T11d).

import { describe, expect, it } from 'vitest'
import { admitControlCall, controlCost, createControlLimiter } from '../control-limiter.js'
import type { ControlLimiter } from '../control-limiter.js'

const APP = 'https://app.example'
const KIB = 1024

/** A limiter that records what each call asked to spend and admits it. */
function recording (): ControlLimiter & { readonly costs: Array<number | undefined> } {
  const costs: Array<number | undefined> = []
  return { tryConsume: (_origin, cost) => { costs.push(cost); return true }, costs }
}

describe('what a call costs', () => {
  it('is one token for a call that carries no credentials, whatever its method', () => {
    expect(controlCost('net.listenSecure', { port: 0, cert: 'C', key: 'K' })).toBe(1)
    expect(controlCost('net.connectSecure', { host: 'a.example', port: 443 })).toBe(1)
    expect(controlCost('net.connect', { host: 'a.example', port: 443, cert: 'x'.repeat(100 * KIB) })).toBe(1)
    expect(controlCost('fs.readFile', { path: '/a', key: 'x'.repeat(100 * KIB) })).toBe(1)
  })

  it('is one token for the first 4 KiB of credentials, and one more for each 4 KiB beyond', () => {
    const cost = (bytes: number): number => controlCost('net.listenSecure', { port: 0, cert: 'x'.repeat(bytes) })

    expect(cost(0)).toBe(1)
    expect(cost(4 * KIB)).toBe(1)
    expect(cost(4 * KIB + 1)).toBe(2)
    expect(cost(8 * KIB)).toBe(2)
    expect(cost(64 * KIB)).toBe(16)
  })

  it('adds up every credential the call carries: cert, key, pfx, passphrase and each ca entry', () => {
    const payload = {
      host: 'a.example',
      port: 443,
      cert: 'x'.repeat(8 * KIB),
      key: 'x'.repeat(8 * KIB),
      pfx: new Uint8Array(8 * KIB),
      passphrase: 'x'.repeat(KIB),
      ca: ['x'.repeat(8 * KIB), 'x'.repeat(8 * KIB - KIB)]
    }

    expect(controlCost('net.connectSecure', payload)).toBe(Math.ceil((8 + 8 + 8 + 1 + 8 + 7) * KIB / (4 * KIB)))
  })

  it('looks at no more ca entries than the call may carry, so a huge array is charged and refused, not read', () => {
    const ca = new Array<string>(10_000_000).fill('x')

    expect(controlCost('net.connectSecure', { host: 'a.example', port: 443, ca })).toBeGreaterThanOrEqual(1)
  })

  it('reads a payload of any shape without throwing', () => {
    for (const payload of [undefined, null, 7, 'text', [], [1, 2], { ca: 7 }, { ca: [1, null, {}] }, { cert: {}, key: [], pfx: 'x' }]) {
      expect(controlCost('net.listenSecure', payload)).toBeGreaterThanOrEqual(1)
    }
  })

  it('never exceeds what the control bucket holds, so no call is unaffordable', () => {
    const huge = 'x'.repeat(50_000_000)

    expect(controlCost('net.connectSecure', { host: 'a.example', port: 443, ca: huge })).toBe(200)
  })
})

describe('admitControlCall charges the cost, on the control budget', () => {
  it('asks for the cost of the payload on the two calls that carry credentials', async () => {
    const limiter = recording()

    await admitControlCall(limiter, APP, 'net.listenSecure', { port: 0, cert: 'x'.repeat(64 * KIB), key: 'x'.repeat(64 * KIB) })
    await admitControlCall(limiter, APP, 'net.connectSecure', { host: 'a.example', port: 443 })
    await admitControlCall(limiter, APP, 'app.grants', undefined)

    expect(limiter.costs).toEqual([32, 1, 1])
  })

  it('lets a few maximal listeners through a full bucket and then refuses until it refills, where one token each let a hundred', async () => {
    let now = 0
    const limiter = createControlLimiter(() => now)
    const maximal = { port: 0, cert: 'x'.repeat(64 * KIB), key: 'x'.repeat(64 * KIB), ca: 'x'.repeat(64 * KIB) }

    let admitted = 0
    while (await admitControlCall(limiter, APP, 'net.listenSecure', maximal)) admitted += 1

    expect(admitted).toBeGreaterThanOrEqual(3)
    expect(admitted).toBeLessThanOrEqual(6)
    now += 1_000
    expect(await admitControlCall(limiter, APP, 'net.listenSecure', maximal), 'a second of refill is 100 tokens: two calls of 48').toBe(true)
  })

  it('does not charge a call that carries no credentials more than before', async () => {
    const limiter = createControlLimiter(() => 0)

    let admitted = 0
    while (await admitControlCall(limiter, APP, 'net.connectSecure', { host: 'a.example', port: 443 })) admitted += 1

    expect(admitted).toBe(200)
  })
})
