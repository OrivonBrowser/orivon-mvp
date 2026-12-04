import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex, encodeAbiParameters, encodeFunctionData, namehash, parseAbi, serializeTransaction } from 'viem'
import type { Hex, TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import type { NameCallArg, NameCallContract, NameCallFunction } from '../../../../contracts/integrations.js'
import { factsFromLine } from '../../../../main/wallet/confirm-facts.js'
import { encodeContenthash } from '../../../../protocols/ens/contenthash-encode.js'
import { ethPayload } from '../../../sign-payloads/eth.js'
import { createEthDecoder } from '../../eth-decoder.js'
import type { EthDecoderContext } from '../../eth-decoder.js'
import { INHERITED_WORDS, MAYBE_INHERITED_WORDS } from '../name-calls.js'
import type { NameCallAnswer, NameCallContext } from '../name-calls.js'

// A name given to a declared function only as its hash: shown as a name only when a candidate the chain carries hashes to it.

const CONTRACT = `0x${'f1'.repeat(20)}`
const SIGNER = `0x${'5e'.repeat(20)}`
const IPFS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const IPNS = 'ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const UNKNOWN_NAME = 'The browser cannot tell which name this changes'

const byHash: NameCallArg = { role: 'name', as: 'namehash' }
const FUNCTIONS: NameCallFunction[] = [
  { signature: 'setContentByHash(bytes32,bytes)', shape: 'set-record', args: [byHash, { role: 'value', as: 'contenthash' }], now: { signature: 'contentOfHash(bytes32)', args: ['name'], returns: 'contenthash' } },
  { signature: 'reserveByHash(bytes32)', shape: 'claim-name', args: [byHash], now: { signature: 'holderOfHash(bytes32)', args: ['name'], returns: 'address' } }
]
const ENTRY: NameCallContract = { chainId: 1, address: CONTRACT, codeHash: `0x${'c0'.repeat(32)}`, namespace: '.fixturens', functions: FUNCTIONS }
const abi = parseAbi(['function setContentByHash(bytes32 node, bytes hash)', 'function reserveByHash(bytes32 node)'])
const base = { type: 'eip1559', chainId: 1, nonce: 3, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const

const bytesOf = (hex: Hex): Uint8Array => hexToBytes(hex.slice(2))
const hashOf = (address: string): Hex => {
  const encoded = encodeContenthash(address)
  if (!encoded.ok) throw new Error(address)
  return bytesToHex(encoded.bytes)
}
const nowIs = (address: string, proven = true): NameCallAnswer => ({ value: bytesOf(encodeAbiParameters([{ type: 'bytes' }], [hashOf(address)])), proven })
const setContent = (name: string, address: string): Hex => encodeFunctionData({ abi, functionName: 'setContentByHash', args: [namehash(name), hashOf(address)] })

function line (data: Hex, over: Partial<NameCallContext>): string {
  const tx = { ...base, to: CONTRACT as Hex, data, value: 0n } as TransactionSerializable
  const nameCall: NameCallContext = { entry: ENTRY, siblings: [], integration: 'Fixture names', providers: ['Fixture provider'], code: 'proven', signer: SIGNER, ...over }
  const context: EthDecoderContext = { nameCall }
  const facts = createEthDecoder(context)(ethPayload('eth-transaction', bytesOf(serializeTransaction(tx))))
  expect(facts, 'the payload is read').not.toBeNull()
  return facts as string
}

const parts = (facts: string): string[] => facts.split(' | ')
const rowsOf = (facts: string): string[] => parts(facts).filter((part) => !part.startsWith('Warning: ')).slice(1)
const chipsOf = (facts: string): string[] => factsFromLine(facts, 'parts').chips.map((chip) => chip.text)
const headlineOf = (facts: string): string => parts(facts)[0] as string

describe('a name given to a declared function as its hash', () => {
  const data = setContent('alice.fixturens', IPNS)

  it('shows the name when a candidate the chain carries hashes to the call\'s hash, with what the node holds now', () => {
    const facts = line(data, { names: ['alice.fixturens'], now: nowIs(IPFS) })
    expect(headlineOf(facts)).toBe('Change where alice.fixturens points')
    expect(rowsOf(facts)).toEqual(expect.arrayContaining(['Name: alice.fixturens', `Now: ${IPFS}`, `New: ${IPNS}`]))
    expect(rowsOf(facts).some((row) => row.startsWith('Node: '))).toBe(false)
    expect(chipsOf(facts)).not.toContain(UNKNOWN_NAME)
  })

  it('finds the candidate that hashes to it among several, and takes no other', () => {
    const facts = line(data, { names: ['bob.fixturens', 'alice.fixturens', 'carol.fixturens'], now: nowIs(IPFS) })
    expect(rowsOf(facts)).toContain('Name: alice.fixturens')
  })

  it('shows no name, and says so, when no candidate hashes to the hash', () => {
    const facts = line(data, { names: ['bob.fixturens'], now: nowIs(IPFS) })
    expect(headlineOf(facts)).toBe('Change where a name points')
    expect(rowsOf(facts)).toContain(`Node: ${namehash('alice.fixturens')}`)
    expect(rowsOf(facts).some((row) => row.startsWith('Name: '))).toBe(false)
    expect(chipsOf(facts)).toContain(UNKNOWN_NAME)
  })

  it('shows no name, and says so, when the chain carries none or an empty list', () => {
    for (const over of [{}, { names: [] }]) {
      const facts = line(data, { ...over, now: nowIs(IPFS) })
      expect(headlineOf(facts)).toBe('Change where a name points')
      expect(chipsOf(facts)).toContain(UNKNOWN_NAME)
    }
  })

  it('still draws what the node holds for that hash now, as the browser read it, when the name is not known', () => {
    expect(rowsOf(line(data, { now: nowIs(IPFS) }))).toContain(`Now: ${IPFS}`)
    expect(rowsOf(line(data, { now: nowIs(IPFS, false) }))).toContain(`Now: ${IPFS} (not verified)`)
    expect(rowsOf(line(data, { now: nowIs(IPFS), code: 'unproven' }))).toContain(`Now: ${IPFS} (not verified)`)
    expect(rowsOf(line(data, { now: 'unread' }))).toContain('Now: the browser could not read it')
  })

  it('takes a candidate only when it is a name of the contract\'s namespace, though its hash matches', () => {
    const elsewhere = setContent('alice.other', IPNS)
    expect(headlineOf(line(elsewhere, { names: ['alice.other'], now: nowIs(IPFS) }))).toBe('Change where a name points')
    const upper = setContent('Alice.fixturens', IPNS)
    expect(headlineOf(line(upper, { names: ['Alice.fixturens'], now: nowIs(IPFS) }))).toBe('Change where a name points')
    const wide = setContent('alice.fixturens', IPNS)
    expect(headlineOf(line(wide, { names: [`${'a'.repeat(100)}.fixturens`], now: nowIs(IPFS) }))).toBe('Change where a name points')
  })

  it('words a claim given by its hash the same way', () => {
    const claim = encodeFunctionData({ abi, functionName: 'reserveByHash', args: [namehash('alice.fixturens')] })
    expect(headlineOf(line(claim, { names: ['alice.fixturens'] }))).toBe('Register alice.fixturens')
    const unknown = line(claim, { names: ['bob.fixturens'] })
    expect(headlineOf(unknown)).toBe('Register a name')
    expect(chipsOf(unknown)).toContain(UNKNOWN_NAME)
  })
})

describe('what the resolver says of the name\'s other records', () => {
  const data = setContent('alice.fixturens', IPNS)

  it('warns in the two sets of words when a record is set and the resolver says they are inherited or may be', () => {
    expect(chipsOf(line(data, { names: ['alice.fixturens'], now: nowIs(IPFS), otherRecords: 'inherited' }))).toContain(INHERITED_WORDS)
    expect(chipsOf(line(data, { names: ['alice.fixturens'], now: nowIs(IPFS), otherRecords: 'unknown' }))).toContain(MAYBE_INHERITED_WORDS)
    expect(INHERITED_WORDS).toBe('Its inherited address and records stop applying once sent')
    expect(MAYBE_INHERITED_WORDS).toBe('Any inherited address and records stop applying once sent')
  })

  it('says one of them and never both, and nothing when the resolver says neither', () => {
    const inherited = chipsOf(line(data, { names: ['alice.fixturens'], now: nowIs(IPFS), otherRecords: 'inherited' }))
    expect(inherited).not.toContain(MAYBE_INHERITED_WORDS)
    const none = chipsOf(line(data, { names: ['alice.fixturens'], now: nowIs(IPFS) }))
    expect(none).not.toContain(INHERITED_WORDS)
    expect(none).not.toContain(MAYBE_INHERITED_WORDS)
  })

  it('says it of a record being set and of no other call', () => {
    const claim = encodeFunctionData({ abi, functionName: 'reserveByHash', args: [namehash('alice.fixturens')] })
    expect(chipsOf(line(claim, { names: ['alice.fixturens'], otherRecords: 'inherited' }))).not.toContain(INHERITED_WORDS)
  })

  it('says it whether the name is known or not', () => {
    expect(chipsOf(line(data, { now: nowIs(IPFS), otherRecords: 'unknown' }))).toEqual(expect.arrayContaining([UNKNOWN_NAME, MAYBE_INHERITED_WORDS]))
  })
})
