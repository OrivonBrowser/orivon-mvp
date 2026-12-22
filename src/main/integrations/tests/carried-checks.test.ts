import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { cameWithBuildOf, carriedChecksOf } from '../carried-checks.js'
import type { ListDescriber } from '../carried-checks.js'

const ORIGIN = 'https://pack.orivon.eth'
const declarations: readonly Integration[] = [
  { type: 'address-list', id: 'one', name: 'One', codes: ['ETH_0_1'] },
  { type: 'crypto', id: 'two', name: 'Two', codes: ['ETH_0_1'] }
]
const describe_: ListDescriber = (id) => id === 'one' ? { kind: 'fixed' } : undefined

describe('what an install takes in place of its test hosts for the build\'s own declarations', () => {
  it('carries the declarations of the packet\'s own origin and no others', () => {
    const carried = cameWithBuildOf(ORIGIN, declarations, describe_)
    expect(carried.has(ORIGIN, 'one')).toBe(true)
    expect(carried.has(ORIGIN, 'two')).toBe(true)
    expect(carried.has(ORIGIN, 'three')).toBe(false)
    expect(carried.has('https://other.example', 'one')).toBe(false)
  })

  it('declares nothing for a packet whose listing declares no description', () => {
    expect(cameWithBuildOf(ORIGIN, declarations, undefined).describe('one', 'ETH_0_1')).toBeUndefined()
  })

  it('hands the checks of one declaration the description the build declares, and nothing to a declaration it does not carry or to an install with none', () => {
    const carried = cameWithBuildOf(ORIGIN, declarations, describe_)
    expect(carriedChecksOf(carried, ORIGIN, 'one')?.describe('one', 'ETH_0_1')).toEqual({ kind: 'fixed' })
    expect(carriedChecksOf(carried, ORIGIN, 'three')).toBeUndefined()
    expect(carriedChecksOf(undefined, ORIGIN, 'one')).toBeUndefined()
  })
})
