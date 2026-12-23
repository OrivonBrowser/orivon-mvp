import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, namehash, parseAbi, toHex } from 'viem'
import type { Hex } from 'viem'
import { packetToBytes } from 'viem/ens'
import { describe, expect, it } from 'vitest'
import { writeContenthash } from '../../../../../standards/record-writing.js'
import { MAX_NAME_CALL_LINE } from '../../../../coin-lib/eth/eth-facts.js'
import { PUBLISHED_UNKNOWN, resolverCall } from '../resolver-call.js'
import { bytesAnswer, describing, held, rowOf, sheetOf, UNKNOWN } from './world.js'
import type { ToldOptions } from './world.js'

const RESOLVER = `0x${'55'.repeat(20)}`
const NAME = 'garden.eth'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const IPFS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const MAYBE = 'Any inherited address and records stop applying once sent'
const UNCHECKED = 'The code of this contract was not checked'
const NOT_PUBLISHED = 'Not published here for this site: make sure you control it'
const UNPLACED = 'Change where a name points, which name the browser cannot tell'

const hashOf = (address: string): Uint8Array => {
  const encoded = writeContenthash(address, ['ipfs', 'bzz'])
  if (!encoded.ok) throw new Error(address)
  return encoded.bytes
}
const OLD = hashOf(IPFS)
const NEW = hashOf(`ipns://${KEY}`)
const abi = parseAbi(['function setContenthash(bytes name, bytes hash)'])
const bytesCall = (wire: Uint8Array, hash: Uint8Array): Uint8Array => hexToBytes(encodeFunctionData({ abi, functionName: 'setContenthash', args: [toHex(wire), toHex(hash)] }).slice(2))
const nameCall = (name: string, hash: Uint8Array = NEW): Uint8Array => bytesCall(packetToBytes(name), hash)

const sheet = async (data: Uint8Array, over: ToldOptions & { readonly fields?: { readonly value?: bigint }, readonly risk?: number } = {}) =>
  await sheetOf(data, { undeclared: true, content: bytesAnswer(OLD), world: {}, ...over, fields: { to: RESOLVER, ...over.fields } })
const chips = (facts: { readonly chips: ReadonlyArray<{ readonly text: string }> }): string[] => facts.chips.map((chip) => chip.text)

describe('a change made with the name written out, at a resolver nothing declares', () => {
  it('reads the name from the call, the new value from its bytes and the old one from the resolver itself', async () => {
    const { reading, asked } = await sheet(nameCall(NAME))
    expect(reading.facts.headline).toBe('Change where garden.eth points')
    expect(rowOf(reading, 'Name')).toBe(NAME)
    expect(rowOf(reading, 'Now')).toBe(`${IPFS} (not verified)`)
    expect(rowOf(reading, 'New')).toBe(`ipns://${KEY}`)
    expect(rowOf(reading, 'Resolver')).toBe(RESOLVER)
    expect(rowOf(reading, 'Network')).toBe('Ethereum (1)')
    expect(rowOf(reading, 'Fee')).toMatch(/^up to .* ETH$/)
    expect(rowOf(reading, 'Other records')).toBe(MAYBE)
    expect(rowOf(reading, 'Described by')).toBeUndefined()
    expect(chips(reading.facts)).toEqual(expect.arrayContaining([PUBLISHED_UNKNOWN, UNCHECKED]))
    expect(reading.note).toBe('[wallet] name call set-record read by its shape')
    expect(asked.map((read) => (read.args[0] as { to?: string }).to)).toEqual([RESOLVER])
  })

  it('asks the resolver through resolve(name, contenthash(node)), and marks what it answers even when the node proved it', async () => {
    const { asked, reading } = await sheet(nameCall(NAME), { proven: true })
    const data = toHex((asked[0]?.args[0] as { data: Uint8Array }).data)
    const resolve = parseAbi(['function resolve(bytes name, bytes data)'])
    const inner = encodeFunctionData({ abi: parseAbi(['function contenthash(bytes32 node)']), functionName: 'contenthash', args: [namehash(NAME)] })
    expect(data).toBe(encodeFunctionData({ abi: resolve, functionName: 'resolve', args: [toHex(packetToBytes(NAME)), inner] }))
    expect(rowOf(reading, 'Now')).toContain('(not verified)')
  })

  it('knows an address this browser published for the site, whatever case the list spells it, and says nothing of one it did not', async () => {
    const mine = await sheet(nameCall(NAME), { published: [`ipns://${KEY}`.toUpperCase().replace('IPNS://', 'ipns://')] })
    expect(rowOf(mine.reading, 'Published here')).toBe('Yes, for this site')
    expect(chips(mine.reading.facts)).not.toContain(NOT_PUBLISHED)
    const none = await sheet(nameCall(NAME), { published: [] })
    expect(rowOf(none.reading, 'Published here')).toBeUndefined()
    expect(chips(none.reading.facts)).toContain(NOT_PUBLISHED)
  })

  it('does not say an address was not published here when the browser handed no list', async () => {
    const unsaid = chips((await sheet(nameCall(NAME))).reading.facts)
    expect(unsaid).toContain(PUBLISHED_UNKNOWN)
    expect(unsaid).not.toContain(NOT_PUBLISHED)
  })

  it('says when a value removes where the name points, when it cannot read it, and what it cannot read of the old one', async () => {
    const removed = await sheet(nameCall(NAME, new Uint8Array()))
    expect(rowOf(removed.reading, 'New')).toBe('none')
    expect(chips(removed.reading.facts)).toContain('This removes where the name points')
    const odd = await sheet(nameCall(NAME, Uint8Array.of(0xe8, 0x01, 0xaa, 0xbb, 0xcc)), { content: bytesAnswer(Uint8Array.of(1, 2, 3)), published: [] })
    expect(rowOf(odd.reading, 'New')).toBe('a value the browser cannot read (0xe801aabbcc)')
    expect(rowOf(odd.reading, 'Now')).toBe('a value the browser cannot read (0x010203) (not verified)')
    expect(chips(odd.reading.facts)).toContain('The browser cannot read the new value')
    expect(rowOf(odd.reading, 'Published here')).toBeUndefined()
  })

  it('says it could not read the old value when the resolver does not answer as a resolver does, and keeps the new one', async () => {
    for (const over of [{ noViews: true }, { content: Uint8Array.of(1, 2, 3) }] as const) {
      const { reading } = await sheet(nameCall(NAME), over)
      expect(rowOf(reading, 'Now')).toBe('the browser could not read it')
      expect(chips(reading.facts)).toContain('The browser could not read what it holds now')
      expect(rowOf(reading, 'New')).toBe(`ipns://${KEY}`)
    }
  })

  it('keeps the risk the first reading had, as a change at a declared resolver does, and names no name the call changed', async () => {
    for (const risk of [2, 8, 10]) expect((await sheet(nameCall(NAME), { risk })).reading.risk, String(risk)).toBe(risk)
    expect((await sheet(nameCall(NAME))).reading.names).toBeUndefined()
  })

  it('reads the longest name there is, cut in the headline and whole in the row, within the sheet bound', async () => {
    const name = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(57)}.eth`
    const { reading } = await sheet(nameCall(name))
    expect(rowOf(reading, 'Name')).toBe(name)
    expect(reading.facts.headline).toBe(`Change where ${'a'.repeat(37)}... points`)
    for (const label of ['Name', 'Now', 'New', 'Fee', 'Resolver', 'Network']) expect(rowOf(reading, label), label).toBeDefined()
    expect(JSON.stringify(reading.facts.rows).length).toBeLessThan(MAX_NAME_CALL_LINE * 2)
  })

  it('draws the bytes of a name it cannot place, in another ending or in capitals, and asks no resolver', async () => {
    for (const name of ['site.com', 'Garden.eth', 'a b.eth', 'site.eth\u202e']) {
      const { reading, asked } = await sheet(nameCall(name))
      expect(reading.facts.headline, name).toBe(UNPLACED)
      expect(rowOf(reading, 'Name'), name).toBeUndefined()
      expect(rowOf(reading, 'Name, as the call spells it'), name).toBe(toHex(packetToBytes(name)))
      expect(chips(reading.facts)).toEqual(expect.arrayContaining(['The browser cannot tell which name this changes', UNCHECKED]))
      expect(asked).toEqual([])
    }
  })

  it('leaves a call that a declaration names to the declaration: one the providers do not confirm stays the unknown call', async () => {
    const declared = describing(held, { address: RESOLVER, functions: [{ signature: 'setContenthash(bytes,bytes)', shape: 'set-record', args: [{ role: 'name', as: 'dns-name' }, { role: 'value', as: 'contenthash' }], now: { signature: 'contenthash(bytes)', args: ['name'], returns: 'contenthash' } }] })
    const { reading } = await sheetOf(nameCall(NAME), { contract: declared, providers: () => [], fields: { to: RESOLVER } })
    expect(reading.note).not.toContain('by its shape')
    expect(reading.facts.headline).toMatch(UNKNOWN)
  })
})

describe('data that is not the canonical name call', () => {
  const word = (value: number): string => value.toString(16).padStart(64, '0')
  const good = toHex(nameCall(NAME)).slice(2)
  const at = (from: number, to: number, replacement: string): string => `${good.slice(0, from)}${replacement}${good.slice(to)}`
  const unreadable = (data: string, why: string): void => { expect(resolverCall(hexToBytes(data), 0n), why).toBeUndefined() }
  const ofWire = (wire: Uint8Array): string => `c5d7badd${encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], [toHex(wire), toHex(NEW)]).slice(2)}`
  const whole = packetToBytes(NAME)

  it('the canonical encoding is read, so the cases below are refused for what they are', () => {
    expect(ofWire(whole)).toBe(good)
    expect(resolverCall(hexToBytes(good), 0n)?.name).toBe(NAME)
  })

  it('is not read when the name is not one whole DNS name', () => {
    unreadable(ofWire(whole.subarray(0, whole.length - 1)), 'no terminator')
    unreadable(ofWire(Uint8Array.from([...whole, 0])), 'a zero after the terminator')
    unreadable(ofWire(Uint8Array.from([...whole, 1, 97, 0])), 'a second name after the first')
    unreadable(ofWire(Uint8Array.from([64, ...new Uint8Array(64).fill(97), 3, 101, 116, 104, 0])), 'a label of 64 bytes')
    unreadable(ofWire(Uint8Array.from([0, 3, 101, 116, 104, 0])), 'an empty first label')
    unreadable(ofWire(Uint8Array.from([...Array.from({ length: 4 }, () => [63, ...new Uint8Array(63).fill(97)]).flat(), 0])), 'a name of 256 bytes')
    unreadable(ofWire(new Uint8Array()), 'no name')
    unreadable(ofWire(Uint8Array.of(0)), 'the root')
  })

  it('is not read when the head, the padding or a length is not the canonical one', () => {
    unreadable(`${good}00`, 'a trailing byte')
    unreadable(good.slice(0, -2), 'a short end')
    unreadable(at(8, 8 + 64, word(0x60)), 'a first offset that is not the head size')
    unreadable(at(8 + 64, 8 + 128, word(0xa0)), 'a second offset that is not after the name')
    unreadable(at(8 + 128, 8 + 192, word(256)), 'a name length past the end')
    unreadable(at(8 + 192 + 62, 8 + 192 + 64, 'ff'), 'a padding that is not zero')
    unreadable(at(good.length - 2, good.length, '01'), 'a final padding that is not zero')
  })

  it('is not read when the value is longer than any address of the three kinds needs, when it sends coin, or under another selector', () => {
    expect(resolverCall(nameCall(NAME, new Uint8Array(128).fill(0xe8)), 0n)?.name).toBe(NAME)
    unreadable(toHex(nameCall(NAME, new Uint8Array(129).fill(0xe8))).slice(2), 'a value of 129 bytes')
    expect(resolverCall(nameCall(NAME), 1n)).toBeUndefined()
    unreadable(`c5d7bade${good.slice(8)}`, 'another selector')
  })

  it('leaves the facts of such a call as the unknown call they are', async () => {
    const { reading } = await sheet(hexToBytes(`${good}00`))
    expect(reading.facts.headline).toMatch(UNKNOWN)
    expect(reading.note).not.toContain('name call')
  })
})
