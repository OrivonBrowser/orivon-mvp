import { describe, expect, it } from 'vitest'
import { isInstallParams } from '../install-validation.js'

const REQUEST = { address: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', sha256: `sha256:${'a'.repeat(64)}` }

describe('the shape of an install request', () => {
  it('is an address and a hash, with a package id or none', () => {
    expect(isInstallParams({ request: REQUEST })).toBe(true)
    expect(isInstallParams({ request: { ...REQUEST, package: 'com.example.pkg' } })).toBe(true)
  })

  it('is nothing with another key at either level, a prototype key included', () => {
    expect(isInstallParams({ request: REQUEST, extra: true })).toBe(false)
    expect(isInstallParams({ request: { ...REQUEST, extra: true } })).toBe(false)
    expect(isInstallParams(JSON.parse('{"request":{"address":"a","sha256":"b","__proto__":{"x":1}}}'))).toBe(false)
    const symbol = { request: { ...REQUEST, [Symbol('k')]: 1 } }
    expect(isInstallParams(symbol)).toBe(false)
  })

  it('is nothing whose fields are not text of a sensible size', () => {
    for (const request of [{ ...REQUEST, address: 3 }, { ...REQUEST, sha256: null }, { ...REQUEST, package: [] }, { sha256: REQUEST.sha256 }, { address: REQUEST.address }, { ...REQUEST, address: 'a'.repeat(301) }, { ...REQUEST, sha256: 'a'.repeat(81) }, { ...REQUEST, package: 'a'.repeat(254) }]) {
      expect(isInstallParams({ request }), JSON.stringify(request).slice(0, 80)).toBe(false)
    }
  })

  it('is nothing that is not an object holding a request', () => {
    for (const payload of [undefined, null, 4, 'x', [], [REQUEST], { request: undefined }, { request: [REQUEST] }, { request: 'x' }]) {
      expect(isInstallParams(payload), JSON.stringify(payload)).toBe(false)
    }
  })
})
