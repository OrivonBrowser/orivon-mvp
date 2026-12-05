import { describe, expect, it } from 'vitest'
import { BUILTIN_ADDRESSES, BUILTIN_PROTOCOLS } from '../builtin.js'

describe('the built-in protocols', () => {
  it('serve no top-level domain, and keep every id once: `.eth` is the ENS package\'s', () => {
    expect(BUILTIN_PROTOCOLS.map((p) => p.id)).toEqual(['ipfs', 'swarm'])
    expect(BUILTIN_PROTOCOLS.flatMap((p) => p.topLevelDomains)).toEqual([])
    expect(BUILTIN_ADDRESSES.servedName('vitalik.eth')).toBeUndefined()
  })
})

describe('a top-level domain an installed name resolver serves', () => {
  it('is no domain the built-in descriptors know: a name under it is no served name until the name router holds it', () => {
    expect(BUILTIN_ADDRESSES.servedName('app.linagee.og')).toBeUndefined()
  })
})
