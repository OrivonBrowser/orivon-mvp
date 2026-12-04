// The Ethereum light client's names: the resolver that says why a name cannot be proved, and the fixture seam of a test build.

import { describe, expect, it } from 'vitest'
import { createFixtureResolver, createFixtureSeam } from '../fixture-resolver.js'
import type { HostConfig } from '../protocol.js'
import { fixtureSeamOf, offResolver } from '../protocols.js'
import type { HostDeps } from '../service.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

function config (fixtures?: Record<string, string>): HostConfig {
  return { ...(fixtures === undefined ? {} : { fixtures }) } as unknown as HostConfig
}

function deps (fixturesAllowed: boolean): HostDeps {
  return { fixturesAllowed, post: () => {} } as unknown as HostDeps
}

describe('the resolver that says why a name cannot be proved', () => {
  it('answers `.eth` as `ens`', () => {
    expect(offResolver('why')).toMatchObject({ id: 'ens', title: 'ENS', namespaces: ['.eth'] })
  })
})

describe('the fixture seam of a test build', () => {
  const names = { 'a.eth': `ipfs://${CID}`, 'b.og': `ipfs://${CID}`, 'c.sol': 'ipns://k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s' }

  it('holds the names of its map whatever their namespace, and answers each as a fixture', async () => {
    const seam = fixtureSeamOf(config(names), deps(true))
    expect(['a.eth', 'b.og', 'c.sol', 'd.eth'].map((name) => seam?.holds(name))).toEqual([true, true, true, false])
    expect((await seam?.resolve('c.sol'))?.[0]).toMatchObject({ provenance: { via: 'fixture' }, pointer: { kind: 'ipns-key' } })
    await expect(seam?.resolve('d.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('does not exist in a build that does not allow fixtures, whatever the config maps', () => {
    expect(fixtureSeamOf(config(names), deps(false))).toBeUndefined()
    expect(fixtureSeamOf(config(), deps(true))).toBeUndefined()
  })

  it('refuses a name no group can be asked about, so a typo fails loudly', () => {
    expect(() => createFixtureSeam({ 'a.eth': `ipfs://${CID}`, localhost: `ipfs://${CID}` })).toThrow(/localhost/)
    expect(() => createFixtureSeam({ '203.0.113.5': `ipfs://${CID}` })).toThrow(/203\.0\.113\.5/)
    expect(() => createFixtureSeam({ 'A.ETH': `ipfs://${CID}` })).toThrow(/A\.ETH/)
  })

  it('is held as the resolver of one namespace by a registry stood up without the host\'s chains', async () => {
    const eth = createFixtureResolver(names, '.eth')
    const og = createFixtureResolver(names, '.og')
    expect(eth.namespaces).toEqual(['.eth'])
    expect(og.namespaces).toEqual(['.og'])
    expect((await og.resolve('b.og'))[0]?.provenance).toEqual({ via: 'fixture' })
    await expect(og.resolve('a.eth')).rejects.toMatchObject({ failure: 'unavailable' })
    await expect(eth.resolve('b.og')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('refuses a value that points at nothing it can load', () => {
    expect(() => createFixtureResolver({ 'a.og': 'https://example.com' }, '.og')).toThrow(/a\.og/)
  })
})
