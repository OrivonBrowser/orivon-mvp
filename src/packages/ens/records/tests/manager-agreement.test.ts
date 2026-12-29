import { describe, expect, it } from 'vitest'
import type { Address, Hex } from 'viem'
import { contenthashAddress } from '../../../../standards/record-writing.js'
import { readContenthash } from '../manager.js'
import { createEnsResolver } from '../../integration/resolver.js'
import { CONTENTHASH_TYPES } from '../../integration/contenthash-forms.js'
import type { CcipRequest } from '../../../../protocols/resolution/eth-call.js'
import { lightClientOnly } from '../../integration/tests/node-entries.test-helpers.js'
import { GRAVEYARD, LEGACY, ME, MIRROR, OTHER, PERMISSIONED, PUBLIC_V2, chainNode, chainRead, ethEntries, labelOf } from '../../integration/tests/ens-chain-model.test-helpers.js'
import type { World } from '../../integration/tests/ens-chain-model.test-helpers.js'
import { cidOf } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

// One world, answered by one model of ENS's contracts, read two ways: the manager's (`readContenthash`, over a `ChainRead`) and resolution's
// (`createEnsResolver`, over an Eip1193 node that records which resolver answered the records). The resolver the manager asks and the contenthash
// it reads must be the ones resolution reaches, in every state a name can be in.

const NAME = 'garden.eth'
const IPFS_HASH: Hex = `0xe30101701220${'11'.repeat(32)}`
const STALE_HASH: Hex = `0xe30101701220${'ff'.repeat(32)}`
const noCcip: CcipRequest = async () => { throw new Error('no offchain lookup in this world') }

interface Reached {
  /** The resolver whose records resolution read, or none when it read none. */
  readonly served: Address | undefined
  /** The address of the contenthash resolution returned, if it returned one. */
  readonly address: string | undefined
}

async function byResolution (world: World, name: string): Promise<Reached> {
  const served: Address[] = []
  const seen: World = { ...world, served }
  const node = chainNode(seen)
  const records = await createEnsResolver({ ethNet: lightClientOnly(node, noCcip) }).resolve(name).catch(() => [])
  const pointer = records.find((record) => record.type === 'contenthash')?.pointer
  return { served: served.at(-1), address: pointer === undefined || cidOf(pointer, 'ipfs') === undefined ? undefined : `ipfs://${cidOf(pointer, 'ipfs')}` }
}

interface Case {
  readonly label: string
  readonly name: string
  readonly world: World
}

const v1Name = (resolver: Address = LEGACY): World => ({
  v1: { [NAME]: { owner: ME, resolver } },
  registries: ethEntries({ garden: { resolver: MIRROR } }),
  resolvers: { [MIRROR]: { kind: 'mirror' }, [LEGACY]: { kind: 'legacy', hashes: { [NAME]: IPFS_HASH } } }
})

const v2Name = (over: { resolver?: Address, expired?: true } = {}, resolvers: NonNullable<World['resolvers']> = {}): World => ({
  v1: { [NAME]: { owner: GRAVEYARD } },
  registries: ethEntries({ garden: { owner: ME, resolver: over.resolver ?? PERMISSIONED, ...(over.expired === undefined ? {} : { expired: true as const }) } }),
  resolvers: { [PERMISSIONED]: { kind: 'permissioned', roles: [ME], records: { [NAME]: IPFS_HASH, 'app.garden.eth': IPFS_HASH } }, ...resolvers }
})

const CASES: readonly Case[] = [
  { label: 'a name still held in ENSv1, reached through the mirror', name: NAME, world: v1Name() },
  { label: 'a name still held in ENSv1 that has no resolver there', name: NAME, world: { ...v1Name(), v1: { [NAME]: { owner: ME } } } },
  { label: 'a name that moved to ENSv2, whose resolver is the permissioned one', name: NAME, world: v2Name() },
  { label: 'a name on ENSv2 that kept an ENSv1 public resolver', name: NAME, world: v2Name({ resolver: LEGACY }, { [LEGACY]: { kind: 'legacy', hashes: { [NAME]: IPFS_HASH } } }) },
  { label: 'a name on ENSv2 whose resolver is the public one of ENSv2', name: NAME, world: v2Name({ resolver: PUBLIC_V2 }, { [PUBLIC_V2]: { kind: 'public-v2', hashes: { [NAME]: IPFS_HASH } } }) },
  { label: 'a subname below an extended resolver of ENSv2', name: 'app.garden.eth', world: v2Name() },
  { label: 'a subname below a resolver that is not extended', name: 'app.garden.eth', world: v2Name({ resolver: LEGACY }, { [LEGACY]: { kind: 'legacy', hashes: { 'app.garden.eth': IPFS_HASH } } }) },
  { label: 'a name whose registration has run out', name: NAME, world: v2Name({ expired: true }) },
  {
    label: 'a subname that ENSv1 still keeps under a name that moved to ENSv2',
    name: 'app.garden.eth',
    world: { ...v2Name(), v1: { [NAME]: { owner: GRAVEYARD }, 'app.garden.eth': { owner: OTHER, resolver: LEGACY } }, resolvers: { ...v2Name().resolvers, [LEGACY]: { kind: 'legacy', hashes: { 'app.garden.eth': STALE_HASH } } } }
  },
  { label: 'a label nobody registered', name: 'nobody.eth', world: v2Name() },
  { label: 'a name below a parent held in ENSv1 whose resolver is not extended', name: 'app.garden.eth', world: v1Name() },
  { label: 'a name ENSv1 holds, when ENSv2 has no resolver for it and the mirror is not set', name: NAME, world: { ...v1Name(LEGACY), registries: ethEntries({}) } },
  { label: 'a name ENSv1 holds, when the ENSv2 root names no registry for .eth', name: NAME, world: { v1: { [NAME]: { owner: ME, resolver: LEGACY } }, resolvers: { [LEGACY]: { kind: 'legacy', hashes: { [NAME]: IPFS_HASH } } } } }
]

describe('the resolver and the contenthash the manager reads agree with resolution', () => {
  it.each(CASES)('for $label', async ({ name, world }) => {
    const reached = await byResolution(world, name)
    const read = await readContenthash(chainRead(world), name)
    expect(read.resolver, 'the resolver asked').toBe(reached.served ?? null)
    if (reached.served === undefined) {
      expect(read.hash === null || read.hash === '0x', 'nothing is read where resolution reads nothing').toBe(true)
      return
    }
    const mine = read.hash === null || read.hash === '0x' ? undefined : contenthashAddress(Buffer.from(read.hash.slice(2), 'hex'), CONTENTHASH_TYPES)
    expect(mine, 'the contenthash read').toBe(reached.address ?? undefined)
  })

  it('covers the states the labels name, and none twice', () => {
    expect(new Set(CASES.map((one) => one.label)).size).toBe(CASES.length)
    expect(CASES.map((one) => labelOf(one.name))).toContain('nobody')
  })
})
