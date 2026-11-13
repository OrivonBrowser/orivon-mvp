import { describe, expect, it } from 'vitest'
import { claimsOf, installedClaims } from '../name-call-claims.js'
import { OTHER, REGISTRY, describing, plain, resolverOf } from './name-call-world.js'
import { builtIn, installed, seeded } from './support.js'

const held = plain()
const FIRST = resolverOf([describing(held)], { id: 'first', name: 'First names' })
const SECOND = resolverOf([describing(held, { address: OTHER })], { id: 'second', name: 'Second names' })

describe('the contracts name resolvers claim', () => {
  it('claims each contract a name resolver lists in the name of the integration, and none for any other declaration or none listed', () => {
    expect(claimsOf(FIRST)).toEqual([{ chainId: 1, address: REGISTRY, by: 'First names' }])
    expect(claimsOf(resolverOf(undefined))).toEqual([])
    expect(claimsOf({ type: 'search', id: 'find', name: 'Find', url: 'https://search.example/?q=%s' })).toEqual([])
  })

  it('counts every installed integration once, and none of a built-in', () => {
    const all = seeded(builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY'), installed(FIRST, '.demo'), installed(SECOND, '.demo'))
    expect(installedClaims(all, new Set())).toEqual([
      { chainId: 1, address: REGISTRY, by: 'First names' },
      { chainId: 1, address: OTHER, by: 'Second names' }
    ])
  })

  it('leaves out the integrations a declaration replaces, so a new version does not claim against its own old one', () => {
    const all = seeded(installed(FIRST, '.demo'), installed(SECOND, '.demo'))
    const replaced = all.find((entry) => entry.name === 'First names')?.id ?? ''
    expect(installedClaims(all, new Set([replaced]))).toEqual([{ chainId: 1, address: OTHER, by: 'Second names' }])
  })
})
