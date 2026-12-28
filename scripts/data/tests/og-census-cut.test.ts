import { toEventSelector } from 'viem'
import type { Hex } from 'viem'
import { describe, expect, it } from 'vitest'
import { CENSUS_FORMAT, censusEntryOf, readCensus } from '../../../src/packages/og/integration/census.js'
import type { Census, NameEntry } from '../../../src/packages/og/integration/census.js'
import { ZERO_WORD, hashOf, sameAddress } from '../../../src/packages/og/integration/hex.js'
import { keyOf, nodeOf } from '../../../src/packages/og/integration/name.js'
import { CENSUS_KEYS, CHILD_CLONE_CODE, CHILD_RECORDS_FLOOR, IMPLEMENTATION, LIMO_WRAPPER, REGISTRY, TOPICS, UPGRADES } from '../../../src/packages/og/integration/pins.js'
import { readName } from '../../../src/packages/og/integration/state.js'
import { fakeChain, nameLogs, pinnedUpgradeLogs, worldOf } from '../../../src/packages/og/integration/tests/world.js'
import type { World } from '../../../src/packages/og/integration/tests/world.js'
import { VECTORS } from '../../../src/packages/og/integration/tests/vectors.js'
import type { Vector } from '../../../src/packages/og/integration/tests/vectors.js'
import { NodesDisagree } from '../og-census/agree.js'
import { censusText, cutCensus, labelOfKey, sharedFinalized, slotLabels } from '../og-census/cut.js'
import { validateShared } from '../og-census/validate.js'
import { ZERO_ACCOUNT, account, fakeCutChain, fakeNode, generationLog, instantClock, legacyLog, nameWrapped, recordLog, setContent, textLog, transferLog, wideCutChain, wrapped2022 } from './og-census.test-helpers.js'
import { chunkedChain } from '../og-census/logs.js'
import { agreeingChain } from '../og-census/agree.js'
import { nodeChain } from '../og-census/rpc.js'

/** A cut is made after the proxy's last upgrade, the block the pinned list ends at. */
const CUT_BLOCK = 26_401_000
const SPREAD = 300

const worldFor = (vector: Vector, head: number): World => {
  const world = worldOf(vector, { spread: vector.spread ?? SPREAD, ...(vector.first === undefined ? {} : { first: vector.first }), head })
  world.logs.push(...pinnedUpgradeLogs())
  return world
}

/** The census the resolver's own rule makes of a world, each name read whole with no node in between: what the tool must give. */
async function reference (world: World, block: number): Promise<Census> {
  const { chain } = fakeChain(world, { maxSpan: Infinity })
  const names: Record<string, NameEntry> = {}
  for (const label of Object.keys(world.names)) {
    const key = keyOf(label)
    const entry = censusEntryOf(key, await readName(chain, key, block, CENSUS_KEYS), nameLogs(world, label))
    if (entry !== null) names[label] = entry
  }
  return { format: CENSUS_FORMAT, block, blockHash: `0x${block.toString(16).padStart(64, '0')}`, implementation: IMPLEMENTATION, upgrades: UPGRADES.map((upgrade) => ({ block: upgrade.block, logIndex: upgrade.logIndex, implementation: upgrade.implementation.toLowerCase() })), names, wrapped: {}, children: {} }
}

describe('the label a registry key stands for', () => {
  it.each([
    ['0x6169616765', null],
    [keyOf('aiagent'), 'aiagent'],
    [keyOf('a1-b2'), 'a1-b2']
  ])('%s is %s', (key, label) => {
    expect(labelOfKey(key)).toBe(label)
  })

  it.each([
    ['empty', `0x${'0'.repeat(64)}`],
    ['not UTF-8', `0xff${'0'.repeat(62)}`],
    ['upper case, so not the one spelling', keyOf('Alice')],
    ['with a dot, so a sub-name the registry has none of', keyOf('www.alice')],
    ['not ASCII, which no host the browser gives is', keyOf('café')],
    ['over 32 bytes cannot be a key, and a label with a zero inside is not one name', `0x61${'00'}62${'0'.repeat(58)}`]
  ])('has none for a key that is %s', (_why, key) => {
    expect(labelOfKey(key)).toBeNull()
  })

  it('reads the key in either case', () => {
    expect(labelOfKey(keyOf('aiagent').toUpperCase().replace('0X', '0x'))).toBe('aiagent')
  })
})

describe('the census is cut over a node as the resolver reads the chain', () => {
  it.each(VECTORS.map((vector) => [vector.id, vector] as const))('%s: the file is what the rule makes of the name, whole', async (_id, vector) => {
    const world = worldFor(vector, CUT_BLOCK)
    const { census } = await cutCensus(fakeCutChain(world), { block: CUT_BLOCK })
    expect(census).toEqual(await reference(world, CUT_BLOCK))
    expect(readCensus(JSON.parse(censusText(census)))).toEqual(census)
  })

  it('cuts several names together from one read of their history, and says what it read', async () => {
    const mainnet = VECTORS.filter((vector) => ['aiagent', 'visioned', 'jsunblaze', 'chaosroadsmint', 'ecdn', 'mason'].includes(vector.label))
    const worlds = mainnet.map((vector) => worldFor(vector, CUT_BLOCK))
    const together: World = { head: CUT_BLOCK, names: Object.assign({}, ...worlds.map((world) => world.names)), logs: [...new Map(worlds.flatMap((world) => world.logs).map((log) => [`${String(log.blockNumber)}:${String(log.logIndex)}`, log])).values()], implementation: IMPLEMENTATION }
    const said: string[] = []
    const { census, shared } = await cutCensus(fakeCutChain(together), { block: CUT_BLOCK }, (line) => said.push(line))
    expect(census).toEqual(await reference(together, CUT_BLOCK))
    expect(Object.keys(census.names)).toEqual(['aiagent', 'chaosroadsmint', 'ecdn', 'jsunblaze', 'visioned'])
    expect(shared.keys).toHaveLength(6)
    expect(said.some((line) => /^reading the registry and resolver logs of 6 names together/.test(line))).toBe(true)
    expect(said).toContain('aiagent: registry content counts')
  })

  it('writes the file as two-space JSON with a newline, so a cut at one block is one set of bytes', async () => {
    const world = worldFor(VECTORS.find((vector) => vector.label === 'ogslotaj7l') as Vector, CUT_BLOCK)
    const { census } = await cutCensus(fakeCutChain(world), { block: CUT_BLOCK })
    const text = censusText(census)
    expect(text.endsWith('}\n')).toBe(true)
    expect(text).toBe(`${JSON.stringify(JSON.parse(text), null, 2)}\n`)
    expect(Object.keys(JSON.parse(text))).toEqual(['format', 'block', 'blockHash', 'implementation', 'upgrades', 'names', 'wrapped', 'children'])
  })

  it('has no names, and reads no history, when no name has a content record', async () => {
    const world = worldFor(VECTORS.find((vector) => vector.label === 'ogfreeaj7l') as Vector, CUT_BLOCK)
    const { census, shared } = await cutCensus(fakeCutChain(world), { block: CUT_BLOCK })
    expect(census.names).toEqual({})
    expect(shared.keys).toEqual([])
  })

  it('stops when the nodes disagree about a log', async () => {
    const world = worldFor(VECTORS.find((vector) => vector.label === 'ogslotaj7l') as Vector, CUT_BLOCK)
    const left = world.logs.find((log) => sameAddress(log.address, REGISTRY)) as World['logs'][number]
    const wrong = { ...world, logs: world.logs.filter((log) => log !== left) }
    await expect(cutCensus(fakeCutChain(world, wrong), { block: CUT_BLOCK })).rejects.toBeInstanceOf(NodesDisagree)
  })

  it('stops when the nodes disagree about the block they cut at', async () => {
    const world = worldFor(VECTORS[0] as Vector, CUT_BLOCK)
    const tamper = (method: string, result: unknown): unknown => method === 'eth_getBlockByNumber' ? { ...(result as object), hash: `0x${'ab'.repeat(32)}` } : result
    await expect(cutCensus(fakeCutChain(world, world, tamper), { block: CUT_BLOCK })).rejects.toBeInstanceOf(NodesDisagree)
  })

  it('stops when the proxy runs another implementation, or the block is not there', async () => {
    const world = worldFor(VECTORS[0] as Vector, CUT_BLOCK)
    await expect(cutCensus(fakeCutChain({ ...world, implementation: `0x${'12'.repeat(20)}` }), { block: CUT_BLOCK })).rejects.toThrow('not the implementation this resolver is built for')
    const noBlock = (method: string, result: unknown): unknown => method === 'eth_getBlockByNumber' ? null : result
    await expect(cutCensus(fakeCutChain(world, world, noBlock), { block: CUT_BLOCK })).rejects.toThrow(/disagree about getBlock/)
  })

  it('stops when the proxy logged an upgrade the pin does not list', async () => {
    const world = worldFor(VECTORS[0] as Vector, CUT_BLOCK)
    world.logs.push({ address: '0x6023E55814DC00F094386d4eb7e17Ce49ab1A190', blockNumber: 20_000_000, logIndex: 1, topics: ['0xbc7cd75a20ee27fd9adebab32041f755214dbc6bffa90cc0225b39da2e5c2d3b', `0x${'0'.repeat(24)}${'ab'.repeat(20)}`] })
    await expect(cutCensus(fakeCutChain(world), { block: CUT_BLOCK })).rejects.toThrow('the proxy logged an upgrade at block 20000000 that the pin does not list')
  })

  it('stops, naming the transaction, when a node has none of a name\'s changes', async () => {
    const world = worldFor(VECTORS.find((vector) => vector.label === 'ogslotaj7l') as Vector, CUT_BLOCK)
    const tamper = (method: string, result: unknown): unknown => method === 'eth_getTransactionByHash' ? null : result
    await expect(cutCensus(fakeCutChain(world, world, tamper), { block: CUT_BLOCK })).rejects.toThrow(/disagree about getTransaction|have no transaction/)
    const bothMissing = chunkedChain(agreeingChain(...[1, 2].map((n) => nodeChain(`http://n${String(n)}.invalid`, { fetch: fakeNode(world, tamper), clock: instantClock(), gapMs: 0 })) as [ReturnType<typeof nodeChain>, ReturnType<typeof nodeChain>], ['A', 'B']))
    await expect(cutCensus(bothMissing, { block: CUT_BLOCK })).rejects.toThrow(/the nodes have no transaction 0x[0-9a-f]+, which logged a change of 0x[0-9a-f]+ at block \d+/)
  })
})

describe('the names whose registry slot holds a value, and the block both nodes call finalized', () => {
  it('finds the names with a value in the slot among those the registry logged since the floor', async () => {
    const world = worldFor(VECTORS.find((vector) => vector.label === 'ogslotaj7l') as Vector, CUT_BLOCK)
    const said: string[] = []
    expect(await slotLabels(fakeCutChain(world), CUT_BLOCK, (line) => said.push(line))).toEqual(['ogslotaj7l'])
    expect(said[0]).toMatch(/registry Changed logs from block 26400000, on 1 names this resolver can answer, 1 with a value in the registry's content slot/)
  })

  it('takes the lower of the two finalized blocks, and refuses a node that has none', async () => {
    const chain = (head: number | null) => ({ getBlock: () => Promise.resolve(head === null ? null : { number: head, hash: '0x', parentHash: '0x', timestamp: 1 }) }) as never
    expect(await sharedFinalized([chain(120), chain(100)])).toBe(100)
    await expect(sharedFinalized([chain(120), chain(null)])).rejects.toThrow('a node has no finalized block')
  })
})

describe('the shared read of every name is checked against the read of each', () => {
  const vector = VECTORS.find((one) => one.label === 'ogtxslaj7l') as Vector

  it('finds no difference in an honest read', async () => {
    const world = worldFor(vector, CUT_BLOCK)
    const chain = fakeCutChain(world)
    const { shared } = await cutCensus(chain, { block: CUT_BLOCK })
    const said: string[] = []
    expect(await validateShared(chain, shared, CUT_BLOCK, (line) => said.push(line))).toBe(0)
    expect(said.at(-1)).toBe('validation: the shared read equals the per-name read on every sampled range')
  })

  it('names a name and a range when the shared read left out a log', async () => {
    const chain = fakeCutChain(worldFor(vector, CUT_BLOCK))
    const { shared } = await cutCensus(chain, { block: CUT_BLOCK })
    const [key] = shared.keys
    const cut = { keys: shared.keys, logs: new Map([[(key as string).toLowerCase(), (shared.logs.get((key as string).toLowerCase()) ?? []).slice(1)]]) }
    const said: string[] = []
    expect(await validateShared(chain, cut, CUT_BLOCK, (line) => said.push(line))).toBe(1)
    expect(said.some((line) => line.startsWith(`MISMATCH ${key as string} blocks `))).toBe(true)
    expect(said.at(-1)).toBe('validation: 1 differences')
  })
})

describe('what the census pins', () => {
  it('lists the pinned upgrades and implementation, whatever the names', async () => {
    const { census } = await cutCensus(fakeCutChain(worldFor(VECTORS[0] as Vector, CUT_BLOCK)), { block: CUT_BLOCK })
    expect(census.implementation).toBe(IMPLEMENTATION)
    expect(census.upgrades.map((upgrade) => upgrade.implementation)).toEqual(UPGRADES.map((upgrade) => upgrade.implementation.toLowerCase()))
    expect(census.blockHash).toBe(`0x${CUT_BLOCK.toString(16).padStart(64, '0')}`)
    expect(ZERO_WORD).toHaveLength(66)
  })
})

const LATE_BLOCK = 26_712_000
const HOLDER = '0x1F44684Ef0458c56bf6cD7fE0b0b8a34Dd8F9d06'
const SELLER = '0xeb9cAC66a9334f26B7bA4488A3e725B9F7d394c9'
const UBEE_REGISTRAR = '0x5493B56282d2adfae137038c92Af3EA491c3d47B'
const slot = (byte: string): Hex => `0x${byte.repeat(32)}`
const [JBLAY_SLOT, UBNET_SLOT, UBEE_SLOT, SHOP] = [slot('b9'), slot('80'), slot('6e'), slot('77')]
const ME_CONTENT = 'ipfs://bafybeighpqve5n7scfluzop3xooqsg44quo2uj4i6lvvbix5qrd6ldyl5i'
const registrarOf = (byte: string): string => `0x${byte.repeat(20)}`
const [OTHER_CODE, OTHER_PARENT, DETACHED] = [registrarOf('a1'), registrarOf('a2'), registrarOf('a3')]
const token = (owner: string, texts: Record<string, string> = {}, generations = '1') => ({ owner, generation: generations, recordVersion: '1', texts })

/**
 * The names the chain has at block 26,710,865 in every way, and beside them one of each that is left out: `jblay` and `me.jblay` in the
 * OG.LIMO wrapper, `ubnet` there with a slot its seller wrote, `ubee` in the 2022 wrapper with a sub-name in its registrar.
 */
function everyWay (): World {
  const logs = [
    // The OG.LIMO wrapper: jblay wrote its slot through it, me.jblay has a text, ubnet's slot is its seller's.
    nameWrapped('jblay.og', 26_561_831), generationLog('jblay', 26_561_831), legacyLog('jblay', 26_589_969, JBLAY_SLOT), setContent('jblay', 26_589_969, JBLAY_SLOT, HOLDER, LIMO_WRAPPER),
    nameWrapped('me.jblay.og', 26_561_996), generationLog('me.jblay', 26_561_996), textLog('me.jblay', 26_585_278, 'contentHash', ME_CONTENT),
    setContent('ubnet', 26_580_922, UBNET_SLOT, SELLER), nameWrapped('ubnet.og', 26_642_541), generationLog('ubnet', 26_642_541),
    // Left out: no record, no owner any more, a node that is not the name's, and names the resolver does not answer.
    nameWrapped('clickads.og', 26_566_199), nameWrapped('gone.jblay.og', 26_566_200),
    nameWrapped('liar.jblay.og', 26_566_201, nodeOf('other.jblay')), nameWrapped('UP.jblay.og', 26_566_202), nameWrapped('name.eth', 26_566_203, nodeOf('name.eth')),
    // ubee: the holder wrote its slot before wrapping it; its registrar holds shop.
    setContent('ubee', 26_629_241, UBEE_SLOT, HOLDER), transferLog(70127n, HOLDER, 26_667_898),
    recordLog(UBEE_REGISTRAR, 'shop', 26_668_000, SHOP), recordLog(UBEE_REGISTRAR, 'empty', 26_668_001, ZERO_WORD as Hex), recordLog(UBEE_REGISTRAR, 'Upper', 26_668_002, SHOP),
    // Left out: other code, a parent the 2022 wrapper does not hold, a registrar the parent has not.
    recordLog(OTHER_CODE, 'shop', 26_668_003, SHOP), recordLog(OTHER_PARENT, 'shop', 26_668_004, SHOP), recordLog(DETACHED, 'shop', 26_668_005, SHOP),
    ...pinnedUpgradeLogs()
  ]
  const text = { contentHash: ME_CONTENT }
  return {
    head: LATE_BLOCK,
    implementation: IMPLEMENTATION,
    logs,
    names: {
      jblay: account(LIMO_WRAPPER, JBLAY_SLOT),
      ubnet: account(LIMO_WRAPPER, UBNET_SLOT),
      clickads: account(LIMO_WRAPPER),
      ubee: wrapped2022('ubee', HOLDER, 70127n, UBEE_SLOT, UBEE_REGISTRAR),
      plain: account(HOLDER)
    },
    limo: {
      jblay: token(HOLDER), 'me.jblay': token(HOLDER, text), ubnet: token(HOLDER), clickads: token(HOLDER),
      'gone.jblay': token(ZERO_ACCOUNT, text), 'other.jblay': token(HOLDER, text), 'UP.jblay': token(HOLDER, text)
    },
    registrars: {
      [UBEE_REGISTRAR]: { code: CHILD_CLONE_CODE, parent: keyOf('ubee'), content: { shop: SHOP, Upper: SHOP } },
      [OTHER_CODE]: { code: `${CHILD_CLONE_CODE}00`, parent: keyOf('ubee'), content: { shop: SHOP } },
      [OTHER_PARENT]: { code: CHILD_CLONE_CODE, parent: keyOf('plain'), content: { shop: SHOP } },
      [DETACHED]: { code: CHILD_CLONE_CODE, parent: keyOf('ubee'), content: { shop: SHOP } }
    }
  }
}

describe('the names of the OG.LIMO wrapper and of child registrars', () => {
  const cut = async (world: World = everyWay()) => {
    const said: string[] = []
    return { ...await cutCensus(wideCutChain(world), { block: LATE_BLOCK }, (line) => said.push(line)), said }
  }

  it('has an entry for each wrapper name with a record, and no other', async () => {
    const { census, said } = await cut()
    expect(census.wrapped).toEqual({
      jblay: { holder: HOLDER, generation: { block: 26_561_831, logIndex: 1 }, legacyContent: { block: 26_589_969, logIndex: 2, value: JBLAY_SLOT }, texts: {} },
      'me.jblay': { holder: HOLDER, generation: { block: 26_561_996, logIndex: 1 }, legacyContent: null, texts: { contentHash: { valueHash: hashOf(ME_CONTENT), log: { block: 26_585_278, logIndex: 3, valueHash: hashOf(ME_CONTENT) } } } }
    })
    expect(said).toContain('3 NameWrapped logs carry a name the resolver does not answer')
    // A node whose name's namehash is not the log's is refused too, so `liar.jblay` is under neither name.
    expect(Object.keys(census.wrapped)).not.toContain('liar.jblay')
  })

  it('keeps a slot its seller wrote, with its sender, and does not count it', async () => {
    const { census } = await cut()
    expect(census.names['ubnet']?.registry).toEqual({ value: UBNET_SLOT, set: { block: 26_580_922, logIndex: 0, by: SELLER }, counts: false, reason: 'registry-content-set-before-the-last-holder-change' })
    expect(census.names['ubnet']?.holderChange).toEqual({ block: 26_642_541, logIndex: 1 })
  })

  it('counts a slot written through the wrapper, and one the holder wrote before wrapping the name', async () => {
    const { census } = await cut()
    expect(census.names['jblay']?.registry).toMatchObject({ set: null, counts: true, reason: 'passes' })
    expect(census.names['ubee']?.registry).toMatchObject({ set: { by: HOLDER }, counts: true })
  })

  it('has an entry for a sub-name its parent\'s registrar holds content for, and says why each other is left out', async () => {
    const { census, said } = await cut()
    expect(census.children).toEqual({ 'shop.ubee': { registrar: UBEE_REGISTRAR, holder: HOLDER, transfer: { block: 26_667_898, logIndex: 0 }, record: { block: 26_668_000, logIndex: 0, value: SHOP } } })
    expect(said).toContain(`${OTHER_CODE}: not a child registrar this resolver reads (its code is neither pinned one)`)
    expect(said).toContain(`shop.plain: ${OTHER_PARENT} is not its parent's registrar, or holds nothing for it`)
    expect(said).toContain(`shop.ubee: ${DETACHED} is not its parent's registrar, or holds nothing for it`)
    expect(said).toContain(`empty.ubee: ${UBEE_REGISTRAR.toLowerCase()} is not its parent's registrar, or holds nothing for it`)
    expect(said.some((line) => line.endsWith('no sub-name the resolver answers'))).toBe(true)
  })

  it('leaves out a sub-name whose parent the wrapper holds no token for', async () => {
    const world = everyWay()
    world.names['ubee'] = { ...world.names['ubee'] as World['names'][string], ownerOf: null }
    expect((await cut(world)).census.children).toEqual({})
  })

  it('reads no child record from before its floor', async () => {
    const world = everyWay()
    world.logs = world.logs.map((log) => log.topics[0] === TOPICS.recordChanged ? { ...log, blockNumber: CHILD_RECORDS_FLOOR - 1 } : log)
    expect((await cut(world)).census.children).toEqual({})
  })

  it('cuts one set of bytes whatever order the nodes give the logs in, its names sorted', async () => {
    const first = censusText((await cut()).census)
    const again = censusText((await cut({ ...everyWay(), logs: [...everyWay().logs].reverse() })).census)
    expect(again).toBe(first)
    const census = readCensus(JSON.parse(first))
    for (const part of [census.names, census.wrapped, census.children]) expect(Object.keys(part)).toEqual(Object.keys(part).sort())
  })

  it('checks the shared reads of the wrapper and of the registrars against each name\'s own', async () => {
    const chain = wideCutChain(everyWay())
    const { shared } = await cut()
    const said: string[] = []
    expect(await validateShared(chain, shared, LATE_BLOCK, (line) => said.push(line))).toBe(0)
    const node = nodeOf('me.jblay')
    const id = `${UBEE_REGISTRAR.toLowerCase()}:${keyOf('shop')}`
    const short = {
      ...shared,
      limo: { ...shared.limo!, logs: new Map([...shared.limo!.logs, [node, shared.limo!.logs.get(node)!.slice(1)]]) },
      children: { ...shared.children!, logs: new Map([...shared.children!.logs, [id, []]]) }
    }
    expect(await validateShared(chain, short, LATE_BLOCK, (line) => said.push(line))).toBe(2)
    expect(said.some((line) => line.startsWith(`MISMATCH node ${node} blocks `))).toBe(true)
    expect(said.some((line) => line.startsWith(`MISMATCH registrar ${UBEE_REGISTRAR.toLowerCase()} label ${keyOf('shop')} blocks `))).toBe(true)
  })

  it('pins the topic it finds the wrapper\'s names by', () => {
    expect(TOPICS.nameWrapped).toBe(toEventSelector('event NameWrapped(bytes32 indexed node, string name, address indexed owner)'))
  })
})
