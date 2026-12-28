import { concat, encodeAbiParameters, encodeFunctionData, keccak256, parseAbi, toBytes } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { censusChildEntryOf, censusEntryOf, censusWrappedEntryOf, readCensus } from '../census.js'
import type { Census } from '../census.js'
import type { NameLogs, ValueLog } from '../freshness.js'
import { childRecordsOf, limoLogsOf } from '../og-logs.js'
import { readName } from '../state.js'
import { hashOf } from '../hex.js'
import { inspectOg, readOg } from '../lookup.js'
import { keyOf, nodeOf } from '../name.js'
import { CHILD_CLONE_CODE, IMPLEMENTATION, LIMO_RESOLVER, LIMO_WRAPPER, REGISTRY, TOPICS, WRAPPER } from '../pins.js'
import { createSession } from '../tail.js'
import { censusAt, fakeChain } from './world.js'
import type { LimoState, NameState, RegistrarState, World, WorldLog } from './world.js'

// The ways a `.og` name is resolved beyond the unwrapped registry name: the slot of a name in either wrapper, the OG Resolver's texts and
// a sub-name's child registrar. The live names are held to the state and the logs the chain has for them at block 26,710,865 (holders,
// values, block and log numbers, and who sent each registry write); the cases no live name shows are built by hand.

const CHECKPOINT = 26_500_000
const HEAD = 26_712_000
const word = (address: string): Hex => `0x${'0'.repeat(24)}${address.slice(2).toLowerCase()}`
const ZERO = `0x${'0'.repeat(64)}` as Hex
const ZERO_ADDRESS = `0x${'0'.repeat(40)}`
const abi = parseAbi(['function setContent(bytes32,bytes32)', 'function transfer(bytes32,address)'])

const HOLDER = '0x1F44684Ef0458c56bf6cD7fE0b0b8a34Dd8F9d06'
const JBLAY = '0xe52a79aE52fa02CC9AEF77B38ed0A074B294088C'
const JBLAY_SELLER = '0xeb9cAC66a9334f26B7bA4488A3e725B9F7d394c9'
const JBLAZE = '0xd715AF50Ba0dF24BF649c2c4F751f9643B2DDf38'
const UBNET = '0xb0cAA22f64b917DFf7bA574A3936A6e837d81bE2'

const UBEE_SLOT: Hex = '0x6eff92e6abf24d1845a0eeb5e6634d7423496ceb3ee27406365cded368b187f9'
const JBLAY_SLOT: Hex = '0xb9819afd673fc41a108c9aab25e7bdc0012cf40eb1a45fad7adda93ecc4f7d07'
const JUSTFORJOES_SLOT: Hex = '0x80dcf6509a93744c5e8723380e3e1806823bf724944cb18783fbc6a949074865'
const UNBLOCKED_SLOT: Hex = '0xd1a4996ae7a28b4f91bd83703d2b4c8357afea15eb5b4608834d86b7d560af40'
const PROFILE_SLOT: Hex = '0x815a8ab67acb5c26353bda0d3721f6bcffa56680a7cf6c832d9009f17b56a390'
const UBNET_SLOT: Hex = '0x80d6b45a86b0c7226825d56edcaef06ef30ee76b5f636f6a71db27ddbba98368'
const ME_CONTENT = 'ipfs://bafybeighpqve5n7scfluzop3xooqsg44quo2uj4i6lvvbix5qrd6ldyl5i'
const ENDLESS_CONTENT = 'ipfs://bafybeih46ilgqsmshnybhzbtyq3kfriw3pj2rzvpdpbf6al5lutzfc5pny'
const OTHER = `0x${'77'.repeat(32)}` as Hex

/** Logs of the registry: a direct setContent by `from`, or a change of owner. */
const write = (label: string, blockNumber: number, value: Hex, from: string, logIndex = 0): WorldLog => ({
  address: REGISTRY, blockNumber, logIndex, topics: [TOPICS.changed, keyOf(label)], call: { from, input: encodeFunctionData({ abi, functionName: 'setContent', args: [keyOf(label), value] }) }
})
const moved = (label: string, blockNumber: number, logIndex = 0): WorldLog => ({ address: REGISTRY, blockNumber, logIndex, topics: [TOPICS.changed, keyOf(label)] })

/** Logs of the OG.LIMO wrapper and resolver. */
const generation = (path: string, blockNumber: number, logIndex = 0): WorldLog => ({ address: LIMO_WRAPPER, blockNumber, logIndex, topics: [TOPICS.ownershipGeneration, nodeOf(path)], data: encodeAbiParameters([{ type: 'uint256' }], [1n]) })
const legacy = (path: string, blockNumber: number, value: Hex, logIndex = 0): WorldLog => ({ address: LIMO_WRAPPER, blockNumber, logIndex, topics: [TOPICS.legacyContentChanged, nodeOf(path)], data: value })
const text = (path: string, blockNumber: number, key: string, value: string, logIndex = 0): WorldLog => ({ address: LIMO_RESOLVER, blockNumber, logIndex, topics: [TOPICS.textChanged, nodeOf(path)], data: encodeAbiParameters([{ type: 'string' }, { type: 'string' }], [key, value]) })

/** The 2022 wrapper's transfer of token `id` to `to`, and a child registrar's record. */
const transfer = (id: bigint, to: string, blockNumber: number, logIndex = 0): WorldLog => ({ address: WRAPPER, blockNumber, logIndex, topics: [TOPICS.transfer, ZERO, word(to), `0x${id.toString(16).padStart(64, '0')}`] })
const record = (registrar: string, label: string, blockNumber: number, value: Hex, logIndex = 0): WorldLog => ({ address: registrar, blockNumber, logIndex, topics: [TOPICS.recordChanged, keyOf(label)], data: concat([word(ZERO_ADDRESS), value]) })

const account = (owner: string, content: Hex = ZERO, values: Record<string, string> = {}): NameState => ({ registryOwner: owner, nameToId: '0', idToName: ZERO, ownerOf: null, controller: ZERO_ADDRESS, registryContent: content, values })
const wrapped2022 = (label: string, holder: string, id: bigint, content: Hex = ZERO, register?: string): NameState => ({ registryOwner: WRAPPER, nameToId: String(id), idToName: keyOf(label), ownerOf: holder, controller: ZERO_ADDRESS, registryContent: content, values: {}, ...(register === undefined ? {} : { register }) })
const inLimo = (content: Hex = ZERO): NameState => account(LIMO_WRAPPER, content)
const token = (owner: string, generations = 1, version = 1, texts: Record<string, string> = {}): LimoState => ({ owner, generation: String(generations), recordVersion: String(version), texts })

function worldOf (names: Record<string, NameState>, logs: WorldLog[], extra: Partial<World> = {}): World {
  return { head: HEAD, names, logs, implementation: IMPLEMENTATION, ...extra }
}

async function look (world: World, name: string, census: Census = censusAt(CHECKPOINT)) {
  const made = fakeChain(world)
  const found = await inspectOg(made.chain, name, { session: createSession(), census })
  expect(found.refusal).toBeNull()
  return { found, asked: made.asked, records: found.verdict?.records ?? [] }
}

/** The values the standard's answer would be made of. */
async function counted (world: World, name: string): Promise<Readonly<Record<string, string | null | undefined>>> {
  const made = fakeChain(world)
  return (await readOg(made.chain, name, { session: createSession(), census: censusAt(CHECKPOINT) })).counted
}

describe('the slot of a name in the 2022 wrapper (ubee)', () => {
  const ubee = (from: string): World => worldOf({ ubee: wrapped2022('ubee', HOLDER, 70127n, UBEE_SLOT) }, [
    write('ubee', 26_629_241, UBEE_SLOT, from, 248), moved('ubee', 26_667_894, 744), transfer(70127n, HOLDER, 26_667_898, 310)
  ])

  it('counts what the present holder sent before wrapping the name', async () => {
    const { records, found } = await look(ubee(HOLDER), 'ubee')
    expect(records).toEqual(['registry.content'])
    expect(found.verdict?.registry.reason).toBe('passes')
  })

  it('refuses what another account sent before the holder was minted the token', async () => {
    const { records, found } = await look(ubee(UBNET), 'ubee')
    expect(records).toEqual([])
    expect(found.verdict?.registry.reason).toBe('registry-content-set-before-the-last-holder-change')
  })

  it('refuses a slot the holder never wrote with a direct call', async () => {
    const { records, found } = await look(worldOf({ ubee: wrapped2022('ubee', HOLDER, 70127n, UBEE_SLOT) }, [transfer(70127n, HOLDER, 26_667_898)]), 'ubee')
    expect(records).toEqual([])
    expect(found.verdict?.registry.reason).toBe('registry-content-no-setContent-log')
  })

  it('refuses a slot of a name the wrapper holds with no token behind it, whoever wrote it', async () => {
    const state = { ...wrapped2022('ubee', HOLDER, 70127n, UBEE_SLOT), ownerOf: null }
    const { found } = await look(worldOf({ ubee: state }, [write('ubee', 26_629_241, UBEE_SLOT, HOLDER)]), 'ubee')
    expect(found.verdict?.records).toEqual([])
  })
})

describe('the slot of a name in the OG.LIMO wrapper', () => {
  const live: [string, string, Hex, number, number][] = [
    ['jblay', JBLAY, JBLAY_SLOT, 26_587_624, 26_589_969],
    ['jblaze', JBLAZE, JBLAY_SLOT, 26_581_370, 26_672_446],
    ['justforjoes', HOLDER, JUSTFORJOES_SLOT, 26_579_909, 26_580_647],
    ['unblocked', HOLDER, UNBLOCKED_SLOT, 26_593_981, 26_622_676],
    ['unblockedprofile', HOLDER, PROFILE_SLOT, 26_594_123, 26_611_725]
  ]

  it.each(live)('%s: counts the value its holder wrote through the wrapper', async (name, holder, slot, minted, wrote) => {
    const world = worldOf({ [name]: inLimo(slot) }, [generation(name, minted), legacy(name, wrote, slot)], { limo: { [name]: token(holder) } })
    const { records, asked } = await look(world, name)
    expect(records).toEqual(['registry.content'])
    // The log of the wrapper settles it: no registry transaction is read.
    expect(asked.transactions).toEqual([])
  })

  it('refuses the value a seller wrote through the wrapper before the name moved on', async () => {
    const world = worldOf({ jblay: inLimo(JBLAY_SLOT) }, [legacy('jblay', 26_575_204, JBLAY_SLOT), generation('jblay', 26_587_624)], { limo: { jblay: token(JBLAY, 2) } })
    const { records, found } = await look(world, 'jblay')
    expect(records).toEqual([])
    expect(found.verdict?.registry.reason).toBe('legacy-content-set-before-the-last-ownership-generation')
  })

  it('refuses a slot the last write through the wrapper does not carry, and one with no log of the name changing hands', async () => {
    const other = worldOf({ jblay: inLimo(JBLAY_SLOT) }, [generation('jblay', 26_587_624), legacy('jblay', 26_589_969, OTHER)], { limo: { jblay: token(JBLAY) } })
    expect((await look(other, 'jblay')).found.verdict?.registry.reason).toBe('latest-LegacyContentChanged-carries-another-value')
    const census: Census = { ...censusAt(CHECKPOINT), wrapped: { jblay: { holder: JBLAY_SELLER, generation: null, legacyContent: null, texts: {} } } }
    const none = worldOf({ jblay: inLimo(JBLAY_SLOT) }, [legacy('jblay', 26_589_969, JBLAY_SLOT)], { limo: { jblay: token(JBLAY) } })
    expect((await look(none, 'jblay', census)).found.verdict?.registry.reason).toBe('no-OwnershipGeneration-log')
  })

  it('refuses ubnet.og, whose slot the account that sold it wrote with a direct call', async () => {
    const world = worldOf({ ubnet: inLimo(UBNET_SLOT) }, [write('ubnet', 26_580_922, UBNET_SLOT, HOLDER, 151), moved('ubnet', 26_642_514, 1144), moved('ubnet', 26_642_539, 317), moved('ubnet', 26_642_541, 186), generation('ubnet', 26_642_541, 180)], { limo: { ubnet: token(UBNET) } })
    const { records, found } = await look(world, 'ubnet')
    expect(records).toEqual([])
    expect(found.verdict?.registry.reason).toBe('registry-content-set-before-the-last-holder-change')
  })

  it('counts a slot the present holder wrote with a direct call before wrapping the name', async () => {
    const world = worldOf({ jblay: inLimo(JBLAY_SLOT) }, [write('jblay', 26_552_022, JBLAY_SLOT, JBLAY, 177), moved('jblay', 26_561_790), generation('jblay', 26_561_831)], { limo: { jblay: token(JBLAY) } })
    expect((await look(world, 'jblay')).records).toEqual(['registry.content'])
  })

  it('has no name for a node the wrapper holds no token of', async () => {
    const { found } = await look(worldOf({ jblay: inLimo(JBLAY_SLOT) }, [], { limo: {} }), 'jblay')
    expect(found.holder.found).toBe(false)
    expect(found.verdict).toBeNull()
  })

  it('never counts a text of the 2022 resolver, whose holder cannot write there', async () => {
    const state = { ...inLimo(), values: { 'content.ipfs': ME_CONTENT, 'website.forward': 'https://old.example/' } }
    const world = worldOf({ jblay: state }, [{ address: '0x6023E55814DC00F094386d4eb7e17Ce49ab1A190', blockNumber: 26_600_000, logIndex: 0, topics: [TOPICS.setTextRecord, keyOf('jblay'), hashOf('content.ipfs'), hashOf(ME_CONTENT)] }], { limo: { jblay: token(JBLAY) } })
    const { records, found } = await look(world, 'jblay')
    expect(records).toEqual([])
    expect(found.verdict?.keys['content.ipfs']?.reason).toBe('held-in-the-og-limo-wrapper')
  })
})

describe('the OG Resolver texts of a name in the OG.LIMO wrapper', () => {
  const me = (state: LimoState, logs: WorldLog[] = []): World => worldOf({ jblay: inLimo() }, logs, { limo: { 'me.jblay': state } })

  it('me.jblay.og: counts a text of a name that never changed hands, with no log read at all', async () => {
    const { records, asked } = await look(me(token(JBLAY_SELLER, 1, 1, { contentHash: ME_CONTENT })), 'me.jblay')
    expect(records).toEqual(['contentHash'])
    expect(asked.logs).toEqual([])
    expect(await counted(me(token(JBLAY_SELLER, 1, 1, { contentHash: ME_CONTENT })), 'me.jblay')).toEqual({ contentHash: ME_CONTENT })
  })

  it('endless.unblocked.og: the same for its own text', async () => {
    const world = worldOf({ unblocked: inLimo() }, [], { limo: { 'endless.unblocked': token(HOLDER, 1, 1, { contentHash: ENDLESS_CONTENT }) } })
    expect((await look(world, 'endless.unblocked')).records).toEqual(['contentHash'])
  })

  it('counts a text written after the latest change of holder', async () => {
    const world = me(token(JBLAY, 2, 1, { contentHash: ME_CONTENT }), [generation('me.jblay', 26_600_000), text('me.jblay', 26_600_001, 'contentHash', ME_CONTENT)])
    expect((await look(world, 'me.jblay')).records).toEqual(['contentHash'])
  })

  it('refuses a text a seller left', async () => {
    const world = me(token(JBLAY, 2, 1, { contentHash: ME_CONTENT }), [text('me.jblay', 26_585_278, 'contentHash', ME_CONTENT), generation('me.jblay', 26_600_000)])
    const { records, found } = await look(world, 'me.jblay')
    expect(records).toEqual([])
    expect(found.verdict?.og['contentHash']?.reason).toBe('text-set-before-the-last-ownership-generation')
  })

  it('refuses a transferred name whose history shows no write, another value or no change of holder', async () => {
    const reasonFor = async (logs: WorldLog[], census?: Census): Promise<string | undefined> => (await look(me(token(JBLAY, 2, 1, { contentHash: ME_CONTENT }), logs), 'me.jblay', census)).found.verdict?.og['contentHash']?.reason
    expect(await reasonFor([generation('me.jblay', 26_600_000)])).toBe('no-TextChanged-log')
    expect(await reasonFor([generation('me.jblay', 26_600_000), text('me.jblay', 26_600_001, 'contentHash', ENDLESS_CONTENT)])).toBe('latest-TextChanged-carries-another-value')
    const census: Census = { ...censusAt(CHECKPOINT), wrapped: { 'me.jblay': { holder: JBLAY_SELLER, generation: null, legacyContent: null, texts: {} } } }
    expect(await reasonFor([text('me.jblay', 26_600_001, 'contentHash', ME_CONTENT)], census)).toBe('no-OwnershipGeneration-log')
  })

  it('counts the forward of an OG.LIMO name, apart from the 2022 key of the same name', async () => {
    const world = me(token(JBLAY, 1, 1, { contentHash: ME_CONTENT, 'website.forward': 'https://example.com/' }))
    expect(await counted(world, 'me.jblay')).toEqual({ contentHash: ME_CONTENT, 'og.website.forward': 'https://example.com/' })
  })

  it('reads a root in the wrapper the same way', async () => {
    const world = worldOf({ jblay: inLimo() }, [], { limo: { jblay: token(JBLAY, 1, 1, { contentHash: ME_CONTENT }) } })
    expect((await look(world, 'jblay')).records).toEqual(['contentHash'])
  })

  it('has no such name for a sub-name nobody holds, www. among them', async () => {
    const world = me(token(JBLAY, 1, 1, { contentHash: ME_CONTENT }))
    for (const name of ['www.jblay', 'x.me.jblay']) {
      const { found } = await look(world, name)
      expect(found.verdict, name).toBeNull()
      expect(found.holder.found, name).toBe(false)
    }
  })

  it('has no sub-name of a name that is in no wrapper, or that nobody holds', async () => {
    const world = worldOf({ alice: account(HOLDER, UBEE_SLOT) }, [], { limo: { 'www.alice': token(HOLDER, 1, 1, { contentHash: ME_CONTENT }) } })
    expect((await look(world, 'www.alice')).found.verdict).toBeNull()
    expect((await look(world, 'www.bob')).found.verdict).toBeNull()
  })
})

describe('the content of a sub-name of a name in the 2022 wrapper', () => {
  const REGISTRAR = '0x5493B56282d2adfae137038c92Af3EA491c3d47B'
  const registrar = (overrides: Partial<RegistrarState> = {}): RegistrarState => ({ code: CHILD_CLONE_CODE, parent: keyOf('ubee'), content: { shop: OTHER }, ...overrides })
  const world = (logs: WorldLog[], state: RegistrarState = registrar(), register: string = REGISTRAR): World => worldOf({ ubee: wrapped2022('ubee', HOLDER, 70127n, UBEE_SLOT, register) }, logs, { registrars: { [REGISTRAR]: state } })
  const held = [transfer(70127n, HOLDER, 26_667_898, 310), record(REGISTRAR, 'shop', 26_668_000, OTHER)]
  const reason = async (made: World, name = 'shop.ubee'): Promise<string | undefined> => (await look(made, name)).found.verdict?.childContent?.reason

  it('counts what the registrar holds when its write came after the holder took the parent', async () => {
    const { records } = await look(world(held), 'shop.ubee')
    expect(records).toEqual(['registrar.content'])
    expect(await counted(world(held), 'shop.ubee')).toEqual({ 'registrar.content': OTHER })
  })

  it('refuses a record written before the holder took the parent, or with another value, or with no log', async () => {
    expect(await reason(world([record(REGISTRAR, 'shop', 26_668_000, OTHER), transfer(70127n, HOLDER, 26_669_000)]))).toBe('record-set-before-the-last-parent-transfer')
    expect(await reason(world([held[0] as WorldLog, record(REGISTRAR, 'shop', 26_668_000, UBEE_SLOT)]))).toBe('latest-RecordChanged-carries-another-value')
    expect(await reason(world([held[0] as WorldLog]))).toBe('no-RecordChanged-log')
  })

  it('does not take a log of another contract for the registrar\'s', async () => {
    expect(await reason(world([held[0] as WorldLog, record(`0x${'5a'.repeat(20)}`, 'shop', 26_668_000, OTHER)]))).toBe('no-RecordChanged-log')
  })

  it('reads no registrar of other code, nor one of another parent', async () => {
    expect(await reason(world(held, registrar({ code: `${CHILD_CLONE_CODE}00` })))).toBe('child-registrar-code-not-pinned')
    expect(await reason(world(held, registrar({ parent: keyOf('other') })))).toBe('child-registrar-of-another-parent')
    expect(await reason(world(held, registrar(), ZERO_ADDRESS))).toBe('no-child-registrar')
  })

  it('has no sub-name for a label the registrar holds nothing for, nor deeper than one label, nor of a parent with no token', async () => {
    expect((await look(world(held), 'www.ubee')).records).toEqual([])
    expect((await look(world(held), 'a.shop.ubee')).found.verdict).toBeNull()
    const stranded = { ...wrapped2022('ubee', HOLDER, 70127n, UBEE_SLOT, REGISTRAR), ownerOf: null }
    expect((await look(worldOf({ ubee: stranded }, held, { registrars: { [REGISTRAR]: registrar() } }), 'shop.ubee')).found.verdict).toBeNull()
  })

  it('pins the standalone registrar by the hash of its code', () => {
    expect(keccak256(toBytes(CHILD_CLONE_CODE))).toBe('0xae40c75ea2881a740198cdc372f7f54ff530b4fe9a921b23b231b6682dad1439')
  })
})

describe('the census stands for the history of the other ways', () => {
  const asLogs = (logs: WorldLog[]) => logs.map((log) => ({ address: log.address, topics: log.topics, data: (log.data ?? '0x') as Hex, blockNumber: log.blockNumber, logIndex: log.logIndex, transactionHash: '0x', removed: false }))
  const none: NameLogs = { setText: [], newController: [], registryChanged: [], wrapperTransfers: [] }
  const REGISTRAR = '0x5493B56282d2adfae137038c92Af3EA491c3d47B'

  /** A census cut at HEAD over the world, and the name read against it with no log after it. */
  async function cutAndLook (world: World, name: string, parts: Partial<Census>): Promise<string[]> {
    const census = { ...censusAt(HEAD), ...parts }
    readCensus(census)
    const { records, asked } = await look(world, name, census)
    expect(asked.transactions).toEqual([])
    return records
  }

  it('keeps a text of a name that changed hands, and counts it from the entry alone', async () => {
    const logs = [generation('me.jblay', 26_600_000), text('me.jblay', 26_600_001, 'contentHash', ME_CONTENT), legacy('me.jblay', 26_600_002, OTHER)]
    const world = worldOf({ jblay: inLimo() }, [], { limo: { 'me.jblay': token(JBLAY, 2, 1, { contentHash: ME_CONTENT }) } })
    const reads = await readName(fakeChain(world).chain, keyOf('jblay'), HEAD, [], ['me'])
    const entry = censusWrappedEntryOf(reads, { ...none, limo: limoLogsOf(asLogs(logs)) })
    expect(entry).toMatchObject({ holder: JBLAY, generation: { block: 26_600_000, logIndex: 0 }, legacyContent: { block: 26_600_002, value: OTHER }, texts: { contentHash: { log: { block: 26_600_001 } } } })
    expect(await cutAndLook(world, 'me.jblay', { wrapped: { 'me.jblay': entry! } })).toEqual(['contentHash'])
  })

  it('has no entry for a name with no text and no write through the wrapper', async () => {
    const world = worldOf({ jblay: inLimo() }, [], { limo: { jblay: token(JBLAY) } })
    expect(censusWrappedEntryOf(await readName(fakeChain(world).chain, keyOf('jblay'), HEAD, []), none)).toBeNull()
  })

  it('keeps a registrar content, and drops it for another registrar', async () => {
    const world = worldOf({ ubee: wrapped2022('ubee', HOLDER, 70127n, ZERO, REGISTRAR) }, [], { registrars: { [REGISTRAR]: { code: CHILD_CLONE_CODE, parent: keyOf('ubee'), content: { shop: OTHER } } } })
    const reads = await readName(fakeChain(world).chain, keyOf('ubee'), HEAD, [], ['shop'])
    const written: ValueLog[] = childRecordsOf(asLogs([record(REGISTRAR, 'shop', 26_668_000, OTHER)]))
    const moves = asLogs([transfer(70127n, HOLDER, 26_667_898, 310)])
    const entry = censusChildEntryOf(keyOf('ubee'), reads, { ...none, wrapperTransfers: moves, childRecords: written })
    expect(entry).toMatchObject({ registrar: REGISTRAR, holder: HOLDER, transfer: { block: 26_667_898 }, record: { block: 26_668_000, value: OTHER } })
    expect(await cutAndLook(world, 'shop.ubee', { children: { 'shop.ubee': entry! } })).toEqual(['registrar.content'])
    expect(await cutAndLook(world, 'shop.ubee', { children: { 'shop.ubee': { ...entry!, registrar: UBNET } } })).toEqual([])
  })

  it('keeps who sent the write of the slot, so a holder who wrapped keeps the record from the entry alone', async () => {
    const world = worldOf({ ubee: wrapped2022('ubee', HOLDER, 70127n, UBEE_SLOT) }, [])
    const reads = await readName(fakeChain(world).chain, keyOf('ubee'), HEAD)
    const logs: NameLogs = { ...none, wrapperTransfers: asLogs([transfer(70127n, HOLDER, 26_667_898, 310)]), registryChanged: [{ blockNumber: 26_629_241, logIndex: 248, topics: [TOPICS.changed, keyOf('ubee')], call: { fn: 'setContent', value: UBEE_SLOT, by: HOLDER } }] }
    const entry = censusEntryOf(keyOf('ubee'), reads, logs)
    expect(entry?.registry).toMatchObject({ set: { block: 26_629_241, logIndex: 248, by: HOLDER }, counts: true })
    expect(await cutAndLook(world, 'ubee', { names: { ubee: entry! } })).toEqual(['registry.content'])
  })
})
