import { describe, expect, it } from 'vitest'
import { encodeFunctionResult, toHex } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import { ResolutionError } from '../../resolution/records.js'
import { ENS_REGISTRY, NAME_WRAPPER, readNameOwner } from '../owner.js'
import type { Eip1193Provider, EthNetEntry } from '../eth-net-selection.js'
import {
  ALICE, BOB, CAROL, ETH_REGISTRY, ETH_TLD_OWNER, GRAVEYARD, ORIVONSTACK_OWNER, ORIVONSTACK_REGISTRY, PROVEN, ROOT_REGISTRY, ZERO, mainnetRegistries, ownerNode, v1Abi
} from './owner-chain.js'

const entry = (provider: Eip1193Provider, id = 'helios', proven = true): EthNetEntry => ({ id, name: id, proven, provider })
const at = toHex(PROVEN)

describe('who controls a .eth name', () => {
  it('is the account the registry names, read at the newest verified block', async () => {
    const provider = ownerNode({ v1: { 'bisq.eth': ALICE } })
    const owner = await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: ALICE, wrapped: false, registry: 'v1', entry: 'bisq.eth', block: Number(PROVEN), answeredBy: { id: 'helios', proven: true } })
    expect(provider.calls).toEqual([{ to: ENS_REGISTRY, fn: 'owner', about: namehash('bisq.eth'), block: at }])
  })

  it('is the owner the wrapper holds when the registry names the NameWrapper, so a transfer inside the wrapper is seen', async () => {
    const provider = ownerNode({ v1: { 'bisq.eth': NAME_WRAPPER }, wrapper: { 'bisq.eth': BOB } })
    const owner = await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: BOB, wrapped: true, registry: 'v1' })
    expect(provider.calls.map((call) => call.to)).toEqual([ENS_REGISTRY, NAME_WRAPPER])
    expect(provider.calls.every((call) => call.block === at)).toBe(true)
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

  it('refuses a name that is not a .eth name before any node is asked, and reports no node as unavailable', async () => {
    const provider = ownerNode({ v1: { 'bisq.eth': ALICE } })
    await expect(readNameOwner('example.com', () => [entry(provider)])).rejects.toMatchObject({ failure: 'invalid-name' })
    expect(provider.calls).toEqual([])
    await expect(readNameOwner('bisq.eth', () => [])).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('asks for the node of the name it was given', async () => {
    const asked: string[] = []
    const provider: Eip1193Provider = {
      request: async ({ method, params }) => {
        if (method === 'eth_getBlockByNumber') return { number: toHex(PROVEN) }
        const [tx] = params as [{ data: Hex }]
        asked.push(tx.data)
        return encodeFunctionResult({ abi: v1Abi, functionName: 'owner', result: ALICE })
      }
    }
    await readNameOwner('bisq.eth', () => [entry(provider)])
    expect(asked[0]).toContain(namehash('bisq.eth').slice(2))
  })
})

describe('who controls a name on ENSv2', () => {
  it('is the token owner of the entry the registries name, when ENSv1 has no record of the name', async () => {
    const provider = ownerNode({ registries: mainnetRegistries({ [ETH_REGISTRY]: { owners: { fresh: ALICE } } }) })
    const owner = await readNameOwner('fresh.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: ALICE, wrapped: false, registry: 'v2', entry: 'fresh.eth', block: Number(PROVEN), answeredBy: { id: 'helios', proven: true } })
    expect(provider.calls).toEqual([
      { to: ENS_REGISTRY, fn: 'owner', about: namehash('fresh.eth'), block: at },
      { to: ROOT_REGISTRY, fn: 'getSubregistry', about: 'eth', block: at },
      { to: ETH_REGISTRY, fn: 'findOwner', about: 'fresh', block: at }
    ])
  })

  it('is the owner of the deepest ancestor that has an entry, for a subname with none of its own', async () => {
    const provider = ownerNode({ registries: mainnetRegistries() })
    const owner = await readNameOwner('app.orivonstack.eth', () => [entry(provider)])
    expect(owner).toMatchObject({ owner: ORIVONSTACK_OWNER, wrapped: false, registry: 'v2', entry: 'orivonstack.eth' })
    expect(provider.calls).toEqual([
      { to: ENS_REGISTRY, fn: 'owner', about: namehash('app.orivonstack.eth'), block: at },
      { to: ROOT_REGISTRY, fn: 'getSubregistry', about: 'eth', block: at },
      { to: ETH_REGISTRY, fn: 'findOwner', about: 'orivonstack', block: at },
      { to: ETH_REGISTRY, fn: 'getSubregistry', about: 'orivonstack', block: at },
      { to: ORIVONSTACK_REGISTRY, fn: 'findOwner', about: 'app', block: at }
    ])
  })

  it('prefers the entry a subname has of its own to its ancestor\'s, whatever ENSv1 names for it', async () => {
    const registries = mainnetRegistries({ [ORIVONSTACK_REGISTRY]: { owners: { status: BOB } } })
    const provider = ownerNode({ v1: { 'status.orivonstack.eth': GRAVEYARD }, registries })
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

  it('follows ENSv2 for a name that moved there, whose ENSv1 owner is the Graveyard or whose wrapper token went to it', async () => {
    const registries = mainnetRegistries()
    const moved = ownerNode({ v1: { 'orivonstack.eth': GRAVEYARD }, registries })
    expect(await readNameOwner('orivonstack.eth', () => [entry(moved)])).toMatchObject({ owner: ORIVONSTACK_OWNER, wrapped: false, registry: 'v2' })
    const locked = ownerNode({ v1: { 'orivonstack.eth': NAME_WRAPPER }, wrapper: { 'orivonstack.eth': GRAVEYARD }, registries })
    expect(await readNameOwner('orivonstack.eth', () => [entry(locked)])).toMatchObject({ owner: ORIVONSTACK_OWNER, wrapped: false, registry: 'v2' })
  })

  it('leaves a name ENSv1 gives an owner to as ENSv1 says, asking no ENSv2 registry', async () => {
    const registries = mainnetRegistries({ [ETH_REGISTRY]: { owners: { bisq: CAROL } } })
    const plain = ownerNode({ v1: { 'bisq.eth': ALICE }, registries })
    expect(await readNameOwner('bisq.eth', () => [entry(plain)])).toMatchObject({ owner: ALICE, registry: 'v1' })
    expect(plain.calls.map((call) => call.to)).toEqual([ENS_REGISTRY])
    const wrapped = ownerNode({ v1: { 'bisq.eth': NAME_WRAPPER }, wrapper: { 'bisq.eth': BOB }, registries })
    expect(await readNameOwner('bisq.eth', () => [entry(wrapped)])).toMatchObject({ owner: BOB, wrapped: true, registry: 'v1' })
    expect(wrapped.calls.map((call) => call.to)).toEqual([ENS_REGISTRY, NAME_WRAPPER])
  })

  it('is no answer for a name on neither registry, and never the owner of the .eth entry of the root or the Graveyard', async () => {
    const registries = mainnetRegistries()
    expect(registries[ROOT_REGISTRY]?.owners?.['eth']).toBe(ETH_TLD_OWNER)
    await expect(readNameOwner('nobody.eth', () => [entry(ownerNode({ registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('sub.nobody.eth', () => [entry(ownerNode({ registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('gone.eth', () => [entry(ownerNode({ v1: { 'gone.eth': GRAVEYARD }, registries }))])).rejects.toMatchObject({ failure: 'not-found' })
    await expect(readNameOwner('gone.eth', () => [entry(ownerNode({ v1: { 'gone.eth': NAME_WRAPPER }, wrapper: { 'gone.eth': GRAVEYARD }, registries }))])).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('takes a registry that reverts or holds no code for one that names no owner and no registry below it', async () => {
    const reverting = ownerNode({ registries: mainnetRegistries({ [ORIVONSTACK_REGISTRY]: { reverts: true } }) })
    expect(await readNameOwner('app.orivonstack.eth', () => [entry(reverting)])).toMatchObject({ owner: ORIVONSTACK_OWNER, entry: 'orivonstack.eth' })
    const top = ownerNode({ registries: mainnetRegistries({ [ETH_REGISTRY]: { reverts: true } }) })
    await expect(readNameOwner('orivonstack.eth', () => [entry(top)])).rejects.toMatchObject({ failure: 'not-found' })
    const empty = ownerNode({ registries: {} })
    await expect(readNameOwner('orivonstack.eth', () => [entry(empty)])).rejects.toMatchObject({ failure: 'not-found' })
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
