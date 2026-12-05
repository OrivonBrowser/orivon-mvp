import { describe, expect, it } from 'vitest'
import type { Eip1193Provider } from '../../resolution/eth-net-selection.js'
import { heliosOnly } from '../../ens/eth-net-selection.js'
import { ALICE, GRAVEYARD, ORIVONSTACK_OWNER, mainnetRegistries, ownerNode } from '../../ens/tests/owner-chain.js'
import { BUILTIN_ADDRESSES } from '../../builtin.js'
import { HELIOS, ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import { nameOwner } from '../name-owner.js'
import type { NameOwnerSources } from '../name-owner.js'
import { fixtureOwnerOf } from '../fixture-resolver.js'

const chain = { via: 'chain', block: 19_999_999, offchain: false, answeredBy: HELIOS } as const
const request = (name: string): Parameters<typeof nameOwner>[0] => ({ kind: 'name-owner', name })

const provider = ownerNode({ v1: { 'bisq.eth': ALICE } })

function sources (records: readonly NameRecord[] | Error, extra: Partial<NameOwnerSources> = {}): NameOwnerSources {
  return {
    ethNet: heliosOnly(provider),
    registry: { addresses: BUILTIN_ADDRESSES, resolve: async () => { if (records instanceof Error) throw records; return { records, resolver: 'ens' } as never } },
    ...extra
  }
}

describe('a name\'s owner for the shell', () => {
  it('answers the owner and no key for a name whose contenthash is not an IPNS key', async () => {
    const reply = await nameOwner(request('bisq.eth'), sources([{ type: 'contenthash', pointer: { kind: 'ipfs', cid: 'bafy' }, provenance: chain }]))
    expect(reply).toEqual({ ok: true, owner: ALICE, wrapped: false, ipnsKey: null, registry: 'v1', entry: 'bisq.eth', provenance: { by: 'Helios', proven: true, block: 19_999_999 } })
  })

  it('answers the IPNS key the contenthash names', async () => {
    const reply = await nameOwner(request('bisq.eth'), sources([{ type: 'contenthash', pointer: { kind: 'ipns-key', key: 'k51abc' }, provenance: chain }]))
    expect(reply).toMatchObject({ ok: true, ipnsKey: 'k51abc' })
  })

  it('is unproven when the key came from a source that proves nothing', async () => {
    const reply = await nameOwner(request('bisq.eth'), sources([{ type: 'contenthash', pointer: { kind: 'ipns-key', key: 'k51abc' }, provenance: { via: 'fixture' } }]))
    expect(reply).toMatchObject({ ok: true, provenance: { proven: false } })
  })

  it('answers an owner with no key for a name that has no record', async () => {
    const reply = await nameOwner(request('bisq.eth'), sources(new ResolutionError('not-found', 'no record')))
    expect(reply).toMatchObject({ ok: true, owner: ALICE, ipnsKey: null })
  })

  it('fails closed when the records cannot be read or fail their proof', async () => {
    expect(await nameOwner(request('bisq.eth'), sources(new ResolutionError('unavailable', 'down')))).toMatchObject({ ok: false, failure: 'unavailable' })
    expect(await nameOwner(request('bisq.eth'), sources(new ResolutionError('unverifiable', 'lied')))).toMatchObject({ ok: false, failure: 'unverifiable' })
  })

  it('answers the owner of a name that is on ENSv2 only, and of a subname that has no entry of its own, with the key its contenthash names', async () => {
    const ethNet = heliosOnly(ownerNode({ v1: { 'orivonstack.eth': GRAVEYARD }, registries: mainnetRegistries() }))
    const records = [{ type: 'contenthash', pointer: { kind: 'ipns-key', key: 'k51abc' }, provenance: chain }] as const
    const direct = await nameOwner(request('orivonstack.eth'), sources(records, { ethNet }))
    expect(direct).toEqual({ ok: true, owner: ORIVONSTACK_OWNER, wrapped: false, ipnsKey: 'k51abc', registry: 'v2', entry: 'orivonstack.eth', provenance: { by: 'Helios', proven: true, block: 19_999_999 } })
    expect(await nameOwner(request('app.orivonstack.eth'), sources(records, { ethNet }))).toEqual(direct)
  })

  it('has no owner to answer for a name that is on neither registry', async () => {
    const ethNet = heliosOnly(ownerNode({ registries: mainnetRegistries() }))
    expect(await nameOwner(request('nobody.eth'), sources(new ResolutionError('not-found', 'no record'), { ethNet }))).toMatchObject({ ok: false, failure: 'not-found' })
  })

  it('refuses a name that is not a .eth name and one that is far too long', async () => {
    expect(await nameOwner(request('example.com'), sources([]))).toMatchObject({ ok: false, failure: 'refused' })
    expect(await nameOwner(request(`${'a'.repeat(300)}.eth`), sources([]))).toMatchObject({ ok: false, failure: 'refused' })
  })

  it('answers a test build\'s fixture name from the fixture, proven, without asking a chain', async () => {
    const reply = await nameOwner(request('fixture.eth'), sources([], { ethNet: () => [], fixture: () => fixtureOwnerOf({ contenthash: 'ipns://k51fixture', owner: ALICE }) }))
    expect(reply).toEqual({ ok: true, owner: ALICE, wrapped: false, ipnsKey: 'k51fixture', registry: 'v1', entry: 'fixture.eth', provenance: { by: 'fixture', proven: true } })
  })

  it('names a fixture name\'s entry in lower case, as a chain\'s entry is, whatever case the name was asked in', async () => {
    const reply = await nameOwner(request('Fixture.ETH'), sources([], { ethNet: () => [], fixture: () => fixtureOwnerOf({ contenthash: 'ipns://k51fixture', owner: ALICE }) }))
    expect(reply).toMatchObject({ ok: true, owner: ALICE, entry: 'fixture.eth' })
  })

  it('gives a fixture name with no owner the same default owner every time', async () => {
    expect(fixtureOwnerOf('ipfs://bafy')).toEqual(fixtureOwnerOf({ contenthash: 'ipfs://bafy' }))
    expect(fixtureOwnerOf('ipfs://bafy').owner).toMatch(/^0x[0-9a-f]{40}$/)
    expect(() => fixtureOwnerOf({ owner: 'someone' })).toThrow()
  })

  it('reports an Ethereum node that cannot answer as unavailable', async () => {
    const down: Eip1193Provider = { request: async () => { throw new ResolutionError('unavailable', 'the light client is off') } }
    expect(await nameOwner(request('bisq.eth'), sources([], { ethNet: heliosOnly(down) }))).toMatchObject({ ok: false, failure: 'unavailable' })
  })
})
