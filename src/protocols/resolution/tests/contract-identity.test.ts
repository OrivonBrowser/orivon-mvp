import { describe, expect, it } from 'vitest'
import { isContractIdentity, isContractSpelling, MAINNET_CHAIN } from '../contract-identity.js'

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
    expect(isContractIdentity(`eip155:5:0x${HEX}@1`, address)).toBe(false)
    expect(isContractIdentity(`eip155:333:0x${HEX}@1`, address)).toBe(false)
    expect(isContractIdentity(`ethfs:${HEX}`, address)).toBe(false)
  })
})

describe('isContractSpelling', () => {
  const address = `0x${HEX}`

  it('accepts the contract on Ethereum with no chain, or with it spelled as a record may', () => {
    for (const spelling of [address, `${address}:1`, `${address}:eth`, `${address}:ETH`, address.toUpperCase().replace('0X', '0x')]) expect(isContractSpelling(spelling, address, MAINNET_CHAIN)).toBe(true)
  })

  it('accepts the contract with the label of the chain the record wrote, and no other', () => {
    expect(isContractSpelling(`${address}:es-m`, address, 'es-m')).toBe(true)
    expect(isContractSpelling(`${address}:333`, address, 'es-m')).toBe(true)
    expect(isContractSpelling(address, address, 'es-m')).toBe(false)
    expect(isContractSpelling(`${address}:es-m`, address, MAINNET_CHAIN)).toBe(false)
  })

  it('refuses another contract, and anything that is not an address with a chain', () => {
    for (const spelling of [`0x${'cd'.repeat(20)}`, `${address}/index.html`, `${address}?x=1`, `${address}:`, `${address}:1:2`, 'x.example', HEX, '']) expect(isContractSpelling(spelling, address, MAINNET_CHAIN)).toBe(false)
  })

  it('holds the one chain this build verifies to Ethereum mainnet', () => {
    expect(MAINNET_CHAIN).toBe('eth')
  })
})
