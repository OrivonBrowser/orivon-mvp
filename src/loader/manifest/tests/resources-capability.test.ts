import { describe, expect, it } from 'vitest'
import { readCapabilities } from '../capabilities.js'

const read = (resources: unknown): unknown => readCapabilities({ resources }, 'capabilities').resources

describe('capabilities.resources', () => {
  it('takes any positive whole number, with no ceiling', () => {
    const declared = { openFiles: 10, programs: 1, threads: 1_000_000, sharedMemoryBytes: Number.MAX_SAFE_INTEGER }
    expect(read(declared)).toEqual(declared)
    expect(read({})).toEqual({})
  })

  it('refuses anything else', () => {
    for (const bad of [0, -1, 1.5, '200000', null, Number.MAX_SAFE_INTEGER + 2, Number.POSITIVE_INFINITY]) {
      expect(() => read({ threads: bad }), String(bad)).toThrow(/threads must be a positive whole number/)
    }
    expect(() => read({ processes: 3 })).toThrow(/unrecognised field/)
    expect(() => read(true)).toThrow(/must be an object/)
  })
})
