// A request leaves room in the bounded text for its signed answer, which carries the inputs signed and the outputs again in the transaction.
import { describe, expect, it } from 'vitest'
import { signedRoom } from '../build.js'

describe('the room kept for a signed answer', () => {
  it('counts every input and every output, the output at twice its bytes in hex', () => {
    const script = new Uint8Array(83)
    expect(signedRoom(2, [])).toBeGreaterThanOrEqual(1200)
    expect(signedRoom(2, [{ script }, { script }]) - signedRoom(2, [])).toBe(2 * 2 * (83 + 9))
  })
})
