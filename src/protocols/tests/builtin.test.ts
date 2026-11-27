import { describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES, BUILTIN_PROTOCOLS } from '../builtin.js'

describe('the built-in protocols', () => {
  it('serve .eth and .og, each its own top-level domain, and keep every id once', () => {
    expect(BUILTIN_PROTOCOLS.map((p) => p.id)).toEqual(['ens', 'og', 'ipfs', 'swarm', 'ethfs'])
    expect(BUILTIN_PROTOCOLS.flatMap((p) => p.topLevelDomains)).toEqual(['eth', 'og'])
  })
})

describe('a .og name is shown and canonicalised from the descriptors alone', () => {
  it('is its own origin, as a .eth name is', () => {
    expect(BUILTIN_ADDRESSES.servedName('app.linagee.og')).toEqual({ namespace: '.og', name: 'app.linagee.og' })
    expect(BUILTIN_ADDRESSES.nameOrigin('linagee.og')).toBe('https://linagee.og')
  })

  it('opens from an ipfs:// address typed with it, and is shown as its plain origin until a network is learned', () => {
    expect(BUILTIN_ADDRESSES.servedUrl('ipfs://linagee.og/docs')).toBe('https://linagee.og/docs')
    expect(BUILTIN_ADDRESSES.displayUrl('https://linagee.og/docs')).toBe('https://linagee.og/docs')
    expect(BUILTIN_ADDRESSES.loadingScreenFor('https://linagee.og/')?.title).toBe('Loading')
  })
})
