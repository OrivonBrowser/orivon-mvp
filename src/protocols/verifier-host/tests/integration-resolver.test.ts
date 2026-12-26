// What a host believes of an installed name resolver: its records pass the checks ENS records pass, its count and sizes are bounded, and
// the source the records name is its registry row's name, never a word of its reply. The reply here is hostile on purpose.

import { describe, expect, it, vi } from 'vitest'
import { varint } from 'multiformats'
import { bytesToHex } from 'viem'
import { writeContenthash } from '../../../standards/record-writing.js'
import { planWalk } from '../../resolution/walk.js'
import { ResolutionError } from '../../resolution/records.js'
import type { StepReport } from '../../resolution/progress.js'
import type { ContentPointer, NameRecord } from '../../resolution/records.js'
import { DEFAULT_WITH_IPFS, IPFS_INSTALLED_ROWS, NODE_ROW_ID as IPFS_NODE } from '../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { createRowAsker, recordsOfReply } from '../integration-resolver.js'
import type { RowAskerOptions } from '../integration-resolver.js'
import type { AskRow } from '../name-chain.js'
import { createNodeAsker, NodeCallFailed } from '../node-asker.js'
import type { NodeCall } from '../node-asker.js'
import type { FromHost, NameResolverEntry } from '../protocol.js'
import { dnslinkName, ethfsFile, ipfsContent, ipnsKey, swarmContent, wordOf } from '../../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ENTRY: NameResolverEntry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }
const SOURCE = { via: 'integration', provider: 'Fixture names', proven: false }

type Ask = (call: NodeCall, signal?: AbortSignal) => Promise<unknown>

const SIGNAL = new AbortController().signal

/** The row of `entry`, asked through `ask`. */
function rowOver (ask: Ask, overrides: Partial<RowAskerOptions> = {}, entry: NameResolverEntry = ENTRY): AskRow {
  return createRowAsker({ asker: { ask }, tunnel: undefined, allowLoopback: false, budgetMs: () => 45_000, log: () => {}, ...overrides })(entry)
}

const askOf = async (row: AskRow, name = 'site.fixturens', signal = SIGNAL, report?: Parameters<AskRow>[2], options?: Parameters<AskRow>[3]): Promise<Awaited<ReturnType<AskRow>>> => await row(name, signal, report, options)

const answering = (reply: unknown): Ask => async () => reply

describe('recordsOfReply, for the proof a reply says of itself', () => {
  const reply = (provenance: unknown): unknown => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [], ...(provenance === undefined ? {} : { provenance }) })
  const provenanceOf = async (given: unknown): Promise<unknown> => (await recordsOfReply(reply(given), ENTRY, false))[0]?.provenance

  it('is proven, at its block, when the reply says it proved the answer', async () => {
    expect(await provenanceOf({ by: 'x', proven: true, block: 18_000_000 })).toEqual({ ...SOURCE, proven: true, block: 18_000_000 })
    expect(await provenanceOf({ by: 'x', proven: true, block: 0 })).toEqual({ ...SOURCE, proven: true, block: 0 })
    expect(await provenanceOf({ by: 'x', proven: true, block: Number.MAX_SAFE_INTEGER })).toEqual({ ...SOURCE, proven: true, block: Number.MAX_SAFE_INTEGER })
  })

  it('is proven with no block when the reply names none', async () => {
    expect(await provenanceOf({ by: 'x', proven: true })).toEqual({ ...SOURCE, proven: true })
  })

  it('is unproven when the reply says so, says nothing or says anything that is not true', async () => {
    for (const given of [undefined, null, 'proven', [], {}, { by: 'x' }, { by: 'x', proven: false }, { by: 'x', proven: 'true' }, { by: 'x', proven: 1 }, { by: 'x', proven: null }]) {
      expect(await provenanceOf(given), JSON.stringify(given)).toEqual(SOURCE)
    }
  })

  it('is unproven, and never a failed call, when the block it names is not a safe whole number', async () => {
    for (const block of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, '5', null, [], {}]) {
      expect(await provenanceOf({ by: 'x', proven: true, block }), String(block)).toEqual(SOURCE)
    }
  })

  it('keeps the row\'s own name for a proven answer, qualified when the row is called like one of Orivon\'s own sources', async () => {
    const [record] = await recordsOfReply(reply({ by: 'Helios', proven: true, block: 7 }), { ...ENTRY, name: 'Helios' }, false)
    expect(record?.provenance).toEqual({ via: 'integration', provider: 'Helios (installed resolver)', proven: true, block: 7 })
  })
})

describe('recordsOfReply, for a reply that lies', () => {
  const hostile = {
    ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` },
    records: [
      { type: 'https', value: 'https://127.0.0.1/' },
      { type: 'rumour', value: 'whatever' },
      { type: 'ipfs', value: `ipfs://${CID}` },
      ...Array.from({ length: 10_000 }, () => ({ type: 'ipfs', value: `ipfs://${CID}` }))
    ],
    provenance: { by: 'Helios', proven: true, block: 5 }
  }

  it('names the registry row as the source, whatever provenance and provider the reply claims, and carries the proof the reply says', async () => {
    const records = await recordsOfReply({ ...hostile, provider: 'Helios', proven: false }, ENTRY, false)
    expect(records.length).toBeGreaterThan(0)
    for (const record of records) expect(record.provenance).toEqual({ ...SOURCE, proven: true, block: 5 })
  })

  it('refuses the loopback record, drops the unknown type and caps the list', async () => {
    const records = await recordsOfReply(hostile, ENTRY, false)
    expect(records.some((record) => record.pointer.kind === 'url')).toBe(false)
    expect(records.map((record) => record.type)).not.toContain('rumour')
    expect(records.length).toBeLessThanOrEqual(1 + 16)
    expect(records[0]).toMatchObject({ type: 'contenthash', pointer: ipfsContent(CID) })
  })

  it('reads at most sixteen records however many it was given, before any is parsed', async () => {
    const seen = vi.fn()
    const many = Array.from({ length: 10_000 }, (_, index) => ({ get type () { seen(index); return 'ipfs' }, value: `ipfs://${CID}` }))
    await recordsOfReply({ ownerDefault: null, records: many }, ENTRY, false)
    expect(seen).toHaveBeenCalledTimes(16)
  })

  it('names the resolver by the qualified name of its row when the row is called like one of Orivon\'s own sources', async () => {
    const [record] = await recordsOfReply({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }, { ...ENTRY, name: 'Helios' }, false)
    expect(record?.provenance).toEqual({ via: 'integration', provider: 'Helios (installed resolver)', proven: false })
  })
})

describe('recordsOfReply, the checks an ENS record passes', () => {
  const records = async (reply: unknown, allowLoopback = false): Promise<NameRecord[]> => await recordsOfReply(reply, ENTRY, allowLoopback)

  it('takes the default only as the pointer an ENS contenthash can be', async () => {
    const kinds = async (type: string, value: string): Promise<string[]> => (await records({ ownerDefault: { type, value }, records: [] })).map((record) => wordOf(record.pointer))
    expect(await kinds('ipfs', `ipfs://${CID}`)).toEqual(['ipfs'])
    expect(await kinds('ipns', 'ipns://docs.example')).toEqual(['dnslink'])
    expect(await kinds('arw', `ar://${'A'.repeat(43)}`)).toEqual(['arweave'])
    // Kinds a text record may name but a contenthash cannot, and a value that is not the type's own form.
    expect(await kinds('magnet', `magnet:?xt=urn:btih:${'0a'.repeat(20)}`)).toEqual([])
    expect(await kinds('https', 'https://site.example/')).toEqual([])
    expect(await kinds('ddoc', `sha256:${'ab'.repeat(32)}`)).toEqual([])
    expect(await kinds('ipfs', 'https://site.example/')).toEqual([])
    expect(await kinds('ipfs', `ipns://${CID}`)).toEqual([])
    expect(await kinds('bzz', `bzz://${'ab'.repeat(64)}`)).toEqual([])
  })

  it('takes an EthFS file as the default, written as `eth` with an `eth://` value or as the contenthash bytes the chain stores, and no other value as that type', async () => {
    const file = `0x${'ab'.repeat(20)}`
    const kinds = async (type: string, value: string): Promise<unknown[]> => (await records({ ownerDefault: { type, value }, records: [] })).map((record) => record.pointer)
    expect(await kinds('eth', `eth://${file}`)).toEqual([ethfsFile(file)])
    expect(await kinds('eth', `ipfs://${CID}`)).toEqual([])
    expect(await kinds('eth', 'eth://not-an-address')).toEqual([])
    const stored = bytesToHex(new TextEncoder().encode(`eth://${file}`))
    expect((await records({ ownerDefault: null, records: [{ type: 'contentHash', value: stored }] })).map((record) => [record.type, record.pointer])).toEqual([['contenthash', ethfsFile(file)]])
  })

  it('takes a web3 record as the contract that serves the name, in the form NAMES_0_2 writes it, and a default of that type too', async () => {
    const address = `0x${'ab'.repeat(20)}`
    const found = await records({ ownerDefault: { type: 'web3', value: `web3://${address}` }, records: [{ type: 'web3', value: `web3://${address}:333` }, { type: 'ipfs', value: `ipfs://${CID}` }] })
    expect(found.map((record) => [record.type, record.key, record.pointer])).toEqual([
      ['contenthash', undefined, { kind: 'web3', address, chain: 'eth' }],
      ['web3', 'contentcontract', { kind: 'web3', address, chain: 'es-m' }],
      ['ipfs', 'content.ipfs', ipfsContent(CID)]
    ])
    for (const record of found) expect(record.provenance).toEqual(SOURCE)
  })

  it('drops a web3 record that is no contract, and a default of that type that is not the form its type writes, and keeps one on another chain with its chain', async () => {
    const address = `0x${'ab'.repeat(20)}`
    const reply = (ownerDefault: unknown, values: readonly string[]): unknown => ({ ownerDefault, records: values.map((value) => ({ type: 'web3', value })) })
    expect(await records(reply(null, ['vitalik.eth', `web3://${address}/index.html`, `web3://${address}?x=1`, '', `web3://${address.slice(0, -1)}`]))).toEqual([])
    expect((await records(reply(null, [`web3://${address}:10`]))).map((record) => record.pointer)).toEqual([{ kind: 'web3', address, chain: '10' }])
    expect(await records(reply({ type: 'web3', value: address }, []))).toEqual([])
  })

  it('gives the default the type of the Site Owner Default and a text record the key ENS reads it from', async () => {
    const found = await records({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [{ type: 'ipfs', value: `ipfs://${CID}` }, { type: 'https', value: 'https://site.example/' }] })
    expect(found.map((record) => [record.type, record.key])).toEqual([['contenthash', undefined], ['ipfs', 'content.ipfs'], ['https', 'content.https']])
  })

  it('drops a record its parser refuses, a value too long to be one, and a type ENS has no key for', async () => {
    const found = await records({
      ownerDefault: null,
      records: [
        { type: 'ipfs', value: 'not a cid' },
        { type: 'ipfs', value: `ipfs://${CID}`.padEnd(2049, 'a') },
        { type: 'link', value: 'https://site.example/' },
        { type: 'contentHash', value: `ipfs://${CID}` },
        { type: 'contenthash', value: '0xe30101' },
        { type: 'contenthash', value: `ipfs://${CID}` },
        { type: 5, value: 'x' },
        { type: 'ipfs', value: 5 },
        'ipfs',
        null,
        { type: 'https', value: 'https://user:secret@site.example/' },
        { type: 'https', value: 'https://site.example:8443/' },
        { type: 'http', value: 'http://192.168.0.1/' },
        { type: 'https', value: 'https://printer.local/' },
        { type: 'https', value: 'https://site.example/' }
      ]
    })
    expect(found.map((record) => record.pointer.kind === 'url' ? record.pointer.url : record.pointer.kind)).toEqual(['https://site.example/'])
  })

  it('honours a server on this computer only where the build allows it', async () => {
    const reply = { ownerDefault: null, records: [{ type: 'https', value: 'https://127.0.0.1/' }] }
    expect(await records(reply)).toEqual([])
    expect(await records(reply, true)).toHaveLength(1)
  })

  it.each([undefined, null, 'records', 5, [], { ownerDefault: null }, { ownerDefault: null, records: 'ipfs' }, { ownerDefault: null, records: {} }])('refuses %j, which is not a reply with records', async (reply) => {
    await expect(records(reply)).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

describe('recordsOfReply, a contentHash record', () => {
  const records = async (reply: unknown): Promise<NameRecord[]> => await recordsOfReply(reply, ENTRY, false)
  const hashes = async (...values: readonly string[]): Promise<NameRecord[]> => await records({ ownerDefault: null, records: values.map((value) => ({ type: 'contentHash', value })) })
  const pointers = async (...values: readonly string[]): Promise<unknown[]> => (await hashes(...values)).map((record) => record.pointer)

  /** The contenthash of `address` as the chain stores it (EIP-1577), written the way a resolver for a name registry hands it over. */
  const hexOf = (address: string): string => {
    const encoded = writeContenthash(address, ['ipfs', 'bzz'])
    if (!encoded.ok) throw new Error(`${address} has no contenthash`)
    return bytesToHex(encoded.bytes)
  }
  /** A value that is a protocol code and then `body`, which `hexOf` cannot spell: an Arweave id, a DNSLink name, a codec Orivon does not read. */
  const varintOf = (value: number): Uint8Array => varint.encodeTo(value, new Uint8Array(varint.encodingLength(value)))
  const coded = (code: number, body: Uint8Array): string => bytesToHex(new Uint8Array([...varintOf(code), ...body]))
  const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
  const SWARM = 'ab'.repeat(32)
  // The worked examples of EIP-1577: the IPFS one holds the CIDv0 Qm... in its first form, which Orivon keeps as the CIDv1 of the same content.
  const EIP_1577_IPFS = '0xe3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f'
  const EIP_1577_SWARM = '0xe40101fa011b20d1de9994b4d039f6548d191eb26786769f580809256b4685ef316805265ea162'

  it('keeps the bytes the chain stores as the Site Owner Default, credited to the registry row, with no key of a text record', async () => {
    const found = await hashes(hexOf(`ipfs://${CID}`))
    expect(found).toEqual([{ type: 'contenthash', pointer: ipfsContent(CID), provenance: SOURCE }])
    expect(await pointers(EIP_1577_IPFS)).toEqual([ipfsContent('bafybeibj6lixxzqtsb45ysdjnupvqkufgdvzqbnvmhw2kf7cfkesy7r7d4')])
    expect(await pointers(EIP_1577_SWARM)).toEqual([swarmContent('bah5acgza2hpjtffu2a47mvendeplez4go2pvqcajevvunbppgfuakjs6ufra')])
  })

  it('reads an IPNS key, a DNSLink name, a Swarm hash and an Arweave id as an ENS contenthash does, and in either case of hexadecimal digit', async () => {
    const dnslink = coded(0xe5, new Uint8Array([0x01, 0x55, 0x00, 'docs.example'.length, ...new TextEncoder().encode('docs.example')]))
    const arweave = coded(0xb29910, new Uint8Array(32).fill(7))
    const found = await pointers(hexOf(`ipns://${KEY}`), dnslink, hexOf(`bzz://${SWARM}`), arweave, hexOf(`ipfs://${CID}`).toUpperCase().replace('0X', '0x'))
    expect(found.map((pointer) => wordOf(pointer as ContentPointer))).toEqual(['ipns-key', 'dnslink', 'swarm', 'arweave', 'ipfs'])
    expect(found[0]).toEqual(ipnsKey(KEY))
    expect(found[1]).toEqual(dnslinkName('docs.example'))
    expect(found[4]).toEqual(ipfsContent(CID))
  })

  it('drops an empty value, malformed hexadecimal, bytes no contenthash is and a codec this build does not read', async () => {
    expect(await pointers(
      '0x',
      '0xe3010',
      '0xe3zz',
      'e3010170122029f2d17be6139079dc48696d1f582a8530eb9805b561eda517e22a892c7e3f1f',
      `0X${EIP_1577_IPFS.slice(2)}`,
      ` ${EIP_1577_IPFS}`,
      `${EIP_1577_IPFS} `,
      `ipfs://${CID}`,
      '0xe301',
      '0xe3010170',
      '0xe40101fa011b20ab',
      coded(0xb29910, new Uint8Array(31)),
      coded(0x01bc, new Uint8Array(10).fill(1)),
      coded(0xb19910, new Uint8Array(32).fill(1)),
      coded(0xe7, new Uint8Array(4)),
      `0x${'00'.repeat(1100)}`
    )).toEqual([])
  })

  it('reads a hexadecimal value of at most the length a text record may have, and none longer', async () => {
    // An IPFS content id whose identity hash holds `size` bytes is a whole contenthash of `2 * size + 12` hexadecimal digits or so.
    const sized = (size: number): string => coded(0xe3, new Uint8Array([0x01, 0x70, 0x00, ...varintOf(size), ...new Uint8Array(size).fill(9)]))
    expect(sized(1000).length).toBeLessThanOrEqual(2048)
    expect(sized(1020).length).toBeGreaterThan(2048)
    expect((await pointers(sized(1000))).map((pointer) => wordOf(pointer as ContentPointer))).toEqual(['ipfs'])
    expect(await pointers(sized(1020))).toEqual([])
  })

  it('puts the default first, then each contenthash and each text record in the order the resolver gave them, and loads a repeated pointer once', async () => {
    const found = await records({
      ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` },
      records: [
        { type: 'contentHash', value: hexOf(`bzz://${SWARM}`) },
        { type: 'ipfs', value: `ipfs://${CID}` },
        { type: 'contentHash', value: hexOf(`ipfs://${CID}`) }
      ]
    })
    expect(found.map((record) => [record.type, wordOf(record.pointer)])).toEqual([['contenthash', 'ipfs'], ['contenthash', 'swarm'], ['ipfs', 'ipfs'], ['contenthash', 'ipfs']])
    // The IPFS node and the Swarm reader are rows of their packages, installed-style rows that a profile holds On, the Swarm one after the IPFS node.
    const swarmRow = 'https://swarm.orivon.eth#swarm@bzz'
    const order = DEFAULT_WITH_IPFS.flatMap((row) => row.id === IPFS_NODE ? [row, { id: swarmRow, mode: 'on' as const }] : [row])
    const plan = planWalk(found, order, { gathered: new Set([IPFS_NODE, swarmRow]), installed: { ...IPFS_INSTALLED_ROWS, [swarmRow]: { type: 'bzz', name: 'Swarm node' } } })
    expect(plan.steps.map((step) => step.kind === 'try' ? [step.row, wordOf(step.record.pointer)] : [step.row, 'ask'])).toEqual([[IPFS_NODE, 'ipfs'], [swarmRow, 'swarm']])
  })

  it('counts a contentHash record among the sixteen read, before any is decoded', async () => {
    const seen = vi.fn()
    const many = Array.from({ length: 10_000 }, (_, index) => ({ type: 'contentHash', get value () { seen(index); return EIP_1577_IPFS } }))
    expect(await records({ ownerDefault: null, records: many })).toHaveLength(16)
    expect(seen).toHaveBeenCalledTimes(16)
  })

  it('is no record for a contentHash given as a number or with no text, as for any other type', async () => {
    expect(await records({ ownerDefault: null, records: [{ type: 'contentHash', value: 5 }, { type: 'contentHash' }, { type: 'contentHash', value: null }] })).toEqual([])
  })
})

describe('the row of an installed resolver', () => {
  it('asks the resolver through its handle, for the load of the name, over NAMES_0_1 unless the row says a higher code', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    await askOf(rowOver(ask))
    await askOf(rowOver(ask, {}, { ...ENTRY, handle: 'r2', code: 'NAMES_0_3' }))
    expect(ask.mock.calls.map(([call]) => [call.code, call.fn, call.provider, call.args[0], call.onBehalfOf])).toEqual([
      ['NAMES_0_1', 'resolve', 'r1', 'site.fixturens', 'load of site.fixturens'],
      ['NAMES_0_3', 'resolve', 'r2', 'site.fixturens', 'load of site.fixturens']
    ])
  })

  it('asks in the page lane for a question made for a page the person opened, and in none for any other', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    const row = rowOver(ask)
    await askOf(row, 'site.fixturens', SIGNAL, undefined, { lane: 'page' })
    await askOf(row, 'other.fixturens', SIGNAL, undefined, { ccipRead: false })
    await askOf(row, 'plain.fixturens')
    expect(ask.mock.calls.map(([call]) => call.lane)).toEqual(['page', undefined, undefined])
    expect(ask.mock.calls.slice(1).every(([call]) => !Object.keys(call).includes('lane'))).toBe(true)
  })

  it('answers the records of a reply, credited to the registry row and to nobody else', async () => {
    const answer = await askOf(rowOver(answering({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] })))
    expect(answer).toMatchObject({ kind: 'records', answeredBy: 'name-resolver', records: [{ provenance: SOURCE }] })
  })

  it('answers a name whose only record is the contenthash the chain stores, and fails a name whose only record is one Orivon cannot read', async () => {
    const hash = bytesToHex(new Uint8Array([0xe3, 0x01, 0x01, 0x70, 0x12, 0x20, ...new Uint8Array(32).fill(3)]))
    const answer = await askOf(rowOver(answering({ ownerDefault: null, records: [{ type: 'contentHash', value: hash }] })))
    expect(answer).toMatchObject({ kind: 'records', answeredBy: 'name-resolver', records: [{ type: 'contenthash', pointer: { kind: 'content', type: 'ipfs' }, provenance: SOURCE }] })
    await expect(askOf(rowOver(answering({ ownerDefault: null, records: [{ type: 'contentHash', value: '0x' }] })))).rejects.toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, answered something Orivon cannot use' })
  })

  it('answers a name nobody has records for with a nothing, and a name it could not be asked about with a failure', async () => {
    expect(await askOf(rowOver(answering({ ownerDefault: null, records: [] })))).toEqual({ kind: 'nothing' })
    const down: Ask = async () => { throw new NodeCallFailed('timeout', 'slow') }
    await expect(askOf(rowOver(down))).rejects.toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, did not answer in time' })
    const broken: Ask = async () => { throw new NodeCallFailed('unavailable', 'down') }
    await expect(askOf(rowOver(broken))).rejects.toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, could not answer' })
  })

  it('is a failure of "unavailable" that names the row, without asking, when main marked it as one this browser cannot ask', async () => {
    const ask = vi.fn<Ask>()
    await expect(askOf(rowOver(ask, {}, { ...ENTRY, unaskable: true }))).rejects.toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, is one this browser cannot ask' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('keeps nothing between names or partitions: every question asks again', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    const row = rowOver(ask)
    await askOf(row)
    await askOf(row)
    expect(ask).toHaveBeenCalledTimes(2)
  })

  it('finds nothing for a host the names standard cannot be asked about, without asking, so the walk goes on to the next row', async () => {
    const ask = vi.fn<Ask>()
    expect(await askOf(rowOver(ask), 'under_score.fixturens')).toEqual({ kind: 'nothing' })
    expect(ask).not.toHaveBeenCalled()
  })

  it('gives the call the time the route allows a name, never more than a call may take', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    await askOf(rowOver(ask, { budgetMs: () => 12_000 }))
    await askOf(rowOver(ask, { budgetMs: () => 400_000 }))
    expect(ask.mock.calls.map(([call]) => call.deadlineMs)).toEqual([12_000, 30_000])
  })

  it('stops at once when the load is given up, and does not count that as a failure of the resolver', async () => {
    const controller = new AbortController()
    const ask: Ask = async (_call, signal) => await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) })
    const pending = askOf(rowOver(ask), 'site.fixturens', controller.signal)
    controller.abort(new Error('gone'))
    await expect(pending).rejects.toThrow('gone')
  })

  it('hands the call the report it is given and no other', async () => {
    const given: unknown[] = []
    const ask: Ask = async (call) => { given.push(call.report); return { ownerDefault: null, records: [] } }
    const report = (): void => {}
    await askOf(rowOver(ask), 'site.fixturens', SIGNAL, report)
    await askOf(rowOver(ask))
    expect(given).toEqual([report, undefined])
  })
})

describe('the row of an installed resolver, in a tunnel\'s profile', () => {
  it('is asked, and main is told the tunnel the call is made for, for a resolver that opens no connection of its own', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }))
    expect(await askOf(rowOver(ask, { tunnel: 'socks5' }))).toMatchObject({ kind: 'records' })
    expect(ask.mock.calls[0]?.[0]).toMatchObject({ route: 'socks5', onBehalfOf: 'load of site.fixturens' })
  })

  it('says no tunnel for a website on the direct route', async () => {
    const ask = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    await askOf(rowOver(ask))
    expect(ask.mock.calls[0]?.[0]).not.toHaveProperty('route')
  })

  it('answers unavailable, without asking, for one that opens a connection of its own: it leaves by a route that is not the tunnel\'s', async () => {
    const ask = vi.fn<Ask>()
    const reaching = { ...ENTRY, reaches: true }
    await expect(askOf(rowOver(ask, { tunnel: 'nym' }, reaching))).rejects.toMatchObject({ failure: 'unavailable', message: '.fixturens names do not open through a tunnel yet' })
    await expect(askOf(rowOver(ask, { tunnel: 'nym' }, { ...reaching, namespace: '*' }))).rejects.toMatchObject({ message: 'These names do not open through a tunnel yet' })
    expect(ask).not.toHaveBeenCalled()
    const nothing = vi.fn<Ask>(async () => ({ ownerDefault: null, records: [] }))
    await expect(askOf(rowOver(nothing, { tunnel: undefined }, reaching))).resolves.toEqual({ kind: 'nothing' })
    expect(nothing).toHaveBeenCalledTimes(1)
  })
})

describe('a reply that held records and kept none', () => {
  const refused = [
    ['a URL on a private address', { ownerDefault: null, records: [{ type: 'https', value: 'https://127.0.0.1/' }] }],
    ['a record of a type nobody has', { ownerDefault: null, records: [{ type: 'rumour', value: 'whatever' }] }],
    ['a default no parser reads', { ownerDefault: { type: 'ipfs', value: 'not a pointer' }, records: [] }],
    ['a link, which a resolver may not say', { ownerDefault: null, records: [{ type: 'link', value: 'ipfs://x' }] }]
  ] as const

  it.each(refused)('is a failure of the row, never a nothing, when it is %s: the name does not go on to the engine', async (_what, reply) => {
    await expect(askOf(rowOver(answering(reply)))).rejects.toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, answered something Orivon cannot use' })
  })

  it('is a nothing when it held no record at all', async () => {
    expect(await askOf(rowOver(answering({ ownerDefault: null, records: [] })))).toEqual({ kind: 'nothing' })
    expect(await askOf(rowOver(answering({ records: [] })))).toEqual({ kind: 'nothing' })
  })

  it('is an answer when one record of the reply is kept', async () => {
    expect(await askOf(rowOver(answering({ ownerDefault: null, records: [{ type: 'rumour', value: 'x' }, { type: 'ipfs', value: `ipfs://${CID}` }] })))).toMatchObject({ kind: 'records' })
  })
})

describe('a reply that comes after the deadline', () => {
  it('is a timeout, and is never mounted', async () => {
    vi.useFakeTimers()
    try {
      const posted: FromHost[] = []
      const asker = createNodeAsker((message) => { posted.push(message) })
      const row = createRowAsker({ asker, tunnel: undefined, allowLoopback: false, budgetMs: () => 5_000, log: () => {} })(ENTRY)
      const outcome = askOf(row).then(() => 'mounted', (error: unknown) => error)
      const call = posted[0]
      expect(call).toMatchObject({ type: 'code-call', code: 'NAMES_0_1', fn: 'resolve', args: ['site.fixturens'], provider: 'r1', deadlineMs: 5_000 })
      await vi.advanceTimersByTimeAsync(5_001)
      asker.reply({ type: 'code-reply', id: (call as { id: number }).id, ok: true, value: { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] } })
      const error = await outcome
      expect(error).toBeInstanceOf(ResolutionError)
      expect(error).toMatchObject({ failure: 'unavailable', message: 'your name resolver, Fixture names, did not answer in time' })
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the addresses of a reply', () => {
  const ADDRESS_ENTRY: NameResolverEntry = { ...ENTRY, code: 'NAMES_0_3' }
  const addresses = { ownerDefault: null, records: [{ type: 'ipv4', value: '93.184.216.34' }, { type: 'ipv6', value: '2606:2800:220:1:248:1893:25c8:1946' }] }

  it('are an answer from a row asked over NAMES_0_3, each in its one spelling', async () => {
    expect(await askOf(rowOver(answering(addresses), {}, ADDRESS_ENTRY))).toEqual({ kind: 'addresses', addresses: ['93.184.216.34', '2606:2800:220:1:248:1893:25c8:1946'], answeredBy: 'name-resolver' })
    const spelled = { ownerDefault: null, records: [{ type: 'ipv6', value: '2606:2800:0220:0001:0248:1893:25C8:1946' }, { type: 'ipv4', value: '93.184.216.34' }, { type: 'ipv4', value: '93.184.216.34' }] }
    expect(await askOf(rowOver(answering(spelled), {}, ADDRESS_ENTRY))).toMatchObject({ addresses: ['2606:2800:220:1:248:1893:25c8:1946', '93.184.216.34'] })
  })

  it('are not an answer of a row asked over NAMES_0_2 or NAMES_0_1, which has no standard to say them in: the reply is one Orivon cannot use, not a nothing', async () => {
    for (const code of [undefined, 'NAMES_0_1', 'NAMES_0_2'] as const) {
      const entry: NameResolverEntry = { ...ENTRY, ...(code === undefined ? {} : { code }) }
      await expect(askOf(rowOver(answering(addresses), {}, entry))).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('Fixture names') })
    }
  })

  it('that are not written as the standard writes them are left out on their own, and a reply none of whose records is left is one Orivon cannot use', async () => {
    const forms = { ownerDefault: null, records: [{ type: 'ipv4', value: '2130706433' }, { type: 'ipv4', value: '0x7f.1' }, { type: 'ipv4', value: '01.2.3.4' }, { type: 'ipv6', value: '[::1]' }, { type: 'ipv4', value: 'example.com' }, { type: 'ipv4', value: 5 }] }
    await expect(askOf(rowOver(answering(forms), {}, ADDRESS_ENTRY))).rejects.toMatchObject({ failure: 'unavailable' })
    expect(await askOf(rowOver(answering({ ...forms, records: [...forms.records, { type: 'ipv4', value: '93.184.216.34' }] }), {}, ADDRESS_ENTRY))).toMatchObject({ addresses: ['93.184.216.34'] })
  })

  it('give way to content in the same reply: the content is the answer, the addresses are dropped, and the log says so once', async () => {
    const log = vi.fn<(message: string) => void>()
    const both = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: addresses.records }
    const row = rowOver(answering(both), { log }, ADDRESS_ENTRY)
    expect(await askOf(row)).toMatchObject({ kind: 'records' })
    expect(await askOf(row)).toMatchObject({ kind: 'records' })
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0]?.[0]).toContain('Fixture names')
  })

  it('are read from at most sixteen records, counted before any is read', async () => {
    const seen = vi.fn()
    const many = Array.from({ length: 10_000 }, (_, index) => ({ get type () { seen(index); return 'ipv4' }, value: '93.184.216.34' }))
    await askOf(rowOver(answering({ ownerDefault: null, records: many }), {}, ADDRESS_ENTRY))
    expect(seen.mock.calls.length).toBeLessThanOrEqual(32)
  })
})
