import { describe, expect, it } from 'vitest'
import { ASSUMED_DESCRIPTOR_LIMIT, filePoolFrom } from '../file-pool.js'

describe('the pool of files all origins share', () => {
  it('leaves the browser a quarter of the limit, never under 512 nor over 4096', () => {
    expect(filePoolFrom(8192)).toBe(6144)
    expect(filePoolFrom(1_048_576)).toBe(1_044_480)
    expect(filePoolFrom(1024)).toBe(512)
    expect(filePoolFrom(256)).toBe(0)
  })

  it('assumes a small limit when the system says none', () => {
    expect(filePoolFrom()).toBe(filePoolFrom(ASSUMED_DESCRIPTOR_LIMIT))
  })
})
