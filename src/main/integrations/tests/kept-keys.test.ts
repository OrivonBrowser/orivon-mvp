import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { keepsKeysHere } from '../kept-keys.js'

const account = (held: string): Integration => ({ type: 'account', descriptors: [{ key: { held } }] }) as unknown as Integration

describe('an integration that keeps keys in its own storage', () => {
  it('is an Account with a key held here, and no other', () => {
    expect(keepsKeysHere(account('here'))).toBe(true)
    expect(keepsKeysHere(account('device'))).toBe(false)
    expect(keepsKeysHere(account('elsewhere'))).toBe(false)
    expect(keepsKeysHere({ type: 'search' } as unknown as Integration)).toBe(false)
    expect(keepsKeysHere(undefined)).toBe(false)
  })
})
