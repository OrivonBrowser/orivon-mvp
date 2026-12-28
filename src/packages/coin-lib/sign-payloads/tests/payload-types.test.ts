import { describe, expect, it } from 'vitest'
import { PAYLOAD_TYPES, isPayloadType } from '../index.js'

describe('the payload type list', () => {
  it('is the one place a payload type is named, and holds only unique short words', () => {
    expect(new Set(PAYLOAD_TYPES).size).toBe(PAYLOAD_TYPES.length)
    expect(PAYLOAD_TYPES.every((word) => /^[a-z0-9][a-z0-9-]{0,63}$/.test(word))).toBe(true)
    expect(isPayloadType('not-a-type')).toBe(false)
    expect(isPayloadType('constructor')).toBe(false)
  })
})
