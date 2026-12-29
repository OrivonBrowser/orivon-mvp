import { describe, expect, it, vi } from 'vitest'
import { createPublicClient, custom, encodeErrorResult, parseAbi, toHex } from 'viem'
import type { Address, PublicClient } from 'viem'
import { namehash } from 'viem/ens'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { BASE_REGISTRAR, ENS_REGISTRY, NAME_WRAPPER, ownerAt, readNameOwner } from '../owner.js'
import type { Eip1193Provider, EthNetEntry } from '../../../../protocols/resolution/eth-net-selection.js'
import {
  ALICE, BOB, CAROL, ETH_REGISTRY, ETH_TLD_OWNER, GRAVEYARD, MIRROR, ORIVONSTACK_OWNER, ORIVONSTACK_REGISTRY, ORIVONSTACK_RESOLVER, PROVEN, ROOT_REGISTRY, ZERO, mainnetRegistries, ownerNode
} from './owner-chain.js'

const entry = (provider: Eip1193Provider, id = 'helios', proven = true): EthNetEntry => ({ id, name: id, proven, provider })
const at = toHex(PROVEN)
const clientOf = (provider: Eip1193Provider): PublicClient => createPublicClient({ transport: custom(provider, { retryCount: 0 }) })
const offchainLookupAbi = parseAbi(['error OffchainLookup(address sender, string[] urls, bytes callData, bytes4 callbackFunction, bytes extraData)'])

describe('who controls a .eth name', () => {
  it('is the account the registry names, read at the newest verified block', async () => {
    const provider = ownerNode({ v1: { 'bisq.eth': ALICE } })
    const owner = await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: ALICE, wrapped: false, registry: 'v1', entry: 'bisq.eth', block: Number(PROVEN), answeredBy: { id: 'helios', proven: true } })
    expect(provider.calls).toEqual([
      { to: ROOT_REGISTRY, fn: 'no code', about: '', block: at },
      { to: ROOT_REGISTRY, fn: 'no code', about: '', block: at },
      { to: ENS_REGISTRY, fn: 'owner', about: namehash('bisq.eth'), block: at },
      { to: BASE_REGISTRAR, fn: 'no code', about: '', block: at }
    ])
  })

  it('is the owner the wrapper holds when the registry names the NameWrapper, so a transfer inside the wrapper is seen', async () => {
    const provider = ownerNode({ v1: { 'bisq.eth': NAME_WRAPPER }, wrapper: { 'bisq.eth': BOB } })
    const owner = await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: BOB, wrapped: true, registry: 'v1' })
    expect(provider.calls.map((call) => call.to)).toEqual([ROOT_REGISTRY, ROOT_REGISTRY, ENS_REGISTRY, NAME_WRAPPER, BASE_REGISTRAR])
    expect(provider.calls.every((call) => call.block === at)).toBe(true)
  })

  it('is the holder of a .eth name\'s registrar token, who may take control back from the manager the registry names', async () => {
    const split = ownerNode({ v1: { 'bisq.eth': ALICE }, registrar: { 'bisq.eth': BOB } })
    expect(await readNameOwner('bisq.eth', () => [entry(split)])).toMatchObject({ owner: BOB, wrapped: false, registry: 'v1' })
    // A wrapped name's token is held by the NameWrapper, which names the holder.
    const wrapped = ownerNode({ v1: { 'bisq.eth': NAME_WRAPPER }, wrapper: { 'bisq.eth': CAROL }, registrar: { 'bisq.eth': NAME_WRAPPER } })
    expect(await readNameOwner('bisq.eth', () => [entry(wrapped)])).toMatchObject({ owner: CAROL, wrapped: true })
    // An expired name has no token holder, and keeps what the registry says.
    const expired = ownerNode({ v1: { 'bisq.eth': ALICE }, registrar: {} })
    expect(await readNameOwner('bisq.eth', () => [entry(expired)])).toMatchObject({ owner: ALICE })
    // A subname has no registrar token.
    const sub = ownerNode({ v1: { 'app.bisq.eth': ALICE }, registrar: { 'bisq.eth': BOB } })
    expect(await readNameOwner('app.bisq.eth', () => [entry(sub)])).toMatchObject({ owner: ALICE })
  })

  it('is no answer for a name nobody owns, whether the registry or the wrapper says so', async () => {
    const registries = mainnetRegistries()
    await expect(readNameOwner('nobody.eth', () => [entry(ownerNode({ registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('gone.eth', () => [entry(ownerNode({ v1: { 'gone.eth': NAME_WRAPPER }, registries }))])).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('passes a node that did not answer to the next, and ends at an answer about the name', async () => {
    const down: Eip1193Provider = { request: async () => { throw new ResolutionError('unavailable', 'still syncing') } }
    const second = ownerNode({ v1: { 'bisq.eth': ALICE } })
    expect((await readNameOwner('bisq.eth', () => [entry(down, 'first'), entry(second, 'second')])).answeredBy.id).toBe('second')
    second.calls.length = 0
    const lying: Eip1193Provider = { request: async () => { throw new ResolutionError('unverifiable', 'the proof failed') } }
    await expect(readNameOwner('bisq.eth', () => [entry(lying), entry(second)])).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(second.calls).toEqual([])
  })

  it('reports an owner from a node that cannot prove its answers as unproven, never as proven', async () => {
    const owner = await readNameOwner('bisq.eth', () => [entry(ownerNode({ v1: { 'bisq.eth': ALICE } }), 'rpc', false)])
    expect(owner.answeredBy.proven).toBe(false)
  })

  it('follows no offchain lookup a contract it reads asks for, so it fetches no gateway', async () => {
    const fetched = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('a gateway was fetched'))
    try {
      const chain = ownerNode({ v1: { 'bisq.eth': ALICE } })
      const lookingUp: Eip1193Provider = {
        request: async (request) => {
          if (request.method !== 'eth_call') return await chain.request(request)
          const [tx] = request.params as [{ to: Address }]
          const data = encodeErrorResult({ abi: offchainLookupAbi, errorName: 'OffchainLookup', args: [tx.to, ['https://gateway.example/{sender}/{data}.json'], '0x1234', '0x12345678', '0x'] })
          throw Object.assign(new Error('execution reverted'), { code: 3, data })
        }
      }
      await expect(readNameOwner('bisq.eth', () => [entry(lookingUp)])).rejects.toBeInstanceOf(ResolutionError)
      expect(fetched).not.toHaveBeenCalled()
    } finally {
      fetched.mockRestore()
    }
  })

  it('refuses a name that is not a .eth name before any node is asked, and reports no node as unavailable', async () => {
    const provider = ownerNode({ v1: { 'bisq.eth': ALICE } })
    await expect(readNameOwner('example.com', () => [entry(provider)])).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(provider.calls).toEqual([])
    await expect(readNameOwner('bisq.eth', () => [])).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

/** The registries of a mainnet in which `name` is reserved for its ENSv1 owner: the entry has no owner and the mirror resolver. */
const reserved = (...labels: string[]): ReturnType<typeof mainnetRegistries> =>
  mainnetRegistries({ [ETH_REGISTRY]: { owners: { orivonstack: ORIVONSTACK_OWNER }, subregistries: { orivonstack: ORIVONSTACK_REGISTRY }, resolvers: { orivonstack: ORIVONSTACK_RESOLVER, ...Object.fromEntries(labels.map((label) => [label, MIRROR])) } } })

describe('who controls a name on ENSv2', () => {
  it('is the token owner of the entry the registries name, when ENSv1 has no record of the name', async () => {
    const provider = ownerNode({ registries: mainnetRegistries({ [ETH_REGISTRY]: { owners: { fresh: ALICE } } }) })
    const owner = await readNameOwner('fresh.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: ALICE, wrapped: false, registry: 'v2', entry: 'fresh.eth', block: Number(PROVEN), answeredBy: { id: 'helios', proven: true } })
    expect(provider.calls).toEqual([
      { to: ROOT_REGISTRY, fn: 'getResolver', about: 'eth', block: at },
      { to: ROOT_REGISTRY, fn: 'getSubregistry', about: 'eth', block: at },
      { to: ETH_REGISTRY, fn: 'getResolver', about: 'fresh', block: at },
      { to: ETH_REGISTRY, fn: 'findOwner', about: 'fresh', block: at }
    ])
  })

  it('is the owner of the deepest ancestor that has an entry, for a subname with none of its own', async () => {
    const provider = ownerNode({ registries: mainnetRegistries() })
    const owner = await readNameOwner('app.orivonstack.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: ORIVONSTACK_OWNER, wrapped: false, registry: 'v2', entry: 'orivonstack.eth' })
    expect(provider.calls).toEqual([
      { to: ROOT_REGISTRY, fn: 'getResolver', about: 'eth', block: at },
      { to: ROOT_REGISTRY, fn: 'getSubregistry', about: 'eth', block: at },
      { to: ETH_REGISTRY, fn: 'getResolver', about: 'orivonstack', block: at },
      { to: ETH_REGISTRY, fn: 'findOwner', about: 'orivonstack', block: at },
      { to: ETH_REGISTRY, fn: 'getSubregistry', about: 'orivonstack', block: at },
      { to: ORIVONSTACK_REGISTRY, fn: 'getResolver', about: 'app', block: at },
      { to: ORIVONSTACK_REGISTRY, fn: 'findOwner', about: 'app', block: at }
    ])
  })

  it('prefers the entry a subname has of its own to its ancestor\'s', async () => {
    const registries = mainnetRegistries({ [ORIVONSTACK_REGISTRY]: { owners: { status: BOB } } })
    const provider = ownerNode({ registries })
    expect(await readNameOwner('status.orivonstack.eth', () => [entry(provider)])).toMatchObject({ owner: BOB, registry: 'v2', entry: 'status.orivonstack.eth' })
  })

  it('is the deepest ancestor\'s owner, not the first\'s', async () => {
    const [deeper, deepest] = [`0x${'d4'.repeat(20)}`, `0x${'e5'.repeat(20)}`]
    const registries = mainnetRegistries({
      [ETH_REGISTRY]: { owners: { c: ALICE }, subregistries: { c: deeper } },
      [deeper]: { owners: { b: BOB }, subregistries: { b: deepest } },
      [deepest]: {}
    })
    const provider = ownerNode({ registries })
    expect(await readNameOwner('a.b.c.eth', () => [entry(provider)])).toMatchObject({ owner: BOB, entry: 'b.c.eth' })
    expect(provider.calls.at(-1)).toEqual({ to: deepest, fn: 'findOwner', about: 'a', block: at })
  })

  it('is no answer for a name on neither registry, and never the owner of the .eth entry of the root or the Graveyard', async () => {
    const registries = mainnetRegistries()
    expect(registries[ROOT_REGISTRY]?.owners?.['eth']).toBe(ETH_TLD_OWNER)
    await expect(readNameOwner('nobody.eth', () => [entry(ownerNode({ registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('sub.nobody.eth', () => [entry(ownerNode({ registries }))])).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('takes a registry that reverts or holds no code for one that names no owner and no registry below it', async () => {
    const reverting = ownerNode({ registries: mainnetRegistries({ [ORIVONSTACK_REGISTRY]: { reverts: true } }) })
    expect(await readNameOwner('app.orivonstack.eth', () => [entry(reverting)])).toMatchObject({ owner: ORIVONSTACK_OWNER, entry: 'orivonstack.eth' })
    const top = ownerNode({ registries: mainnetRegistries({ [ETH_REGISTRY]: { reverts: true } }) })
    await expect(readNameOwner('orivonstack.eth', () => [entry(top)])).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('passes a node that fails part way through the walk to the next, and ends at a failed proof there', async () => {
    const good = ownerNode({ registries: mainnetRegistries() })
    const failing = (failure: 'unavailable' | 'unverifiable'): Eip1193Provider => ({
      request: async (args) => {
        const [tx] = (args.params ?? []) as [{ to?: string }?]
        if (args.method === 'eth_call' && tx?.to?.toLowerCase() === ETH_REGISTRY) throw new ResolutionError(failure, 'the node stopped')
        return await good.request(args)
      }
    })
    expect((await readNameOwner('app.orivonstack.eth', () => [entry(failing('unavailable'), 'first'), entry(good, 'second')])).answeredBy.id).toBe('second')
    good.calls.length = 0
    await expect(readNameOwner('app.orivonstack.eth', () => [entry(failing('unverifiable')), entry(good)])).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(good.calls.every((call) => call.to !== ETH_REGISTRY)).toBe(true)
  })

  it('reports an owner read from a node that cannot prove its answers as unproven', async () => {
    const owner = await readNameOwner('app.orivonstack.eth', () => [entry(ownerNode({ registries: mainnetRegistries() }), 'rpc', false)])
    expect(owner).toMatchObject({ owner: ORIVONSTACK_OWNER, answeredBy: { proven: false } })
  })

  it('reads the zero address a registry names for an entry as no entry', async () => {
    const registries = mainnetRegistries({ [ETH_REGISTRY]: { owners: { orivonstack: ZERO }, subregistries: { orivonstack: ORIVONSTACK_REGISTRY } }, [ORIVONSTACK_REGISTRY]: { owners: { app: ALICE } } })
    expect(await readNameOwner('app.orivonstack.eth', () => [entry(ownerNode({ registries }))])).toMatchObject({ owner: ALICE, entry: 'app.orivonstack.eth' })
    await expect(readNameOwner('orivonstack.eth', () => [entry(ownerNode({ registries }))])).rejects.toMatchObject({ failure: 'not-found' })
  })
})

describe('when ENSv2 governs a name and when ENSv1 does', () => {
  it('lets an ENSv1 entry below an ENSv2 name count for nothing: the name\'s ENSv2 owner is its owner', async () => {
    const stale = ownerNode({ v1: { 'app.orivonstack.eth': CAROL, 'orivonstack.eth': CAROL }, registries: mainnetRegistries() })
    expect(await readNameOwner('app.orivonstack.eth', () => [entry(stale)])).toMatchObject({ owner: ORIVONSTACK_OWNER, registry: 'v2', entry: 'orivonstack.eth' })
    expect(await readNameOwner('orivonstack.eth', () => [entry(stale)])).toMatchObject({ owner: ORIVONSTACK_OWNER, registry: 'v2', entry: 'orivonstack.eth' })
    expect(stale.calls.some((call) => call.to === ENS_REGISTRY || call.to === NAME_WRAPPER)).toBe(false)
    const own = ownerNode({ v1: { 'status.orivonstack.eth': CAROL }, registries: mainnetRegistries({ [ORIVONSTACK_REGISTRY]: { owners: { status: BOB } } }) })
    expect(await readNameOwner('status.orivonstack.eth', () => [entry(own)])).toMatchObject({ owner: BOB, registry: 'v2' })
  })

  it('follows a change of controller in ENSv2 that an ENSv1 entry would hide', async () => {
    const v1 = { 'app.orivonstack.eth': CAROL }
    const before = await readNameOwner('app.orivonstack.eth', () => [entry(ownerNode({ v1, registries: mainnetRegistries() }))])
    const sold = mainnetRegistries({ [ETH_REGISTRY]: { owners: { orivonstack: BOB }, subregistries: { orivonstack: ORIVONSTACK_REGISTRY }, resolvers: { orivonstack: ORIVONSTACK_RESOLVER } } })
    const after = await readNameOwner('app.orivonstack.eth', () => [entry(ownerNode({ v1, registries: sold }))])
    expect([before.owner, after.owner]).toEqual([ORIVONSTACK_OWNER, BOB])
  })

  it('leaves a name reserved for its ENSv1 owner to ENSv1, whose answer is the Graveyard for none', async () => {
    const registries = reserved('bisq')
    const plain = ownerNode({ v1: { 'bisq.eth': ALICE }, registries })
    expect(await readNameOwner('bisq.eth', () => [entry(plain)])).toMatchObject({ owner: ALICE, wrapped: false, registry: 'v1', entry: 'bisq.eth' })
    const wrapped = ownerNode({ v1: { 'bisq.eth': NAME_WRAPPER }, wrapper: { 'bisq.eth': BOB }, registries })
    expect(await readNameOwner('bisq.eth', () => [entry(wrapped)])).toMatchObject({ owner: BOB, wrapped: true, registry: 'v1' })
    await expect(readNameOwner('bisq.eth', () => [entry(ownerNode({ v1: { 'bisq.eth': GRAVEYARD }, registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('bisq.eth', () => [entry(ownerNode({ v1: { 'bisq.eth': NAME_WRAPPER }, wrapper: { 'bisq.eth': GRAVEYARD }, registries }))])).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('leaves an emancipated child of a locked name that has not moved to ENSv1, and never gives its parent\'s owner for it', async () => {
    const wrapperRegistry = `0x${'f6'.repeat(20)}`
    const registries = mainnetRegistries({
      [ETH_REGISTRY]: { owners: { locked: ALICE }, subregistries: { locked: wrapperRegistry } },
      [wrapperRegistry]: { resolvers: { child: MIRROR, moved: ORIVONSTACK_RESOLVER }, owners: { moved: CAROL } }
    })
    const held = ownerNode({ v1: { 'child.locked.eth': BOB }, registries })
    expect(await readNameOwner('child.locked.eth', () => [entry(held)])).toMatchObject({ owner: BOB, registry: 'v1', entry: 'child.locked.eth' })
    await expect(readNameOwner('child.locked.eth', () => [entry(ownerNode({ registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('child.locked.eth', () => [entry(ownerNode({ v1: { 'child.locked.eth': GRAVEYARD }, registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    expect(await readNameOwner('moved.locked.eth', () => [entry(ownerNode({ v1: { 'moved.locked.eth': BOB }, registries }))])).toMatchObject({ owner: CAROL, registry: 'v2' })
  })

  it('reads a resolver that is not ENS\'s mirror as ENSv2\'s own, whatever it claims', async () => {
    const claimed = `0x${'ab'.repeat(20)}`
    const registries = mainnetRegistries({ [ETH_REGISTRY]: { owners: { orivonstack: ORIVONSTACK_OWNER }, subregistries: { orivonstack: ORIVONSTACK_REGISTRY }, resolvers: { orivonstack: claimed } } })
    const provider = ownerNode({ v1: { 'orivonstack.eth': CAROL }, registries })
    expect(await readNameOwner('orivonstack.eth', () => [entry(provider)])).toMatchObject({ owner: ORIVONSTACK_OWNER, registry: 'v2' })
  })

  it('reads a contract that only says it is the mirror as ENSv2\'s own: ENS\'s mirror is known by its address', async () => {
    const claimant = `0x${'ab'.repeat(20)}`
    const registries = mainnetRegistries({ [ETH_REGISTRY]: { owners: { orivonstack: ORIVONSTACK_OWNER }, subregistries: { orivonstack: ORIVONSTACK_REGISTRY }, resolvers: { orivonstack: claimant } } })
    const provider = ownerNode({ v1: { 'orivonstack.eth': CAROL }, registries, claimants: [claimant] })
    expect(await readNameOwner('orivonstack.eth', () => [entry(provider)])).toMatchObject({ owner: ORIVONSTACK_OWNER, registry: 'v2' })
  })

  it('answers the ENSv2 owner of a name whose resolver is ENS\'s mirror, never the one an old ENSv1 entry still names', async () => {
    const own = mainnetRegistries({ [ETH_REGISTRY]: { owners: { moved: BOB }, resolvers: { moved: MIRROR } } })
    expect(await readNameOwner('moved.eth', () => [entry(ownerNode({ v1: { 'moved.eth': ALICE }, registries: own }))])).toMatchObject({ owner: BOB, registry: 'v2', entry: 'moved.eth' })
    expect(await readNameOwner('app.moved.eth', () => [entry(ownerNode({ v1: { 'app.moved.eth': ALICE }, registries: own }))])).toMatchObject({ owner: BOB, registry: 'v2', entry: 'moved.eth' })
  })

  it('treats a name whose ENSv2 entry has expired as nobody\'s, whoever held it and whatever ENSv1 still says', async () => {
    const lapsed = mainnetRegistries({ [ETH_REGISTRY]: { expired: { old: ALICE }, owners: { old: ALICE }, subregistries: { old: ORIVONSTACK_REGISTRY }, resolvers: { old: ORIVONSTACK_RESOLVER } } })
    const node = ownerNode({ v1: { 'old.eth': BOB }, registries: lapsed })
    await expect(readNameOwner('old.eth', () => [entry(node)])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('app.old.eth', () => [entry(ownerNode({ v1: { 'app.old.eth': BOB }, registries: lapsed }))])).rejects.toMatchObject({ failure: 'not-found' })
    const subname = mainnetRegistries({ [ORIVONSTACK_REGISTRY]: { expired: { x: BOB }, owners: { x: BOB } } })
    const parent = ownerNode({ registries: subname })
    expect(await readNameOwner('x.orivonstack.eth', () => [entry(parent)])).toMatchObject({ owner: ORIVONSTACK_OWNER, entry: 'orivonstack.eth' })
    expect(node.calls.concat(parent.calls).every((call) => ['getResolver', 'findOwner', 'getSubregistry', 'no code', 'owner', 'ownerOf'].includes(call.fn))).toBe(true)
  })

  it('reads an ENSv1 name when no ENSv2 registry is there to be asked', async () => {
    const none = ownerNode({ v1: { 'bisq.eth': ALICE }, registries: {} })
    expect(await readNameOwner('bisq.eth', () => [entry(none)])).toMatchObject({ owner: ALICE, registry: 'v1' })
  })
})

describe('the owner of a name through a client, whichever registry governs it', () => {
  it('names the owner, the registry and the entry, and nothing of the block or the node', async () => {
    const stale = ownerNode({ v1: { 'app.orivonstack.eth': CAROL, 'bisq.eth': ALICE }, registries: mainnetRegistries() })
    expect(await ownerAt(clientOf(stale), 'app.orivonstack.eth')).toEqual({ owner: ORIVONSTACK_OWNER, wrapped: false, registry: 'v2', entry: 'orivonstack.eth' })
    const v1 = ownerNode({ v1: { 'bisq.eth': NAME_WRAPPER }, wrapper: { 'bisq.eth': BOB }, registries: {} })
    expect(await ownerAt(clientOf(v1), 'bisq.eth')).toEqual({ owner: BOB, wrapped: true, registry: 'v1', entry: 'bisq.eth' })
  })

  it('leaves a name ENSv1 governs to ENSv1, and gives undefined when nobody controls a name', async () => {
    const registries = reserved('bisq')
    expect(await ownerAt(clientOf(ownerNode({ v1: { 'bisq.eth': ALICE }, registries })), 'bisq.eth')).toEqual({ owner: ALICE, wrapped: false, registry: 'v1', entry: 'bisq.eth' })
    expect(await ownerAt(clientOf(ownerNode({ v1: { 'bisq.eth': GRAVEYARD }, registries })), 'bisq.eth')).toBeUndefined()
    expect(await ownerAt(clientOf(ownerNode({ registries: mainnetRegistries() })), 'nobody.eth')).toBeUndefined()
  })

  it('reads through the client it is given, at the block that client is pinned to', async () => {
    const provider = ownerNode({ registries: mainnetRegistries() })
    const pinned = createPublicClient({ transport: custom({ request: ({ method, params }) => provider.request({ method, params: method === 'eth_call' ? [(params as unknown[])[0], at] : params }) }, { retryCount: 0 }) })
    expect(await ownerAt(pinned, 'orivonstack.eth')).toMatchObject({ owner: ORIVONSTACK_OWNER, registry: 'v2' })
    expect(provider.calls.length).toBeGreaterThan(0)
    expect(provider.calls.every((call) => call.block === at)).toBe(true)
  })
})
