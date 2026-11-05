import { describe, expect, it } from 'vitest'
import { loadedUnderOf, parseLoadedUnder, unprovenFirstHop } from '../loaded-under.js'
import type { PointerStep } from '../records.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const named = (provenance: Extract<PointerStep, { step: 'contenthash' }>['provenance']): PointerStep[] => [{ step: 'contenthash', name: 'shop.eth', pointer: { kind: 'ipfs', cid: CID }, provenance }]
const PROVEN = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'helios', proven: true } } as const
const UNPROVEN = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'a-node', provider: 'a node', proven: false } } as const

describe('loadedUnderOf', () => {
  it('reads a load whose bytes were checked as checked, and a plain HTTP server alone as unchecked-http', () => {
    expect(loadedUnderOf({ pointers: named(PROVEN), servedFrom: { source: 'ipfs-node', checks: 'verified' } })).toBe('checked')
    expect(loadedUnderOf({ pointers: named(PROVEN), servedFrom: { source: 'http', checks: 'ddoc' } })).toBe('checked')
    expect(loadedUnderOf({ pointers: named(PROVEN), servedFrom: { source: 'http', checks: 'unprotected' } })).toBe('unchecked-http')
    expect(loadedUnderOf({ pointers: named(PROVEN), servedFrom: { source: 'https', checks: 'unchecked' } })).toBe('unchecked-https')
  })

  it('reads a load that began with a node\'s unproven word as unchecked, over the transport its source used', () => {
    expect(unprovenFirstHop(named(UNPROVEN))).toBe('a node')
    expect(loadedUnderOf({ pointers: named(UNPROVEN), servedFrom: { source: 'ipfs-node', checks: 'verified' } })).toBe('unchecked-https')
    expect(loadedUnderOf({ pointers: named(UNPROVEN), servedFrom: { source: 'http', checks: 'ddoc' } })).toBe('unchecked-http')
  })
})

describe('parseLoadedUnder', () => {
  it('takes the three values and nothing else', () => {
    expect(['checked', 'unchecked-https', 'unchecked-http'].map(parseLoadedUnder)).toEqual(['checked', 'unchecked-https', 'unchecked-http'])
    expect([undefined, '', 'Checked', 'unchecked', 'checked, checked'].map(parseLoadedUnder)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })
})
