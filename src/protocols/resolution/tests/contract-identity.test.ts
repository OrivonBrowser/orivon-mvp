import { describe, expect, it } from 'vitest'
import { isContractIdentity } from '../contract-identity.js'

const HEX = '0123456789abcdef0123456789abcdef01234567'

describe('isContractIdentity', () => {
  it('accepts what a read of the contract reports, whatever the case the record wrote the address in', () => {
    expect(isContractIdentity(`eip155:1:0x${HEX}@19000000`, `0x${HEX.toUpperCase()}`)).toBe(true)
    expect(isContractIdentity(`eip155:1:0x${HEX}@19000000`, `0x${HEX}`)).toBe(true)
  })

  it('refuses another contract, a report that is not in the form, and another chain', () => {
    const address = `0x${HEX}`
    expect(isContractIdentity(`eip155:1:0x${'cd'.repeat(20)}@19000000`, address)).toBe(false)
    expect(isContractIdentity(`eip155:1:0x${HEX}`, address)).toBe(false)
    expect(isContractIdentity(`eip155:1:${HEX}@1`, address)).toBe(false)
    expect(isContractIdentity(`eip155:10:0x${HEX}@1`, address)).toBe(false)
    expect(isContractIdentity(`ethfs:${HEX}`, address)).toBe(false)
  })
})
