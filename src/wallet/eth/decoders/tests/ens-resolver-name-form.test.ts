import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, parseAbi, serializeTransaction, toHex } from 'viem'
import type { Hex, TransactionSerializable } from 'viem'
import { namehash, packetToBytes } from 'viem/ens'
import { describe, expect, it } from 'vitest'
import { encodeContenthash } from '../../../../protocols/resolution/contenthash-encode.js'
import { ethPayload } from '../../../sign-payloads/eth.js'
import { dnsNameOf, isDnsName } from '../../eth-contenthash.js'
import { createEthDecoder, decodeEth } from '../../eth-decoder.js'
import { MAX_FACTS_LINE } from '../../eth-facts.js'
import { MAX_CHIP } from '../../../../main/shell/confirm-sheet/confirm-spec.js'
import type { EthDecoderContext } from '../../eth-decoder.js'
import { INHERITED_WORDS, MAYBE_INHERITED_WORDS } from '../ens-resolver.js'
import type { NameChangeContext } from '../ens-resolver.js'

const RESOLVER = '0x2222222222222222222222222222222222222222'
const OTHER = '0x1111111111111111111111111111111111111111'
const NAME = 'site.eth'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const IPFS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const NAME_SELECTOR = '0xc5d7badd'

const nodeAbi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const nameAbi = parseAbi(['function setContenthash(bytes dnsName, bytes hash)'])
const base = { type: 'eip1559', chainId: 1, nonce: 3, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const

const hashOf = (address: string): Hex => {
  const encoded = encodeContenthash(address)
  if (!encoded.ok) throw new Error(address)
  return `0x${Buffer.from(encoded.bytes).toString('hex')}`
}

function payload (data: Hex, fields: { to?: string, value?: bigint } = {}): Uint8Array {
  const tx = { ...base, to: (fields.to ?? RESOLVER) as Hex, data, value: fields.value ?? 0n } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(tx).slice(2)))
}

const nodeCall = (name: string, hash: Hex): Hex => encodeFunctionData({ abi: nodeAbi, functionName: 'setContenthash', args: [namehash(name), hash] })
const nameCall = (name: string, hash: Hex): Hex => encodeFunctionData({ abi: nameAbi, functionName: 'setContenthash', args: [toHex(packetToBytes(name)), hash] })
const callOfBytes = (name: Uint8Array, hash: Hex): Hex => encodeFunctionData({ abi: nameAbi, functionName: 'setContenthash', args: [toHex(name), hash] })

function context (over: Partial<NameChangeContext> = {}): EthDecoderContext {
  return { nameChange: { name: NAME, resolver: RESOLVER, previous: hexToBytes(hashOf(IPFS).slice(2)), previousProven: true, published: [`ipns://${KEY}`], ...over } }
}

const line = (data: Hex, ctx: EthDecoderContext = context(), fields: Parameters<typeof payload>[1] = {}): string => {
  const facts = createEthDecoder(ctx)(payload(data, fields))
  expect(facts, 'the payload is read').not.toBeNull()
  return facts as string
}
const parts = (facts: string): string[] => facts.split(' | ')
const row = (facts: string, label: string): string | undefined => parts(facts).find((part) => part.startsWith(`${label}: `))?.slice(label.length + 2)
const NOT_NAMED = 'Change where a name points, which name the browser cannot tell'

describe('the DNS wire format of a name', () => {
  it('is the one viem writes, for every name the decoder accepts', () => {
    for (const name of ['site.eth', 'a.eth', 'www.site.eth', 'a-b_c.d0.eth', `${'a'.repeat(63)}.eth`, `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.eth`]) {
      expect(bytesToHex(dnsNameOf(name) as Uint8Array), name).toBe(bytesToHex(packetToBytes(name)))
    }
  })

  it('is refused for a label of nothing or of 64 bytes, a name over 255 bytes and a character outside the set', () => {
    for (const name of ['', '.eth', 'a..eth', `${'a'.repeat(64)}.eth`, `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.eth`, 'Site.eth', 'a b.eth', 'site.eth‮']) {
      expect(dnsNameOf(name), name).toBeNull()
    }
  })

  it('is recognized only whole: labels of 1 to 63 bytes, the zero that ends it, and nothing after', () => {
    const whole = packetToBytes(NAME)
    expect(isDnsName(whole)).toBe(true)
    const wrong: Record<string, Uint8Array> = {
      'no terminator': whole.subarray(0, whole.length - 1),
      'a byte after the terminator': Uint8Array.from([...whole, 0]),
      'a label after the terminator': Uint8Array.from([...whole, 1, 97, 0]),
      'a label that runs past the end': Uint8Array.from([9, 97, 0]),
      'a label of 64 bytes': Uint8Array.from([64, ...new Uint8Array(64).fill(97), 0]),
      'the root alone': Uint8Array.from([0]),
      'nothing': new Uint8Array(0),
      'a name of 256 bytes': Uint8Array.from([...Array.from({ length: 4 }, () => [63, ...new Uint8Array(63).fill(97)]).flat(), 0])
    }
    for (const [what, bytes] of Object.entries(wrong)) expect(isDnsName(bytes), what).toBe(false)
  })
})

describe('a change made with the name written out, as ENSv2 resolvers take it', () => {
  it('reads the same as the change made with its node: the name, what it points at now and what it will, the fee and the resolver', () => {
    const hash = hashOf(`ipns://${KEY}`)
    const byName = line(nameCall(NAME, hash))
    expect(byName).toBe(line(nodeCall(NAME, hash)))
    expect(parts(byName)[0]).toBe('Change where site.eth points')
    expect(row(byName, 'Name')).toBe(NAME)
    expect(row(byName, 'Now')).toBe(IPFS)
    expect(row(byName, 'New')).toBe(`ipns://${KEY}`)
    expect(row(byName, 'Published here')).toBe('Yes, for this site')
    expect(row(byName, 'Resolver')).toBe(RESOLVER)
  })

  it('shows a hash it cannot read, an empty one and one not published here exactly as the node form shows them', () => {
    for (const hash of ['0x', '0xe801aabbcc', hashOf(IPFS), hashOf(`bzz://${'ab'.repeat(32)}`)] as Hex[]) {
      expect(line(nameCall(NAME, hash)), hash).toBe(line(nodeCall(NAME, hash)))
    }
  })

  it('reads the longest name there is', () => {
    const name = `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(57)}.eth`
    expect(name.length).toBeLessThanOrEqual(253)
    const facts = line(nameCall(name, hashOf(`ipns://${KEY}`)), context({ name }))
    expect(row(facts, 'Name')).toBe(name)
  })

  it('is shown as a call whose name the browser cannot place, with the bytes of its name, when no context is given', () => {
    const facts = decodeEth(payload(nameCall(NAME, hashOf(`ipns://${KEY}`)))) as string
    expect(parts(facts)[0]).toBe(NOT_NAMED)
    expect(row(facts, 'Name')).toBeUndefined()
    expect(row(facts, 'Name, as the call spells it')).toBe(toHex(packetToBytes(NAME)))
    expect(row(facts, 'New')).toBe(`ipns://${KEY}`)
    expect(facts).toContain('Warning: The browser cannot tell which name this changes')
  })
})

describe('a name that is not the context\'s name, byte for byte', () => {
  const hash = hashOf(`ipns://${KEY}`)
  const dropped = (data: Hex, ctx: EthDecoderContext = context()): void => {
    const facts = line(data, ctx)
    expect(parts(facts)[0]).toBe(NOT_NAMED)
    expect(row(facts, 'Name')).toBeUndefined()
    expect(facts).toContain('Warning: The browser cannot tell which name this changes')
  }

  it('is dropped when one byte of a label differs', () => {
    const bytes = Uint8Array.from(packetToBytes(NAME))
    for (let at = 0; at < bytes.length; at++) {
      const changed = Uint8Array.from(bytes)
      changed[at] = (changed[at] as number) ^ 0x01
      if (isDnsName(changed)) dropped(callOfBytes(changed, hash))
    }
    dropped(nameCall('sitf.eth', hash))
    dropped(nameCall('site.eth.eth', hash))
    dropped(nameCall('www.site.eth', hash))
  })

  it('is dropped when the name is the context\'s in upper case, which hashes to a different node', () => {
    dropped(callOfBytes(Uint8Array.from(packetToBytes(NAME).map((byte) => (byte >= 97 && byte <= 122 ? byte - 32 : byte))), hash))
  })

  it('is dropped when the call goes to a contract other than the resolver the context read', () => {
    const facts = line(nameCall(NAME, hash), context(), { to: OTHER })
    expect(row(facts, 'Name')).toBeUndefined()
    expect(row(facts, 'Resolver')).toBe(OTHER)
  })

  it('is dropped when the context\'s name is one the wire format cannot hold', () => {
    for (const name of ['SITE.eth', 'a b.eth', `${'a'.repeat(64)}.eth`, 'site.eth‮']) dropped(nameCall(NAME, hash), context({ name }))
  })
})

describe('data that is not the canonical name form', () => {
  const hash = hashOf(`ipns://${KEY}`)
  const unreadable = (data: Hex, why: string): void => {
    const facts = line(data)
    expect(parts(facts)[0], why).toMatch(/^Contract call \(unknown function 0xc5d7badd\)/)
    expect(row(facts, 'Name'), why).toBeUndefined()
    expect(row(facts, 'Name, as the call spells it'), why).toBeUndefined()
  }
  const abi = (name: Uint8Array): Hex => `${NAME_SELECTOR}${encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes' }], [toHex(name), hash]).slice(2)}` as Hex

  it('the canonical encoding is read, so the cases below are refused for what they are', () => {
    expect(abi(packetToBytes(NAME))).toBe(nameCall(NAME, hash))
    expect(row(line(abi(packetToBytes(NAME))), 'Name')).toBe(NAME)
  })

  it('is not read when the name has no terminating zero', () => {
    const whole = packetToBytes(NAME)
    unreadable(abi(whole.subarray(0, whole.length - 1)), 'no terminator')
  })

  it('is not read when bytes follow the terminating zero', () => {
    const whole = packetToBytes(NAME)
    unreadable(abi(Uint8Array.from([...whole, 0])), 'a zero after the terminator')
    unreadable(abi(Uint8Array.from([...whole, 0x41])), 'a byte after the terminator')
    unreadable(abi(Uint8Array.from([...whole, 1, 97, 0])), 'a second name after the first')
  })

  it('is not read when a label is longer than 63 bytes or empty, or the name longer than 255 bytes', () => {
    unreadable(abi(Uint8Array.from([64, ...new Uint8Array(64).fill(97), 3, 101, 116, 104, 0])), 'a label of 64 bytes')
    unreadable(abi(Uint8Array.from([0, 3, 101, 116, 104, 0])), 'an empty first label')
    unreadable(abi(Uint8Array.from([...Array.from({ length: 4 }, () => [63, ...new Uint8Array(63).fill(97)]).flat(), 0])), 'a name of 256 bytes')
    unreadable(abi(new Uint8Array(0)), 'no name')
    unreadable(abi(Uint8Array.from([0])), 'the root')
  })

  it('is not read when the head, the padding or the length is not the canonical one', () => {
    const body = nameCall(NAME, hash).slice(2)
    const word = (value: number): string => value.toString(16).padStart(64, '0')
    const at = (hex: string, from: number, to: number, replacement: string): Hex => `0x${hex.slice(0, from)}${replacement}${hex.slice(to)}` as Hex
    unreadable(`${nameCall(NAME, hash)}00` as Hex, 'a trailing byte')
    unreadable(nameCall(NAME, hash).slice(0, -2) as Hex, 'a short end')
    unreadable(at(body, 8, 8 + 64, word(0x60)), 'a first offset that is not the head size')
    unreadable(at(body, 8 + 64, 8 + 128, word(0xa0)), 'a second offset that is not after the name')
    unreadable(at(body, 8 + 128, 8 + 192, word(256)), 'a name length past the end')
    const nameEnd = 8 + 192 + 64
    unreadable(at(body, nameEnd - 2, nameEnd, 'ff'), 'a padding that is not zero')
    unreadable(`0x${body.slice(0, -2)}01` as Hex, 'a final padding that is not zero')
  })

  it('is not read when the value is longer than any address of the three kinds needs', () => {
    unreadable(nameCall(NAME, `0x${'e8'.repeat(129)}`), 'a value of 129 bytes')
    expect(row(line(nameCall(NAME, `0x${'e8'.repeat(128)}`)), 'Name')).toBe(NAME)
  })

  it('is not read when it sends coin', () => {
    const facts = line(nameCall(NAME, hash), context(), { value: 1n })
    expect(parts(facts)[0]).toMatch(/^Contract call \(unknown function 0xc5d7badd\)/)
    expect(row(facts, 'Name')).toBeUndefined()
  })
})

describe('a change that would end the name\'s other records', () => {
  const hash = hashOf(`ipns://${KEY}`)

  it('says it in words a confirmation chip holds whole', () => {
    for (const words of [INHERITED_WORDS, MAYBE_INHERITED_WORDS]) expect(words.length).toBeLessThanOrEqual(MAX_CHIP)
  })

  it('warns in fixed words that the name has no record of its own when the resolver says so', () => {
    const facts = line(nameCall(NAME, hash), context({ otherRecords: 'inherited' }))
    expect(facts).toContain(`Warning: ${INHERITED_WORDS}`)
    expect(facts).not.toContain(MAYBE_INHERITED_WORDS)
    expect(row(facts, 'Name')).toBe(NAME)
  })

  it('warns, saying it does not know, when the resolver does not say', () => {
    const facts = line(nameCall(NAME, hash), context({ otherRecords: 'unknown' }))
    expect(facts).toContain(`Warning: ${MAYBE_INHERITED_WORDS}`)
    expect(facts).not.toContain(INHERITED_WORDS)
  })

  it('says nothing when the name has a record of its own, or no shared record exists', () => {
    const facts = line(nameCall(NAME, hash), context())
    expect(facts).not.toContain(INHERITED_WORDS)
    expect(facts).not.toContain(MAYBE_INHERITED_WORDS)
    expect(facts).not.toContain('Warning:')
  })

  it('keeps the warning with the other warnings of the same sheet', () => {
    const facts = line(nameCall(NAME, hashOf(IPFS)), context({ otherRecords: 'inherited', published: [] }))
    expect(facts).toContain('Not published here for this site')
    expect(facts).toContain(INHERITED_WORDS)
  })

  it('leaves every row in the line beside the other warnings, for a name and an address of the usual length', () => {
    const facts = line(nameCall('garden.eth', hashOf(IPFS)), context({ name: 'garden.eth', otherRecords: 'inherited', previousProven: false, published: [] }))
    for (const label of ['Name', 'Now', 'New', 'Fee', 'Resolver', 'Network']) expect(row(facts, label), label).toBeDefined()
    expect(facts).not.toContain('more facts are not shown')
    expect(facts.length).toBeLessThanOrEqual(MAX_FACTS_LINE)
  })

  it('is not said about a change to a name the browser cannot place', () => {
    const facts = line(nameCall(NAME, hash), context({ name: 'other.eth', otherRecords: 'inherited' }))
    expect(facts).not.toContain(INHERITED_WORDS)
  })

  it('is read the same from the call by node', () => {
    const facts = line(nodeCall(NAME, hash), context({ otherRecords: 'inherited' }))
    expect(facts).toContain(INHERITED_WORDS)
  })
})
