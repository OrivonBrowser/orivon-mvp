import { describe, expect, it } from 'vitest'
import { shortVersion } from '../version-words.js'

describe('shortVersion', () => {
  it('leaves a version without build metadata alone', () => {
    expect(shortVersion('1.4.0')).toBe('1.4.0')
    expect(shortVersion('1.4.0-beta.2')).toBe('1.4.0-beta.2')
  })

  it('leaves the build part out, which is no part of the order Orivon compares', () => {
    expect(shortVersion('2.0.0+audited')).toBe('2.0.0')
    expect(shortVersion('1.4.0-beta.2+build.7')).toBe('1.4.0-beta.2')
  })

  it('leaves out everything after the first plus', () => {
    expect(shortVersion('1+ · Level 4 judged by Attila+x')).toBe('1')
  })
})
