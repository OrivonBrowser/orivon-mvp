import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { cameWithBuildOf, isCarriedByBuild } from '../carried-checks.js'

const ORIGIN = 'https://pack.orivon.eth'
const declarations: readonly Integration[] = [
  { type: 'address-list', id: 'one', name: 'One', codes: ['ETH_0_1'] },
  { type: 'crypto', id: 'two', name: 'Two', codes: ['ETH_0_1'] }
]
describe('what an install takes in place of its test hosts for the build\'s own declarations', () => {
  it('carries the declarations of the packet\'s own origin and no others', () => {
    const carried = cameWithBuildOf(ORIGIN, declarations)
    expect(carried.has(ORIGIN, 'one')).toBe(true)
    expect(carried.has(ORIGIN, 'two')).toBe(true)
    expect(carried.has(ORIGIN, 'three')).toBe(false)
    expect(carried.has('https://other.example', 'one')).toBe(false)
  })

  it('holds a declaration it does not carry, and every one of an install with none, to every check', () => {
    const carried = cameWithBuildOf(ORIGIN, declarations)
    expect(isCarriedByBuild(carried, ORIGIN, 'one')).toBe(true)
    expect(isCarriedByBuild(carried, ORIGIN, 'three')).toBe(false)
    expect(isCarriedByBuild(undefined, ORIGIN, 'one')).toBe(false)
  })
})
