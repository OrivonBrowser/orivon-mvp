import { describe, expect, it } from 'vitest'
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi, toFunctionSelector } from 'viem'
import type { Address, Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { CANNOT_FIND_RESOLVER, CANNOT_JUDGE_RESOLVER, CANNOT_READ_OWNER, CANNOT_READ_RESOLVER, readContenthash, readManagement, setContenthashCall, V2_RESOLVER_REFUSES_OWNER } from '../manager.js'
import type { ChainRead } from '../manager.js'
import { NAME_WRAPPER } from '../../integration/owner.js'
import { GRAVEYARD, LEGACY, ME, MIRROR, OTHER, PERMISSIONED, PUBLIC_V2, ZERO, chainRead, ethEntries, labelOf } from '../../integration/tests/ens-chain-model.test-helpers.js'
import type { World } from '../../integration/tests/ens-chain-model.test-helpers.js'

const NAME = 'garden.eth'
const NEW_HASH: Hex = '0xe501017200'
const OLD_HASH: Hex = '0xe3010170122000000000000000000000000000000000000000000000000000000000000000'
const nodeAbi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const nameAbi = parseAbi(['function setContenthash(bytes name, bytes hash)'])
const requireAbi = parseAbi(['function requireResolver(bytes name) view returns ((bytes name, uint256 offset, bytes32 node, address resolver, bool extended) info)'])
// DNS form of garden.eth: 6 garden 3 eth 0
const GARDEN_DNS: Hex = '0x0667617264656e0365746800'

interface V1 { owner?: Address, wrapperOwner?: Address, resolver?: Address, approved?: readonly Address[], hash?: Hex }

/** A name still held in ENSv1: ENSv2 has it reserved with the mirror as its resolver, and ENSv1 names its owner and its resolver. */
function heldInV1 (v1: V1 = {}, name = NAME): World {
  const resolver = v1.resolver ?? LEGACY
  return {
    v1: { [name]: { owner: v1.owner ?? ME, resolver } },
    ...(v1.wrapperOwner === undefined ? {} : { wrapper: { [name]: v1.wrapperOwner } }),
    registries: ethEntries({ [labelOf(name)]: { resolver: MIRROR } }),
    resolvers: { [MIRROR]: { kind: 'mirror' }, [LEGACY]: { kind: 'legacy', hashes: { [name]: v1.hash ?? OLD_HASH }, ...(v1.approved === undefined ? {} : { approved: v1.approved }) } }
  }
}

describe('the call that sets a contenthash', () => {
  it('is setContenthash(node, hash) for a resolver that takes the node, with the hash as given', () => {
    const { node, data } = setContenthashCall(NAME, NEW_HASH)
    expect(node).toBe(namehash(NAME))
    expect(decodeFunctionData({ abi: nodeAbi, data }).args).toEqual([namehash(NAME), NEW_HASH])
    expect(data.slice(0, 10)).toBe('0x304e6ade')
    expect(data).toBe(`0x304e6ade${encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes' }], [namehash(NAME), NEW_HASH]).slice(2)}`)
  })

  it('is setContenthash(name, hash) with the DNS-encoded name for a resolver that takes the name', () => {
    const { node, data } = setContenthashCall(NAME, NEW_HASH, 'name')
    expect(node).toBe(namehash(NAME))
    expect(decodeFunctionData({ abi: nameAbi, data }).args).toEqual([GARDEN_DNS, NEW_HASH])
    expect(data.slice(0, 10)).toBe('0xc5d7badd')
  })
})

describe('whether an account may change where a name held in ENSv1 points', () => {
  it('may when it is the owner ENSv1 names, and the resolver accepts the change as it, by the resolver resolution reads', async () => {
    const read = chainRead(heldInV1())
    const result = await readManagement(read, NAME, ME, NEW_HASH)
    expect(result).toEqual({
      kind: 'ok', name: NAME, node: namehash(NAME), resolver: LEGACY, owner: ME, wrapped: false, registry: 'v1', entry: NAME, via: 'owner', setter: 'node', data: setContenthashCall(NAME, NEW_HASH).data,
      mirrored: true, previous: OLD_HASH, proven: true, block: 100
    })
    expect(read.calls.find((call) => call.from !== undefined)).toEqual({ to: LEGACY, from: ME, data: setContenthashCall(NAME, NEW_HASH).data })
  })

  it('may when it owns a wrapped name, the owner being the one the wrapper holds and not the wrapper', async () => {
    const result = await readManagement(chainRead(heldInV1({ owner: NAME_WRAPPER, wrapperOwner: ME })), NAME, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', owner: ME, wrapped: true, via: 'owner' })
  })

  it('is not a manager of a wrapped name because the wrapper is its registry owner', async () => {
    const result = await readManagement(chainRead(heldInV1({ owner: NAME_WRAPPER, wrapperOwner: OTHER })), NAME, NAME_WRAPPER, NEW_HASH)
    expect(result).toEqual({ kind: 'not-manager', owner: OTHER })
  })

  it('may as a manager the owner approved, when the resolver accepts the change from it', async () => {
    expect(await readManagement(chainRead(heldInV1({ owner: OTHER, approved: [ME] })), NAME, ME, NEW_HASH)).toMatchObject({ kind: 'ok', owner: OTHER, via: 'approved' })
    expect(await readManagement(chainRead(heldInV1({ owner: NAME_WRAPPER, wrapperOwner: OTHER, approved: [ME] })), NAME, ME, NEW_HASH)).toMatchObject({ kind: 'ok', owner: OTHER, wrapped: true, via: 'approved' })
  })

  it('is not a manager when the resolver refuses the change from it, or only another account is approved, and names the owner', async () => {
    expect(await readManagement(chainRead(heldInV1({ owner: OTHER })), NAME, ME, NEW_HASH)).toEqual({ kind: 'not-manager', owner: OTHER })
    expect(await readManagement(chainRead(heldInV1({ owner: OTHER, approved: [OTHER] })), NAME, ME, NEW_HASH)).toEqual({ kind: 'not-manager', owner: OTHER })
  })

  it('compares addresses without regard to case', async () => {
    const result = await readManagement(chainRead(heldInV1()), NAME, ME.toUpperCase().replace('0X', '0x') as Address, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', via: 'owner' })
  })

  it('is not a manager of a name nobody owns, even where a resolver would take the change from anyone', async () => {
    expect(await readManagement(chainRead(heldInV1({ owner: ZERO, approved: [ME] })), NAME, ME, NEW_HASH)).toEqual({ kind: 'not-manager', owner: ZERO })
    expect(await readManagement(chainRead(heldInV1({ owner: NAME_WRAPPER, wrapperOwner: ZERO, approved: [ME] })), NAME, ME, NEW_HASH)).toEqual({ kind: 'not-manager', owner: ZERO })
  })

  it('has no resolver to change when the owner is the account and resolution reads none', async () => {
    const bare = heldInV1()
    bare.v1![NAME]!.resolver = ZERO
    expect(await readManagement(chainRead(bare), NAME, ME, NEW_HASH)).toEqual({ kind: 'no-resolver' })
    expect(await readManagement(chainRead(bare), NAME, OTHER, NEW_HASH)).toEqual({ kind: 'not-manager', owner: ME })
  })

  it('is not judged when the owner is the account and its resolver rejects the change, with the words', async () => {
    const world = { ...heldInV1(), interfere: ({ fn }: { fn: string }) => (fn === '0x304e6ade' ? 'revert' as const : undefined) }
    expect(await readManagement(chainRead(world), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_JUDGE_RESOLVER })
  })

  it('is not judged when the resolver does not give the contenthash it holds, because the sheet could not show what is replaced', async () => {
    for (const how of ['revert', 'empty'] as const) {
      const world = { ...heldInV1(), interfere: ({ fn }: { fn: string }) => (fn === 'contenthash' ? how : undefined) }
      expect(await readManagement(chainRead(world), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_READ_RESOLVER })
    }
  })

  it('reads an empty contenthash as no value, which is a name that points nowhere yet', async () => {
    expect(await readManagement(chainRead(heldInV1({ hash: '0x' })), NAME, ME, NEW_HASH)).toMatchObject({ kind: 'ok', previous: '0x' })
  })

  it('is not judged when the registry or the wrapper does not answer with data', async () => {
    for (const how of ['revert', 'lookup'] as const) {
      const world = { ...heldInV1(), interfere: ({ fn }: { fn: string }) => (fn === 'owner' ? how : undefined) }
      expect(await readManagement(chainRead(world), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_READ_OWNER })
    }
    const wrapped = { ...heldInV1({ owner: NAME_WRAPPER, wrapperOwner: ME }), interfere: ({ fn }: { fn: string }) => (fn === 'ownerOf' ? 'revert' as const : undefined) }
    expect(await readManagement(chainRead(wrapped), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_READ_OWNER })
  })

  it('is not judged when resolution cannot say which resolver reads the name, or its composite resolver points back', async () => {
    const lookup = { ...heldInV1(), interfere: ({ fn }: { fn: string }) => (fn === 'requireResolver' ? 'lookup' as const : undefined) }
    expect(await readManagement(chainRead(lookup), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_FIND_RESOLVER })
    const loop = heldInV1({ resolver: MIRROR })
    expect(await readManagement(chainRead(loop), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_FIND_RESOLVER })
  })

  it('is not judged when a composite resolver does not say whether it can be asked, or sends the name offchain', async () => {
    const claims = { ...heldInV1(), interfere: ({ fn }: { fn: string }) => (fn === 'supportsInterface' ? 'lookup' as const : undefined) }
    expect(await readManagement(chainRead(claims), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_FIND_RESOLVER })
    const inner = chainRead(heldInV1())
    const offchain: ChainRead = async (call) => call.data.startsWith(toFunctionSelector('getResolver(bytes)'))
      ? { kind: 'data', data: encodeAbiParameters([{ type: 'address' }, { type: 'bool' }], [LEGACY, true]), proven: true, block: 100 }
      : await inner(call)
    expect(await readManagement(offchain, NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_FIND_RESOLVER })
  })

  it('has no resolver to change when the Universal Resolver reports the zero address for the name', async () => {
    const inner = chainRead(heldInV1())
    const zero: ChainRead = async (call) => call.data.startsWith(toFunctionSelector('requireResolver(bytes)'))
      ? { kind: 'data', data: encodeFunctionResult({ abi: requireAbi, functionName: 'requireResolver', result: { name: GARDEN_DNS, offset: 0n, node: namehash(NAME), resolver: ZERO, extended: false } }), proven: true, block: 100 }
      : await inner(call)
    expect(await readManagement(zero, NAME, ME, NEW_HASH)).toEqual({ kind: 'no-resolver' })
  })

  it('says it was proven only when every read was, at the oldest block among them', async () => {
    const unproven = await readManagement(chainRead(heldInV1(), { proven: false, block: 7 }), NAME, ME, NEW_HASH)
    expect(unproven).toMatchObject({ kind: 'ok', proven: false, block: 7 })
    const inner = chainRead(heldInV1())
    let n = 0
    const result = await readManagement(async (call) => ({ ...(await inner(call)), proven: n++ !== 2, block: 100 - n }), NAME, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', proven: false })
    expect(result.kind === 'ok' ? result.block : 0).toBe(100 - n)
  })

  it('refuses a name that is not a .eth name before any read', async () => {
    const read = chainRead(heldInV1())
    for (const name of ['example.com', 'Site.eth', '.eth', 'a b.eth']) {
      await expect(readManagement(read, name, ME, NEW_HASH)).rejects.toBeInstanceOf(ResolutionError)
    }
    expect(read.calls).toEqual([])
  })

  it('lets a read that could not be made through, so the caller can say the chain was out of reach', async () => {
    const gone = new Error('no node')
    await expect(readManagement((async () => { throw gone }) as ChainRead, NAME, ME, NEW_HASH)).rejects.toBe(gone)
    const inner = chainRead(heldInV1())
    const later: ChainRead = async (call) => {
      if (call.from !== undefined) throw gone
      return await inner(call)
    }
    await expect(readManagement(later, NAME, ME, NEW_HASH)).rejects.toBe(gone)
  })
})

describe('whether an account may change where a name on ENSv2 points', () => {
  const v2 = (resolverSpec: World['resolvers'] = {}, over: { owner?: Address, resolver?: Address } = {}): World => ({
    v1: { [NAME]: { owner: GRAVEYARD } },
    registries: ethEntries({ garden: { owner: over.owner ?? ME, resolver: over.resolver ?? PERMISSIONED } }),
    resolvers: { [PERMISSIONED]: { kind: 'permissioned', roles: [ME], records: { [NAME]: OLD_HASH } }, ...resolverSpec }
  })

  it('may as the owner of a migrated or new name whose resolver lets it set records, with the call in the name form', async () => {
    const result = await readManagement(chainRead(v2()), NAME, ME, NEW_HASH)
    expect(result).toEqual({
      kind: 'ok', name: NAME, node: namehash(NAME), resolver: PERMISSIONED, owner: ME, wrapped: false, registry: 'v2', entry: NAME, via: 'owner', setter: 'name', data: setContenthashCall(NAME, NEW_HASH, 'name').data,
      mirrored: false, previous: OLD_HASH, proven: true, block: 100
    })
  })

  it('may as a holder of the resolver\'s role who does not own the name, and not as a stranger', async () => {
    const holder = `0x${'f6'.repeat(20)}` as Address
    const world = v2({ [PERMISSIONED]: { kind: 'permissioned', roles: [ME, OTHER], records: { [NAME]: OLD_HASH } } }, { owner: holder })
    expect(await readManagement(chainRead(world), NAME, OTHER, NEW_HASH)).toMatchObject({ kind: 'ok', via: 'approved', registry: 'v2' })
    expect(await readManagement(chainRead(world), NAME, `0x${'e7'.repeat(20)}` as Address, NEW_HASH)).toEqual({ kind: 'not-manager', owner: holder })
  })

  it('is not judged, with ENSv2 words, when the owner holds no role on its resolver or its resolver cannot write the name', async () => {
    const noRole = v2({ [PERMISSIONED]: { kind: 'permissioned', roles: [OTHER], records: { [NAME]: OLD_HASH } } })
    expect(await readManagement(chainRead(noRole), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: V2_RESOLVER_REFUSES_OWNER })
    const neverWrapped = v2({ [PUBLIC_V2]: { kind: 'public-v2', hashes: { [NAME]: OLD_HASH } } }, { resolver: PUBLIC_V2 })
    expect(await readManagement(chainRead(neverWrapped), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: V2_RESOLVER_REFUSES_OWNER })
    const legacyKept = v2({ [LEGACY]: { kind: 'legacy', hashes: { [NAME]: OLD_HASH } } }, { resolver: LEGACY })
    expect(await readManagement(chainRead(legacyKept), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: V2_RESOLVER_REFUSES_OWNER })
  })

  it('may through the public resolver of ENSv2 for a name the name wrapper has seen', async () => {
    const wrapped = v2({ [PUBLIC_V2]: { kind: 'public-v2', hashes: { [NAME]: OLD_HASH }, wrapped: [NAME] } }, { resolver: PUBLIC_V2 })
    expect(await readManagement(chainRead(wrapped), NAME, ME, NEW_HASH)).toMatchObject({ kind: 'ok', setter: 'node', registry: 'v2', resolver: PUBLIC_V2 })
  })

  it('reads the name of a subname with a resolver above the leaf, writes it by its own name, and calls the ancestor its owner', async () => {
    const sub = 'app.garden.eth'
    const world = v2({ [PERMISSIONED]: { kind: 'permissioned', roles: [ME], records: {}, fallback: '0x' } })
    const result = await readManagement(chainRead(world), sub, ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', resolver: PERMISSIONED, owner: ME, registry: 'v2', entry: NAME, via: 'owner', setter: 'name', previous: '0x' })
    expect(result.kind === 'ok' ? result.data : '').toBe(setContenthashCall(sub, NEW_HASH, 'name').data)
  })

  it('has no resolver for a subname when the one above the leaf is not extended', async () => {
    const world = v2({ [LEGACY]: { kind: 'legacy' } }, { resolver: LEGACY })
    expect(await readManagement(chainRead(world), 'app.garden.eth', ME, NEW_HASH)).toEqual({ kind: 'no-resolver' })
    expect(await readManagement(chainRead(world), 'app.garden.eth', OTHER, NEW_HASH)).toEqual({ kind: 'not-manager', owner: ME })
  })

  it('is not a manager of a name whose registration has run out, whoever held it', async () => {
    const world = v2()
    world.registries = ethEntries({ garden: { owner: ME, resolver: PERMISSIONED, expired: true } })
    expect(await readManagement(chainRead(world), NAME, ME, NEW_HASH)).toEqual({ kind: 'not-manager', owner: ZERO })
  })

  it('goes by ENSv2 for a name that moved, whatever stale entry ENSv1 keeps under it', async () => {
    const world = v2()
    world.v1 = { [NAME]: { owner: GRAVEYARD }, 'app.garden.eth': { owner: OTHER, resolver: LEGACY } }
    world.resolvers![LEGACY] = { kind: 'legacy', hashes: { 'app.garden.eth': '0xe30101701220' } }
    const result = await readManagement(chainRead(world), 'app.garden.eth', ME, NEW_HASH)
    expect(result).toMatchObject({ kind: 'ok', resolver: PERMISSIONED, owner: ME, registry: 'v2' })
    expect(await readManagement(chainRead(world), 'app.garden.eth', OTHER, NEW_HASH)).toEqual({ kind: 'not-manager', owner: ME })
  })

  it('warns that the other records of a name end when it has none of its own and the resolver has a default record, and does not when it has one', async () => {
    const sub = 'app.garden.eth'
    const inherited = v2({ [PERMISSIONED]: { kind: 'permissioned', roles: [ME], records: {}, fallback: OLD_HASH } })
    expect(await readManagement(chainRead(inherited), sub, ME, NEW_HASH)).toMatchObject({ kind: 'ok', otherRecords: 'inherited' })
    const own = v2({ [PERMISSIONED]: { kind: 'permissioned', roles: [ME], records: { [sub]: OLD_HASH }, fallback: OLD_HASH } })
    expect(await readManagement(chainRead(own), sub, ME, NEW_HASH)).not.toHaveProperty('otherRecords')
    const bare = v2({ [PERMISSIONED]: { kind: 'permissioned', roles: [ME], records: {} } })
    expect(await readManagement(chainRead(bare), sub, ME, NEW_HASH)).not.toHaveProperty('otherRecords')
  })

  it('warns conditionally when the resolver does not say whether the name has a record of its own', async () => {
    const world = { ...v2(), interfere: ({ fn }: { fn: string }) => (fn === 'getRecordId' ? 'revert' as const : undefined) }
    expect(await readManagement(chainRead(world), NAME, ME, NEW_HASH)).toMatchObject({ kind: 'ok', otherRecords: 'unknown' })
  })

  it('is not judged when the owner of the name cannot be read', async () => {
    const world = { ...v2(), interfere: ({ fn }: { fn: string }) => (fn === 'findOwner' ? 'lookup' as const : undefined) }
    expect(await readManagement(chainRead(world), NAME, ME, NEW_HASH)).toEqual({ kind: 'unjudged', words: CANNOT_READ_OWNER })
  })
})

describe('the contenthash a name has now', () => {
  it('is what its resolver holds, with where it was read, for a resolver of either shape', async () => {
    expect(await readContenthash(chainRead(heldInV1()), NAME)).toEqual({ resolver: LEGACY, hash: OLD_HASH, proven: true, block: 100 })
    const world: World = { registries: ethEntries({ garden: { owner: ME, resolver: PERMISSIONED } }), resolvers: { [PERMISSIONED]: { kind: 'permissioned', records: { [NAME]: OLD_HASH } } } }
    expect(await readContenthash(chainRead(world), NAME)).toEqual({ resolver: PERMISSIONED, hash: OLD_HASH, proven: true, block: 100 })
  })

  it('is none for a name with no resolver, and none for a resolver that does not answer', async () => {
    const bare = heldInV1()
    bare.v1![NAME]!.resolver = ZERO
    expect(await readContenthash(chainRead(bare), NAME)).toMatchObject({ resolver: null, hash: null })
    const reverts = { ...heldInV1(), interfere: ({ fn }: { fn: string }) => (fn === 'contenthash' ? 'revert' as const : undefined) }
    expect(await readContenthash(chainRead(reverts), NAME)).toMatchObject({ resolver: LEGACY, hash: null })
  })
})

