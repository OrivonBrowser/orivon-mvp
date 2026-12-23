import { describe, expect, it } from 'vitest'
import { createHeldPorts } from '../held-ports.js'

const ONE = 'https://one.example'
const TWO = 'https://two.example'
const TAKEN = { code: 'limit', platformCode: 'EADDRINUSE' }

function thrown (run: () => unknown): unknown {
  try {
    run()
  } catch (error) {
    return error
  }
  return undefined
}

describe('createHeldPorts', () => {
  it('takes the ports another origin holds out of the ranges, at an edge, in the middle and whole, and never an origin\'s own', () => {
    const held = createHeldPorts()
    for (const port of [5000, 5005, 7000]) held.hold(ONE, port, 'ipv6', 'local')
    const ranges = [{ lo: 5000, hi: 5009 }, { lo: 7000, hi: 7000 }]
    expect(held.free(TWO, ranges)).toEqual([{ lo: 5001, hi: 5004 }, { lo: 5006, hi: 5009 }])
    expect(held.free(ONE, ranges)).toEqual(ranges)
  })

  it('refuses when none is left, and when another origin took the port during the bind, until it is given back', () => {
    const held = createHeldPorts()
    const forget = held.hold(ONE, 5000, 'ipv4', 'local')
    expect(thrown(() => held.free(TWO, [{ lo: 5000, hi: 5000 }]))).toMatchObject(TAKEN)
    expect(thrown(() => held.hold(TWO, 5000, 'ipv6', 'local'))).toMatchObject(TAKEN)
    forget()
    forget()
    expect(held.free(TWO, [{ lo: 5000, hi: 5000 }])).toEqual([{ lo: 5000, hi: 5000 }])
  })

  it('answers the scope of an origin\'s own IPv4 holding, the narrower first, and nothing for IPv6 or another\'s', () => {
    const held = createHeldPorts()
    held.hold(ONE, 5000, 'both', 'network')
    expect(held.ownIpv4(ONE, 5000)).toBe('network')
    const local = held.hold(ONE, 5000, 'ipv4', 'local')
    expect(held.ownIpv4(ONE, 5000)).toBe('local')
    local()
    expect(held.ownIpv4(ONE, 5000)).toBe('network')
    held.hold(ONE, 5001, 'ipv6', 'local')
    expect(held.ownIpv4(ONE, 5001)).toBeUndefined()
    expect(held.ownIpv4(TWO, 5000)).toBeUndefined()
  })
})
