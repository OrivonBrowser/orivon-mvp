import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeAbiParameters, encodeFunctionData, parseAbi, serializeTransaction } from 'viem'
import type { Hex, TransactionSerializable } from 'viem'
import { namehash } from 'viem/ens'
import { describe, expect, it } from 'vitest'
import { encodeContenthash } from '../../../../protocols/ens/contenthash-encode.js'
import { screenPayload } from '../../../policy/sign-screening.js'
import { ethPayload } from '../../../sign-payloads/eth.js'
import { nodeOf } from '../../eth-contenthash.js'
import { createEthDecoder, decodeEth, readEthPayload } from '../../eth-decoder.js'
import type { EthDecoderContext } from '../../eth-decoder.js'
import { MAX_FACTS_LINE } from '../../eth-facts.js'
import { factsFromLine } from '../../../../main/wallet/confirm-facts.js'
import type { NameChangeContext } from '../ens-resolver.js'

const RESOLVER = '0xF29100983E058B709F3D539b0c765937B804AC15'
const OTHER = '0x1111111111111111111111111111111111111111'
const NAME = 'site.eth'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const OTHER_KEY = 'k51qzi5uqu5dh9ihj0hf4e5aq0d2lrkkbhpi1tdzg2m1f5nwkd5lyv6g5vjb0j'
const IPFS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SWARM = `bzz://${'ab'.repeat(32)}`

const abi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const base = { type: 'eip1559', chainId: 1, nonce: 3, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const

const hashOf = (address: string): Hex => {
  const encoded = encodeContenthash(address)
  if (!encoded.ok) throw new Error(address)
  return `0x${Buffer.from(encoded.bytes).toString('hex')}`
}

function payload (data: Hex, fields: { to?: string, value?: bigint, chainId?: number } = {}): Uint8Array {
  const tx = { ...base, chainId: fields.chainId ?? 1, to: (fields.to ?? RESOLVER) as Hex, data, value: fields.value ?? 0n } as TransactionSerializable
  return ethPayload('eth-transaction', hexToBytes(serializeTransaction(tx).slice(2)))
}

const call = (name: string, hash: Hex): Hex => encodeFunctionData({ abi, functionName: 'setContenthash', args: [namehash(name), hash] })

function context (over: Partial<NameChangeContext> = {}): EthDecoderContext {
  return { nameChange: { name: NAME, resolver: RESOLVER.toLowerCase(), previous: hexToBytes(hashOf(IPFS).slice(2)), previousProven: true, published: [`ipns://${KEY}`, SWARM], ...over } }
}

function line (data: Hex, ctx: EthDecoderContext, fields: Parameters<typeof payload>[1] = {}): string {
  const facts = createEthDecoder(ctx)(payload(data, fields))
  expect(facts, 'the payload is read').not.toBeNull()
  expect(facts).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u)
  expect((facts as string).length).toBeLessThanOrEqual(MAX_FACTS_LINE)
  return facts as string
}

const parts = (facts: string): string[] => facts.split(' | ')
const row = (facts: string, label: string): string | undefined => parts(facts).find((part) => part.startsWith(`${label}: `))?.slice(label.length + 2)

describe('a change of the contenthash of a name this browser knows', () => {
  it('names the name, what it points at now and what it will, the fee and the resolver', () => {
    const facts = line(call(NAME, hashOf(`ipns://${KEY}`)), context())
    expect(parts(facts)[0]).toBe('Change where site.eth points')
    expect(row(facts, 'Name')).toBe(NAME)
    expect(row(facts, 'Now')).toBe(IPFS)
    expect(row(facts, 'New')).toBe(`ipns://${KEY}`)
    expect(row(facts, 'Published here')).toBe('Yes, for this site')
    expect(row(facts, 'Fee')).toBe('up to 0.0016 ETH')
    expect(row(facts, 'Resolver')).toBe(RESOLVER)
    expect(row(facts, 'Network')).toBe('Ethereum (1)')
    expect(facts).not.toContain('Warning:')
  })

  it('reads the new value from the bytes it signs, and not from the context', () => {
    const facts = line(call(NAME, hashOf(IPFS)), context({ published: [IPFS.replace('bafybei', 'bafybez')] }))
    expect(row(facts, 'New')).toBe(IPFS)
    expect(row(facts, 'Published here')).toBeUndefined()
    expect(facts).toContain('Warning: This address was not published from this browser for this site')
  })

  it('warns, without refusing, that a value this browser did not publish is not one', () => {
    for (const address of [IPFS, `ipns://${OTHER_KEY}`, `bzz://${'cd'.repeat(32)}`]) {
      const facts = line(call(NAME, hashOf(address)), context())
      expect(row(facts, 'Published here'), address).toBeUndefined()
      expect(facts, address).toMatch(/Warning: This address was not published from this browser for this site: make sure you control it/)
      expect(readEthPayload(payload(call(NAME, hashOf(address))), context())?.severe).toBeUndefined()
    }
  })

  it('knows a Swarm address this browser published, and compares in lower case', () => {
    const facts = line(call(NAME, hashOf(SWARM)), context({ published: [SWARM.toUpperCase().replace('BZZ://', 'bzz://')] }))
    expect(row(facts, 'Published here')).toBe('Yes, for this site')
  })

  it('says a published address is not one when the list holds none', () => {
    const facts = line(call(NAME, hashOf(`ipns://${KEY}`)), context({ published: [] }))
    expect(row(facts, 'Published here')).toBeUndefined()
    expect(facts).toContain('Warning: This address was not published from this browser')
  })

  it('says what a name pointed at before when it pointed nowhere, and when that was not checked by the node', () => {
    expect(row(line(call(NAME, hashOf(`ipns://${KEY}`)), context({ previous: new Uint8Array(0) })), 'Now')).toBe('none')
    expect(row(line(call(NAME, hashOf(`ipns://${KEY}`)), context({ previousProven: false })), 'Now')).toBe(`${IPFS} (not verified)`)
  })

  it('says a previous value it cannot spell is one, and shows its start', () => {
    const facts = line(call(NAME, hashOf(`ipns://${KEY}`)), context({ previous: Uint8Array.from([0xe8, 0x01, 0xaa, 0xbb]) }))
    expect(row(facts, 'Now')).toBe('a value the browser cannot read (0xe801aabb)')
  })

  it('warns that an empty value removes where the name points, and says no address was published', () => {
    const facts = line(call(NAME, '0x'), context())
    expect(row(facts, 'New')).toBe('none')
    expect(facts).toContain('Warning: This removes where the name points')
    expect(row(facts, 'Published here')).toBeUndefined()
  })

  it('warns that a value of no kind it spells is unreadable, and treats it as not published', () => {
    const facts = line(call(NAME, '0xe801aabbcc'), context())
    expect(row(facts, 'New')).toBe('a value the browser cannot read (0xe801aabbcc)')
    expect(facts).toContain('Warning: The browser cannot read the new value')
    expect(facts).not.toContain('Yes, for this site')
  })

  it('shows a long name cut in the headline and whole in the row', () => {
    const name = `${'a'.repeat(60)}.eth`
    const facts = line(call(name, hashOf(`ipns://${KEY}`)), context({ name }))
    expect(parts(facts)[0]).toBe(`Change where ${'a'.repeat(37)}... points`)
    expect(row(facts, 'Name')).toBe(name)
  })

  it('keeps the fee and the resolver in the line when the longest values are shown', () => {
    const name = `${'a'.repeat(50)}.eth`
    const facts = line(call(name, hashOf(`ipns://${KEY}`)), context({ name, previous: hexToBytes(hashOf(`ipns://${OTHER_KEY}`).slice(2)), previousProven: false, published: [] }))
    for (const label of ['Name', 'Now', 'New', 'Fee', 'Resolver', 'Network']) expect(row(facts, label), label).toBeDefined()
    expect(facts).not.toContain('more facts are not shown')
    expect(row(facts, 'New')).toBe(`ipns://${KEY}`)
  })

  it('is rated high, as every call to a contract is, and the sheet shows its warning as a chip', () => {
    const data = call(NAME, hashOf(IPFS))
    const screening = screenPayload({ payloadType: 'eth-transaction', payload: payload(data), origin: 'https://site.example' })
    expect(screening.risk).toBe('high')
    const facts = factsFromLine(line(data, context()), 'parts')
    expect(facts.chips.map((chip) => chip.text).join(' ')).toContain('This address was not published from this browser for this site')
    expect(facts.rows.map((one) => one.label)).toEqual(expect.arrayContaining(['Name', 'Now', 'New', 'Fee', 'Resolver', 'Network']))
  })
})

describe('a context that does not fit the call', () => {
  const data = call(NAME, hashOf(`ipns://${KEY}`))

  it('is dropped when the node in the call is another name\'s', () => {
    const facts = line(data, context({ name: 'other.eth' }))
    expect(row(facts, 'Name')).toBeUndefined()
    expect(row(facts, 'Node')).toBe(namehash(NAME))
    expect(parts(facts)[0]).toBe('Change where a name points, which name the browser cannot tell')
    expect(facts).toContain('Warning: The browser cannot tell which name this changes')
    expect(facts).not.toContain('other.eth')
  })

  it('is dropped when the call goes to a contract other than the resolver the context read', () => {
    const facts = line(data, context(), { to: OTHER })
    expect(row(facts, 'Name')).toBeUndefined()
    expect(row(facts, 'Resolver')).toBe('0x1111111111111111111111111111111111111111')
    expect(facts).toContain('Warning: The browser cannot tell which name this changes')
  })

  it('is dropped when the name is not a lower-case .eth name', () => {
    for (const name of ['SITE.eth', 'site.com', 'a b.eth', '.eth', 'site.eth\u202e', 'site\u202e.eth']) {
      const ofName = encodeFunctionData({ abi, functionName: 'setContenthash', args: [`0x${Buffer.from(nodeOf(name)).toString('hex')}`, hashOf(IPFS)] })
      const facts = line(ofName, context({ name }))
      expect(row(facts, 'Name'), name).toBeUndefined()
      expect(facts, name).toContain('Warning: The browser cannot tell which name this changes')
    }
  })

  it('is absent from a call the decoder reads on its own: it still shows the new value, the resolver and the fee', () => {
    const facts = decodeEth(payload(data)) as string
    expect(facts).not.toBeNull()
    expect(row(facts, 'New')).toBe(`ipns://${KEY}`)
    expect(row(facts, 'Resolver')).toBe(RESOLVER)
    expect(row(facts, 'Fee')).toBeDefined()
    expect(row(facts, 'Published here')).toBeUndefined()
  })

  it('does not tell a call that sends coin from a contract call it cannot read', () => {
    const facts = line(data, context(), { value: 10n ** 18n })
    expect(parts(facts)[0]).toMatch(/^Contract call \(unknown function 0x304e6ade\)/)
    expect(row(facts, 'Name')).toBeUndefined()
    expect(row(facts, 'Amount')).toBeDefined()
  })
})

describe('data that is not the canonical call', () => {
  const good = call(NAME, hashOf(`ipns://${KEY}`))
  const unreadable = (data: Hex): void => {
    const facts = line(data, context())
    expect(parts(facts)[0], data).toMatch(/^Contract call \(unknown function 0x304e6ade\)|^Contract call \(/)
    expect(row(facts, 'Name'), data).toBeUndefined()
  }

  it('reads as an unknown call when it has a trailing byte, a short head, a wrong offset, a padding that is not zero or a length that overruns', () => {
    const body = good.slice(2)
    unreadable(`${good}00` as Hex)
    unreadable(good.slice(0, good.length - 2) as Hex)
    unreadable(`0x${body.slice(0, 8 + 64)}${'0'.repeat(62)}60${body.slice(8 + 64 + 64)}` as Hex)
    const lastByte = body.length - 2
    unreadable(`0x${body.slice(0, lastByte)}01` as Hex)
    unreadable(`0x${body.slice(0, 8 + 128)}${'0'.repeat(62)}ff${body.slice(8 + 192)}` as Hex)
  })

  it('reads as an unknown call when the value is longer than any address of the three kinds needs', () => {
    unreadable(call(NAME, `0x${'e8'.repeat(129)}`))
    expect(line(call(NAME, `0x${'e8'.repeat(128)}`), context())).toContain('Name: site.eth')
  })

  it('reads as an unknown call when the selector is another function\'s with the same arguments', () => {
    const other = encodeFunctionData({ abi: parseAbi(['function setAddr(bytes32 node, address a)']), functionName: 'setAddr', args: [namehash(NAME), OTHER as Hex] })
    expect(line(other, context())).not.toContain('Name: site.eth')
    const arguments_ = encodeAbiParameters([{ type: 'bytes32' }, { type: 'bytes' }], [namehash(NAME), hashOf(IPFS)])
    expect(line(`0x304e6adf${arguments_.slice(2)}` as Hex, context())).not.toContain('Name: site.eth')
  })
})
