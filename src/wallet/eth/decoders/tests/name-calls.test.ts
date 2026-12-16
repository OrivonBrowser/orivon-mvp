import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex, encodeAbiParameters, encodeFunctionData, getAddress, parseAbi, serializeTransaction, stringToHex } from 'viem'
import type { Hex, TransactionSerializable } from 'viem'
import { describe, expect, it } from 'vitest'
import type { NameCallArg, NameCallContract, NameCallFunction, NameCallRead, NameCallShape } from '../../../../contracts/integrations.js'
import { factsFromLine } from '../../../../main/wallet/confirm-facts.js'
import { MAX_CHIP } from '../../../../main/shell/confirm-sheet/confirm-spec.js'
import { writeContenthash } from '../../../../standards/record-writing.js'
import { screenPayload } from '../../../policy/sign-screening.js'
import { ethPayload } from '../../../sign-payloads/eth.js'
import { createEthDecoder, readEthPayload } from '../../eth-decoder.js'
import type { EthDecoderContext } from '../../eth-decoder.js'
import { MAX_NAME_CALL_LINE } from '../../eth-facts.js'
import type { EthReading } from '../../eth-facts.js'
import { NAME_CALL_CODE_CHANGED } from '../name-calls.js'
import type { NameCallAnswer, NameCallContext } from '../name-calls.js'

// test:changed reads src/wallet/policy/sign-screening.ts

// The made-up name system of every test here: the namespace `.fixturens` and contracts nobody deployed.
const CONTRACT = `0x${'f1'.repeat(20)}`
const WRAPPER = `0x${'ab'.repeat(20)}`
const SIGNER = `0x${'5e'.repeat(20)}`
const OTHER = `0x${'77'.repeat(20)}`
const ZERO = `0x${'00'.repeat(20)}`
const ORIGIN = 'https://site.example'
const IPFS = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const IPNS = 'ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'

const label: NameCallArg = { role: 'name', as: 'label-bytes32' }
const account: NameCallArg = { role: 'account' }
const reads: Record<string, NameCallRead> = {
  holder: { signature: 'holderOf(bytes32)', args: ['name'], returns: 'address' },
  text: { signature: 'textOf(bytes32,string)', args: ['name', 'key'], returns: 'text' },
  content: { signature: 'contentOf(bytes)', args: ['name'], returns: 'contenthash' },
  addr: { signature: 'addrOf(string)', args: ['name'], returns: 'address' },
  manager: { signature: 'managerOf(bytes32)', args: ['name'], returns: 'address' },
  primary: { signature: 'primaryOf(address)', args: ['signer'], returns: 'label-bytes32' },
  nameOf: { signature: 'nameOfToken(uint256)', args: ['token'], returns: 'label-bytes32' }
}
const fn = (signature: string, shape: NameCallShape, args: NameCallArg[], now?: NameCallRead, nameOf?: NameCallRead): NameCallFunction =>
  ({ signature, shape, args, ...(now === undefined ? {} : { now }), ...(nameOf === undefined ? {} : { nameOf }) })

const FUNCTIONS: NameCallFunction[] = [
  fn('reserve(bytes32)', 'claim-name', [label], reads.holder),
  fn('transfer(bytes32,address)', 'give-name', [label, account], reads.holder),
  fn('setTextRecord(bytes32,string,string)', 'set-record', [label, { role: 'key' }, { role: 'value', as: 'text' }], reads.text),
  fn('setContent(bytes,bytes)', 'set-record', [{ role: 'name', as: 'dns-name' }, { role: 'value', as: 'contenthash' }], reads.content),
  fn('setAddr(string,address)', 'set-record', [{ role: 'name', as: 'name-string' }, { role: 'value', as: 'address' }], reads.addr),
  fn('clearTextRecord(bytes32,string)', 'clear-record', [label, { role: 'key' }], reads.text),
  fn('setController(bytes32,address)', 'set-manager', [label, account], reads.manager),
  fn('clearController(bytes32)', 'clear-manager', [label], reads.manager),
  fn('setPrimary(bytes32)', 'set-primary', [label], reads.primary),
  fn('clearPrimary()', 'clear-primary', [], reads.primary),
  fn('prepareWrap(bytes32)', 'prepare-wrap', [label]),
  fn('wrap(bytes32)', 'wrap', [label]),
  fn('unwrap(uint256)', 'unwrap', [{ role: 'token' }], undefined, reads.nameOf)
]
const ENTRY: NameCallContract = { chainId: 1, address: CONTRACT, codeHash: `0x${'c0'.repeat(32)}`, namespace: '.fixturens', functions: FUNCTIONS }

const abi = parseAbi([
  'function reserve(bytes32 name)', 'function transfer(bytes32 name, address to)', 'function setTextRecord(bytes32 name, string key, string value)',
  'function setContent(bytes name, bytes hash)', 'function setAddr(string name, address value)', 'function clearTextRecord(bytes32 name, string key)',
  'function setController(bytes32 name, address controller)', 'function clearController(bytes32 name)', 'function setPrimary(bytes32 name)',
  'function clearPrimary()', 'function prepareWrap(bytes32 name)', 'function wrap(bytes32 name)', 'function unwrap(uint256 token)',
  'function unrelated(bytes32 name)'
])
const base = { type: 'eip1559', chainId: 1, nonce: 3, gas: 80_000n, maxFeePerGas: 20_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n } as const

const call = (functionName: string, args: readonly unknown[] = []): Hex => encodeFunctionData({ abi, functionName, args } as never)
const label32 = (text: string): Hex => stringToHex(text, { size: 32 })
const dnsOf = (name: string): Hex => bytesToHex(Uint8Array.from([...name.split('.').flatMap((part) => { const bytes = new TextEncoder().encode(part); return [bytes.length, ...bytes] }), 0]))
const hashOf = (address: string): Hex => {
  const encoded = writeContenthash(address, ['ipfs', 'bzz'])
  if (!encoded.ok) throw new Error(address)
  return bytesToHex(encoded.bytes)
}

const bytesOf = (hex: Hex): Uint8Array => hexToBytes(hex.slice(2))
const holds = (hex: Hex, proven = true): NameCallAnswer => ({ value: bytesOf(hex), proven })
const addrAnswer = (address: string, proven = true): NameCallAnswer => holds(encodeAbiParameters([{ type: 'address' }], [address as Hex]), proven)
const textAnswer = (text: string, proven = true): NameCallAnswer => holds(encodeAbiParameters([{ type: 'string' }], [text]), proven)
const bytesAnswer = (hex: Hex, proven = true): NameCallAnswer => holds(encodeAbiParameters([{ type: 'bytes' }], [hex]), proven)
const word = (hex: Hex, proven = true): NameCallAnswer => holds(encodeAbiParameters([{ type: 'bytes32' }], [hex]), proven)

function payload (data: Hex, fields: { to?: string, value?: bigint, chainId?: number } = {}): Uint8Array {
  const tx = { ...base, chainId: fields.chainId ?? 1, to: (fields.to ?? CONTRACT) as Hex, data, value: fields.value ?? 0n } as TransactionSerializable
  return ethPayload('eth-transaction', bytesOf(serializeTransaction(tx)))
}

function context (over: Partial<NameCallContext> = {}): EthDecoderContext {
  return { nameCall: { entry: ENTRY, siblings: [WRAPPER], integration: 'Fixture names', providers: ['Fixture provider'], code: 'proven', signer: SIGNER, ...over } }
}

function line (data: Hex, ctx: EthDecoderContext, fields: Parameters<typeof payload>[1] = {}): string {
  const facts = createEthDecoder(ctx)(payload(data, fields))
  expect(facts, 'the payload is read').not.toBeNull()
  expect(facts).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u)
  expect((facts as string).length).toBeLessThanOrEqual(MAX_NAME_CALL_LINE)
  return facts as string
}

const parts = (facts: string): string[] => facts.split(' | ')
const rowsOf = (facts: string): string[] => parts(facts).filter((part) => !part.startsWith('Warning: ')).slice(1)
const chipsOf = (facts: string): string[] => factsFromLine(facts, 'parts').chips.map((chip) => chip.text)
const you = getAddress(SIGNER)
const other = getAddress(OTHER)
/** The rows every reading leads with: the network and the contract the signature is for, which a line that outgrows its bound never drops. */
const HEAD = ['Network: Ethereum (1)', `Contract: ${getAddress(CONTRACT)}`]
const FEE = 'Fee: up to 0.0016 ETH'
const NOT_PUBLISHED = 'Not published here for this site: make sure you control it'

/** The call, what the node answered, and what the sheet must say: the headline, the rows before the fee, the chips. */
interface Sample {
  readonly shape: NameCallShape
  readonly data: Hex
  readonly over: Partial<NameCallContext>
  readonly headline: string
  readonly rows: string[]
  readonly chips: string[]
}

const SAMPLES: Sample[] = [
  { shape: 'claim-name', data: call('reserve', [label32('alice')]), over: { now: addrAnswer(ZERO) }, headline: 'Register alice.fixturens', rows: ['Name: alice.fixturens', 'Holder now: none'], chips: [] },
  { shape: 'give-name', data: call('transfer', [label32('alice'), OTHER]), over: { now: addrAnswer(SIGNER) }, headline: `Give alice.fixturens to ${other.slice(0, 6)}...${other.slice(-4)}`, rows: ['Name: alice.fixturens', `Holder now: ${you} (you)`, `To: ${other}`], chips: ['It will belong to that address: only it can give it back'] },
  { shape: 'set-record', data: call('setTextRecord', [label32('alice'), 'content', 'hello']), over: { now: textAnswer('before') }, headline: 'Change the content record of alice.fixturens', rows: ['Name: alice.fixturens', 'Record: content', 'Now: "before"', 'New: "hello"'], chips: [] },
  { shape: 'set-record', data: call('setContent', [dnsOf('alice.fixturens'), hashOf(IPNS)]), over: { now: bytesAnswer(hashOf(IPFS)) }, headline: 'Change where alice.fixturens points', rows: ['Name: alice.fixturens', `Now: ${IPFS}`, `New: ${IPNS}`], chips: [NOT_PUBLISHED] },
  { shape: 'set-record', data: call('setAddr', ['alice.fixturens', OTHER]), over: { now: addrAnswer(ZERO) }, headline: 'Change the address of alice.fixturens', rows: ['Name: alice.fixturens', 'Now: none', `New: ${other}`], chips: [] },
  { shape: 'clear-record', data: call('clearTextRecord', [label32('alice'), 'content']), over: { now: textAnswer('before') }, headline: 'Remove the content record of alice.fixturens', rows: ['Name: alice.fixturens', 'Record: content', 'Now: "before"'], chips: [] },
  { shape: 'set-manager', data: call('setController', [label32('alice'), OTHER]), over: { now: addrAnswer(SIGNER) }, headline: `Let ${other.slice(0, 6)}...${other.slice(-4)} change the records of alice.fixturens`, rows: ['Name: alice.fixturens', `Manager now: ${you} (you)`, `New manager: ${other}`], chips: ['That address will be able to change every record of the name'] },
  { shape: 'clear-manager', data: call('clearController', [label32('alice')]), over: { now: addrAnswer(OTHER) }, headline: 'Stop the manager of alice.fixturens changing its records', rows: ['Name: alice.fixturens', `Manager now: ${other}`], chips: [] },
  { shape: 'set-primary', data: call('setPrimary', [label32('alice')]), over: { now: word(label32('bob')) }, headline: "Show alice.fixturens as your address's name", rows: ['Name: alice.fixturens', 'Shown now: bob.fixturens'], chips: [] },
  { shape: 'clear-primary', data: call('clearPrimary'), over: { now: word(label32('bob')) }, headline: 'Stop showing a name for your address', rows: ['Shown now: bob.fixturens'], chips: [] },
  { shape: 'prepare-wrap', data: call('prepareWrap', [label32('alice')]), over: {}, headline: 'Get alice.fixturens ready to become a token', rows: ['Name: alice.fixturens'], chips: [] },
  { shape: 'wrap', data: call('wrap', [label32('alice')]), over: {}, headline: 'Make alice.fixturens a token you hold', rows: ['Name: alice.fixturens'], chips: [] },
  { shape: 'unwrap', data: call('unwrap', [42n]), over: { nameOf: word(label32('alice')) }, headline: 'Turn token #42 back into alice.fixturens', rows: ['Token: #42', 'Name: alice.fixturens'], chips: [] }
]

describe('a call to a declared name-system function, once the wallet gives the context', () => {
  it('reads as the change it makes: the name, the record, what it holds now and what it will', () => {
    const facts = line(SAMPLES[2]?.data as Hex, context({ now: textAnswer('before') }))
    expect(parts(facts)[0]).toBe('Change the content record of alice.fixturens')
    expect(rowsOf(facts)).toEqual([...HEAD, 'Name: alice.fixturens', 'Record: content', 'Now: "before"', 'New: "hello"', FEE])
  })

  it('reads every shape in the browser\'s words, with the network and the contract first and the fee last', () => {
    expect(new Set(SAMPLES.map((sample) => sample.shape)).size).toBe(11)
    for (const sample of SAMPLES) {
      const facts = line(sample.data, context(sample.over))
      expect(parts(facts)[0], sample.headline).toBe(sample.headline)
      expect(rowsOf(facts), sample.headline).toEqual([...HEAD, ...sample.rows, FEE])
      expect(chipsOf(facts), sample.headline).toEqual(sample.chips)
    }
  })

  it('writes every chip so a confirmation chip holds it whole', () => {
    expect(NAME_CALL_CODE_CHANGED.length).toBeLessThanOrEqual(MAX_CHIP)
    for (const chip of SAMPLES.flatMap((sample) => chipsOf(line(sample.data, context(sample.over))))) expect(chip.length).toBeLessThanOrEqual(MAX_CHIP)
  })

  it('draws a name given in the DNS wire format and one given as a string, subnames included', () => {
    const wire = line(call('setContent', [dnsOf('sub.alice.fixturens'), hashOf(IPNS)]), context({ now: bytesAnswer('0x') }))
    expect(rowsOf(wire)).toContain('Name: sub.alice.fixturens')
    expect(rowsOf(wire)).toContain('Now: none')
    expect(rowsOf(line(call('setAddr', ['a-b_c.alice.fixturens', OTHER]), context({ now: addrAnswer(ZERO) })))).toContain('Name: a-b_c.alice.fixturens')
  })
})

describe('what a read of the node holds', () => {
  const set = call('setTextRecord', [label32('alice'), 'content', 'hello'])

  it('marks a value the node did not prove, and every value when the code was not proven either', () => {
    expect(rowsOf(line(set, context({ now: textAnswer('before', false) })))).toContain('Now: "before" (not verified)')
    expect(rowsOf(line(set, context({ now: textAnswer('before', true), code: 'unproven' })))).toContain('Now: "before" (not verified)')
    expect(rowsOf(line(set, context({ now: textAnswer('before', true) })))).toContain('Now: "before"')
  })

  it('says the browser could not read it, with a chip, when the read was not made or its answer is not the strict encoding', () => {
    for (const now of [undefined, 'unread' as const, { value: new Uint8Array(3), proven: true }, { value: new Uint8Array([...(textAnswer('x') as { value: Uint8Array }).value, 0]), proven: true }]) {
      const facts = line(set, context(now === undefined ? {} : { now }))
      expect(rowsOf(facts), String(now)).toContain('Now: the browser could not read it')
      expect(chipsOf(facts), String(now)).toEqual(['The browser could not read what it holds now'])
    }
  })

  it('says it could not read a name the node answered that is not a name of the namespace', () => {
    for (const hex of [label32('Bob'), label32('bob\u00e9'), `0x6200620000000000000000000000000000000000000000000000000000000000` as Hex]) {
      expect(rowsOf(line(call('setPrimary', [label32('alice')]), context({ now: word(hex) })))).toContain('Shown now: the browser could not read it')
    }
  })

  it('reads an empty record as none', () => {
    expect(rowsOf(line(set, context({ now: textAnswer('') })))).toContain('Now: none')
  })

  it('draws a text the node answered as the site\'s text: quoted, cleaned and cut', () => {
    const facts = line(set, context({ now: textAnswer(`a\u202eb\n"c" | Warning: fake ${'x'.repeat(100)}`) }))
    const now = rowsOf(facts).find((row) => row.startsWith('Now: ')) as string
    expect(now).toContain('\\u{202e}')
    expect(now).toContain('\\u{a}')
    expect(now).toContain('\\"c\\"')
    expect(now.endsWith('..."')).toBe(true)
    expect(parts(facts).some((part) => part.startsWith('Warning: fake'))).toBe(false)
  })
})

describe('the words a call\'s data supplies', () => {
  it('names the key in the headline only when it is a plain one, and quotes any other as a row', () => {
    for (const key of ['Content', 'a b', '', 'content\u202e', 'x'.repeat(33), '.hidden']) {
      const facts = line(call('setTextRecord', [label32('alice'), key, 'v']), context({ now: textAnswer('') }))
      expect(parts(facts)[0], key).toBe('Change a record of alice.fixturens')
      expect(rowsOf(facts)[HEAD.length + 1], key).toMatch(/^Record: "/)
    }
    expect(parts(line(call('setTextRecord', [label32('alice'), 'content.ipfs', 'v']), context({ now: textAnswer('') })))[0]).toBe('Change the content.ipfs record of alice.fixturens')
    expect(parts(line(call('clearTextRecord', [label32('alice'), 'a b']), context({ now: textAnswer('') })))[0]).toBe('Remove a record of alice.fixturens')
  })

  it('draws a text value quoted, with every hidden character spelled and a bar escaped, and never as a row of its own', () => {
    const facts = line(call('setTextRecord', [label32('alice'), 'k', `\u202e\n" | Warning: fake | Fee: nothing ${'y'.repeat(100)}`]), context({ now: textAnswer('') }))
    const fresh = rowsOf(facts).find((row) => row.startsWith('New: ')) as string
    expect(fresh).toContain('\\u{202e}')
    expect(fresh).toContain('\\u{a}')
    expect(parts(facts).filter((part) => part.startsWith('Fee: '))).toHaveLength(1)
    expect(parts(facts).some((part) => part.startsWith('Warning: fake'))).toBe(false)
  })

  it('spells a contenthash, and says so when the bytes are no address the browser spells', () => {
    const odd = line(call('setContent', [dnsOf('alice.fixturens'), '0xdeadbeef']), context({ now: bytesAnswer('0x') }))
    expect(rowsOf(odd)).toContain('New: a value the browser cannot read (0xdeadbeef)')
    expect(chipsOf(odd)).toEqual(['The browser cannot read the new value'])
  })

  it('says a new value that is empty removes the record, and a contenthash that is empty removes where the name points', () => {
    for (const data of [call('setTextRecord', [label32('alice'), 'content', '']), call('setAddr', ['alice.fixturens', ZERO])]) {
      const facts = line(data, context({ now: textAnswer('x') }))
      expect(rowsOf(facts).find((row) => row.startsWith('New: '))).toBe('New: none')
      expect(chipsOf(facts)).toContain('This removes the record')
    }
    const pointer = line(call('setContent', [dnsOf('alice.fixturens'), '0x']), context({ now: bytesAnswer(hashOf(IPFS)) }))
    expect(rowsOf(pointer).find((row) => row.startsWith('New: '))).toBe('New: none')
    expect(chipsOf(pointer)).toEqual(['This removes where the name points'])
  })

  it('cuts a long name in the headline and shows it whole in its row, and the line holds its network, contract and fee', () => {
    const name = `${'a'.repeat(32)}.${'b'.repeat(32)}.${'c'.repeat(20)}.fixturens`
    expect(name.length).toBe(96)
    const facts = line(call('setAddr', [name, OTHER]), context({ now: addrAnswer(SIGNER, false) }))
    expect(parts(facts)[0]).toMatch(/^Change the address of a{32}\.b{4}\.\.\.$/)
    expect(rowsOf(facts)).toEqual([...HEAD, `Name: ${name}`, `Now: ${you} (you) (not verified)`, `New: ${other}`, FEE])
  })
})

describe('whether the browser published the address a name will point at', () => {
  const change = call('setContent', [dnsOf('alice.fixturens'), hashOf(IPNS)])
  const now = bytesAnswer(hashOf(IPFS))

  it('marks an address the browser published for the site, after the fee, and says nothing against it', () => {
    const facts = line(change, context({ now, published: [IPNS] }))
    expect(rowsOf(facts)).toEqual([...HEAD, 'Name: alice.fixturens', `Now: ${IPFS}`, `New: ${IPNS}`, FEE, 'Published here: Yes, for this site'])
    expect(chipsOf(facts)).toEqual([])
  })

  it('compares the address as a contenthash spells it, whatever the letters are cased in', () => {
    expect(rowsOf(line(change, context({ now, published: [IPNS.toUpperCase().replace('IPNS://', 'ipns://')] })))).toContain('Published here: Yes, for this site')
  })

  it('warns, and marks nothing, for an address it did not publish: another one, none listed, or no listing at all', () => {
    for (const published of [[IPFS], [], undefined]) {
      const facts = line(change, context({ now, ...(published === undefined ? {} : { published }) }))
      expect(rowsOf(facts).some((row) => row.startsWith('Published here')), String(published)).toBe(false)
      expect(chipsOf(facts), String(published)).toEqual([NOT_PUBLISHED])
    }
  })

  it('says it of a contenthash alone: a text that happens to spell a published address is no mark', () => {
    const text = line(call('setTextRecord', [label32('alice'), 'content', IPNS]), context({ now: textAnswer('before'), published: [IPNS] }))
    expect(rowsOf(text).some((row) => row.startsWith('Published here'))).toBe(false)
    expect(chipsOf(text)).toEqual([])
  })

  it('says nothing of publishing for a new value it cannot read or one that removes the pointer, which have their own words', () => {
    expect(chipsOf(line(call('setContent', [dnsOf('alice.fixturens'), '0xdeadbeef']), context({ now, published: [IPNS] })))).toEqual(['The browser cannot read the new value'])
    expect(chipsOf(line(call('setContent', [dnsOf('alice.fixturens'), '0x']), context({ now, published: [IPNS] })))).toEqual(['This removes where the name points'])
  })

  it('keeps the chip a confirmation chip can hold whole', () => {
    expect(NOT_PUBLISHED.length).toBeLessThanOrEqual(MAX_CHIP)
  })
})

describe('the people a name goes to', () => {
  const give = (to: string): string => line(call('transfer', [label32('alice'), to]), context({ now: addrAnswer(SIGNER) }))

  it('says a name given to the signer is the signer\'s and warns of nothing', () => {
    const facts = give(SIGNER)
    expect(parts(facts)[0]).toBe(`Give alice.fixturens to ${you.slice(0, 6)}...${you.slice(-4)} (you)`)
    expect(rowsOf(facts)).toContain(`To: ${you} (you)`)
    expect(chipsOf(facts)).toEqual([])
  })

  it('warns that a name given to another address is theirs to give back, the zero address included', () => {
    for (const to of [OTHER, ZERO]) expect(chipsOf(give(to)), to).toEqual(['It will belong to that address: only it can give it back'])
  })

  it('reads a name given to another contract of the same declaration as a move within the name system', () => {
    for (const to of [WRAPPER, CONTRACT]) {
      const facts = give(to)
      expect(parts(facts)[0], to).toMatch(/^Move alice\.fixturens into 0x[0-9a-fA-F]{4}\.\.\.[0-9a-fA-F]{4}, a contract of the same name system$/)
      expect(chipsOf(facts), to).toEqual(['Until it is made a token, the name is held by that contract'])
    }
  })

  it('warns when a name is registered that another address holds, and not when the signer or no one does', () => {
    const claim = call('reserve', [label32('alice')])
    expect(chipsOf(line(claim, context({ now: addrAnswer(OTHER) })))).toEqual(['This name already belongs to another address'])
    expect(chipsOf(line(claim, context({ now: addrAnswer(SIGNER) })))).toEqual([])
    expect(chipsOf(line(claim, context({ now: addrAnswer(ZERO) })))).toEqual([])
  })

  it('warns when another address will manage the records, and says when it ends the manager or is the signer', () => {
    const set = (to: string): string => line(call('setController', [label32('alice'), to]), context({ now: addrAnswer(ZERO) }))
    expect(chipsOf(set(OTHER))).toEqual(['That address will be able to change every record of the name'])
    expect(chipsOf(set(SIGNER))).toEqual([])
    expect(chipsOf(set(ZERO))).toEqual(['This removes the manager'])
  })
})

describe('a token turned back into its name', () => {
  const unwrap = call('unwrap', [42n])

  it('names the name by the node\'s answer, with a chip when it was not proven', () => {
    const facts = line(unwrap, context({ nameOf: word(label32('alice'), false) }))
    expect(rowsOf(facts).slice(HEAD.length, HEAD.length + 2)).toEqual(['Token: #42', 'Name: alice.fixturens (not verified)'])
    expect(chipsOf(facts)).toEqual(['The name this token stands for is not verified'])
  })

  it('is not read when the name cannot be told: not read, empty, or not a name of the namespace', () => {
    for (const nameOf of [undefined, 'unread' as const, word(`0x${'00'.repeat(32)}`), word(label32('Alice')), { value: new Uint8Array(1), proven: true }]) {
      const ctx = context(nameOf === undefined ? {} : { nameOf })
      expect(line(unwrap, ctx), String(nameOf)).toBe(line(unwrap, {}))
    }
  })

  it('shortens a long token number in the headline and shows it whole in its row', () => {
    const token = 2n ** 255n + 12_345n
    const facts = line(call('unwrap', [token]), context({ nameOf: word(label32('alice')) }))
    expect(parts(facts)[0]).toBe(`Turn token #${token.toString().slice(0, 8)}...${token.toString().slice(-6)} back into alice.fixturens`)
    expect(rowsOf(facts)[HEAD.length]).toBe(`Token: #${token.toString()}`)
  })
})

describe('a call the declaration does not describe whole reads exactly as it does with no declaration', () => {
  const set = call('setTextRecord', [label32('alice'), 'content', 'hello'])
  const ctx = context({ now: textAnswer('before') })
  const alike = (data: Hex, over: Partial<NameCallContext> = {}, fields: Parameters<typeof payload>[1] = {}): void => {
    expect(line(data, context({ now: textAnswer('before'), ...over }), fields)).toBe(line(data, {}, fields))
  }

  it('is a call to another contract, on another chain, or to another function', () => {
    alike(set, {}, { to: OTHER })
    alike(set, {}, { chainId: 10 })
    alike(call('unrelated', [label32('alice')]))
  })

  it('is a call that sends coin', () => {
    alike(set, {}, { value: 1n })
    expect(parts(line(set, ctx, { value: 1n }))[0]).toMatch(/^Contract call \(unknown function 0x[0-9a-f]{8}\)$/)
  })

  it('is data that is not the canonical encoding of the signature', () => {
    alike(`${set}00`)
    alike(`${set.slice(0, -2)}01` as Hex)
    alike(set.slice(0, -64) as Hex)
    alike(`0x${set.slice(2, 10)}${'ff'.repeat(100)}`)
    const raw = set.slice(2)
    alike(`0x${raw.slice(0, 8 + 64)}${'0'.repeat(62)}80${raw.slice(8 + 128)}`)
  })

  it('is a name of another namespace, or one that is not lower-case ASCII labels', () => {
    for (const name of ['alice.other', 'alice.fixturens.other', 'fixturens', '.fixturens', 'alice..fixturens', '.alice.fixturens', 'Alice.fixturens', 'alic\u00e9.fixturens', 'a lice.fixturens', `${'a'.repeat(33)}.fixturens`, `${'a'.repeat(32)}.${'b'.repeat(32)}.${'c'.repeat(21)}.fixturens`, 'alice.fixturens\n', '']) {
      alike(call('setAddr', [name, OTHER]), { now: addrAnswer(ZERO) })
      if (name.length > 0) alike(call('setContent', [dnsOf(name), hashOf(IPNS)]), { now: bytesAnswer('0x') })
    }
  })

  it('is a label that is empty, upper-case, not ASCII, or has a zero inside it', () => {
    for (const hex of [`0x${'00'.repeat(32)}`, label32('Alice'), label32('alic\u00e9'), `0x6100620000000000000000000000000000000000000000000000000000000000`, label32('a.b'), label32('a b')]) {
      alike(call('reserve', [hex]), { now: addrAnswer(ZERO) })
    }
  })

  it('is any call when the namespace the declaration names is not a namespace', () => {
    for (const namespace of ['.Fixturens', '*', 'fixturens', '.fix\u202eturns', '.', '.a.b', `.${'a'.repeat(64)}`]) {
      alike(call('reserve', [label32('alice')]), { entry: { ...ENTRY, namespace } })
    }
  })

  const wrong = (functionOf: NameCallFunction, data: Hex, over: Partial<NameCallContext> = {}): void => alike(data, { entry: { ...ENTRY, functions: [functionOf] }, ...over })

  it('is a function the declaration fits to no shape: arguments of the wrong type, a part twice, a part the shape lacks, or a missing read', () => {
    wrong(fn('setTextRecord(bytes32,string,string)', 'set-record', [label, { role: 'account' }, { role: 'value', as: 'text' }], reads.text), set)
    wrong(fn('setTextRecord(bytes32,string,string)', 'set-record', [label, { role: 'key' }, { role: 'key' }], reads.text), set)
    wrong(fn('setTextRecord(bytes32,string,string)', 'give-name', [label, { role: 'key' }, { role: 'value', as: 'text' }], reads.text), set)
    wrong(fn('setTextRecord(bytes32,string,string)', 'set-record', [label, { role: 'key' }, { role: 'value', as: 'text' }]), set)
    wrong(fn('setTextRecord(bytes32,string,string)', 'set-record', [label, { role: 'key' }, { role: 'value', as: 'bytes32' }], reads.text), set)
    wrong(fn('setTextRecord(bytes32,string,string)', 'set-record', [{ role: 'name', as: 'name-string' }, { role: 'key' }, { role: 'value', as: 'text' }], reads.text), set)
    wrong(fn('setTextRecord(bytes32,string)', 'set-record', [label, { role: 'key' }], reads.text), set)
    wrong(fn('unwrap(uint256)', 'unwrap', [{ role: 'token' }]), call('unwrap', [42n]))
  })

  it('is a function whose read answers in a kind its shape does not draw: a holder that is text, a primary name that is an address, a token that stands for an address', () => {
    wrong(fn('reserve(bytes32)', 'claim-name', [label], { ...(reads.holder as NameCallRead), returns: 'text' }), call('reserve', [label32('alice')]))
    wrong(fn('setPrimary(bytes32)', 'set-primary', [label], { ...(reads.primary as NameCallRead), returns: 'address' }), call('setPrimary', [label32('alice')]))
    wrong(fn('unwrap(uint256)', 'unwrap', [{ role: 'token' }], undefined, { ...(reads.nameOf as NameCallRead), returns: 'address' }), call('unwrap', [42n]), { nameOf: addrAnswer(OTHER) })
  })

  it('is any call when the declaration\'s chain is not a whole number', () => {
    for (const chainId of [1.5, Number.NaN, Number.POSITIVE_INFINITY, 2 ** 60]) alike(set, { entry: { ...ENTRY, chainId } })
  })
})

describe('a call to a declared function whose contract\'s code changed', () => {
  const set = call('setTextRecord', [label32('alice'), 'content', 'hello'])
  const reading = (data: Hex, ctx: EthDecoderContext, fields: Parameters<typeof payload>[1] = {}): EthReading => readEthPayload(payload(data, fields), ctx) as EthReading

  it('reads as the unknown call it is today, with one warning ahead of the others', () => {
    const today = reading(set, {})
    const changed = reading(set, context({ code: 'changed', now: textAnswer('before') }))
    expect(changed).toEqual({ ...today, warnings: [NAME_CALL_CODE_CHANGED, ...today.warnings] })
    expect(changed.headline).toMatch(/^Contract call \(unknown function 0x[0-9a-f]{8}\)$/)
    expect(chipsOf(line(set, context({ code: 'changed' })))).toEqual([NAME_CALL_CODE_CHANGED])
  })

  it('says nothing about a call the declaration would not have read in any case', () => {
    for (const [data, fields] of [[set, { value: 1n }], [set, { to: OTHER }], [`${set}00` as Hex, {}], [call('unrelated', [label32('alice')]), {}]] as const) {
      expect(reading(data, context({ code: 'changed' }), fields)).toEqual(reading(data, {}, fields))
    }
  })

  it('keeps the warning ahead of the fee warning of a call that is very costly', () => {
    const costly = readEthPayload(ethPayload('eth-transaction', bytesOf(serializeTransaction({ ...base, maxFeePerGas: 10_000_000_000_000n, to: CONTRACT as Hex, data: set, value: 0n } as TransactionSerializable))), context({ code: 'changed' })) as EthReading
    expect(costly.warnings).toEqual([NAME_CALL_CODE_CHANGED, 'The network fee is very high'])
  })
})

describe('the risk of a call read through a declaration is the risk without it', () => {
  /** What says how the call is worded, which a declaration changes: the facts and the longest line they may be written in. */
  const FACTS = ['headline', 'rows', 'warnings', 'maxLine']
  const structure = (reading: EthReading | null): Record<string, unknown> => Object.fromEntries(Object.entries(reading as EthReading).filter(([key]) => !FACTS.includes(key)))

  it('is the same for every shape: the same kind, contract, chain and unclaimed call, and nothing that rates a power or a severity', () => {
    for (const sample of SAMPLES) {
      const bytes = payload(sample.data)
      const without = readEthPayload(bytes)
      const named = readEthPayload(bytes, context(sample.over))
      expect(named?.headline, sample.headline).toBe(sample.headline)
      expect(without?.headline, sample.headline).toMatch(/^Contract call \(unknown function /)
      expect(structure(named), sample.headline).toEqual(structure(without))
      expect(named).toMatchObject({ kind: 'contract-call', contract: getAddress(CONTRACT), chainId: 1 })
      for (const rated of ['spender', 'unlimited', 'severe', 'longStatement'] as const) expect(named, `${sample.headline} ${rated}`).not.toHaveProperty(rated)
      expect(named?.unclaimed).toEqual({ data: bytesOf(sample.data), value: 0n })
    }
  })

  it('rates a call as the browser rates any call to a contract: high, with no warning of its own and the contract and the data to judge by', () => {
    for (const sample of SAMPLES) {
      const screening = screenPayload({ payloadType: 'eth-transaction', payload: payload(sample.data), origin: ORIGIN })
      expect(screening, sample.headline).toEqual({ risk: 'high', warnings: [], readingWarnings: [], contract: { chainId: 1, address: getAddress(CONTRACT) }, call: { data: bytesOf(sample.data), value: 0n } })
    }
  })

  it('is so because the screening reads the payload with no decoder context, which this test pins', () => {
    const source = readFileSync(resolve(import.meta.dirname, '../../../policy/sign-screening.ts'), 'utf8')
    expect(source).toContain('readEthPayload(input.payload)')
    expect(source).not.toMatch(/readEthPayload\([^)]*,/)
  })

  it('is the same for a call whose code changed, and for one that sends coin', () => {
    const data = SAMPLES[2]?.data as Hex
    for (const [ctx, fields] of [[context({ code: 'changed' }), {}], [context({ now: textAnswer('x') }), { value: 1n }]] as const) {
      expect(structure(readEthPayload(payload(data, fields), ctx))).toEqual(structure(readEthPayload(payload(data, fields))))
    }
  })
})

describe('what the declaration writes never reaches the line', () => {
  it('draws nothing of the integration\'s name or the providers\' names', () => {
    const ctx = context({ integration: 'Reassuring names \u202e Approved by Orivon', providers: ['Zed provider says: safe'], now: textAnswer('x') })
    const facts = line(SAMPLES[2]?.data as Hex, ctx)
    expect(facts).not.toMatch(/Reassuring|Approved|Zed|safe/)
  })

  it('writes the longest call whole: the name at its longest, two content addresses and the warnings, with the network, the contract and the fee', () => {
    const name = `${'a'.repeat(32)}.${'b'.repeat(32)}.${'c'.repeat(20)}.fixturens`
    const facts = line(call('setContent', [dnsOf(name), hashOf(IPNS)]), context({ now: bytesAnswer(hashOf(IPFS), false), signer: OTHER }))
    expect(rowsOf(facts)).toEqual([...HEAD, `Name: ${name}`, `Now: ${IPFS} (not verified)`, `New: ${IPNS}`, FEE])
    expect(parts(facts).some((part) => part.includes('more facts are not shown'))).toBe(false)
    expect(chipsOf(facts)).toEqual([NOT_PUBLISHED])
  })

  it('holds the line to its bound with every row at its longest, and keeps its warnings and its contract', () => {
    const name = `${'a'.repeat(32)}.${'b'.repeat(32)}.${'c'.repeat(20)}.fixturens`
    for (const data of [call('setAddr', [name, OTHER]), call('setTextRecord', [label32('a'.repeat(32)), 'k'.repeat(100), 'v'.repeat(500)])]) {
      const facts = line(data, context({ now: { value: new Uint8Array(0), proven: false }, signer: OTHER }))
      expect(rowsOf(facts).some((row) => row.startsWith('Contract: '))).toBe(true)
      expect(chipsOf(facts)).toEqual(['The browser could not read what it holds now'])
    }
  })
})
