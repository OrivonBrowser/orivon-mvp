import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, namehash, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import { writeContenthash } from '../../../../../standards/record-writing.js'
import { createToldReader } from '../index.js'
import { NAME_CALL_READ_MS } from '../name-call.js'
import { nameCallHashOf } from '../told-input.js'
import {
  claimData, confirming, describing, FIRST, held, HELD_BY, IMPLEMENTATION, labelOf, nodeWith, OTHER, plain, REGISTRY, rowOf, SECOND, SET_CONTENT, SIGNATURES, setTextData, sheetOf, UNKNOWN, FUNCTIONS, SIGNER
} from './world.js'
import type { Deployed, ToldOptions } from './world.js'
import { ERC1967_IMPLEMENTATION_SLOT } from '../code-walk.js'

const CHANGED = 'This contract changed since it was checked: effect unknown'
const MAYBE = 'Any inherited address and records stop applying once sent'
const NOT_PUBLISHED = { kind: 'caution', text: 'Not published here for this site: make sure you control it' }

const spelled = (address: string): { readonly address: string, readonly bytes: Uint8Array } => {
  const encoded = writeContenthash(address, ['ipfs', 'bzz'])
  if (!encoded.ok) throw new Error(address)
  return encoded
}
const OLD = spelled('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')
const MINE = spelled('ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8')
const contentContract = describing(held, { functions: [SET_CONTENT, ...FUNCTIONS] })
const setContent = (label: string, address: string): Uint8Array => hexToBytes(encodeFunctionData({ abi: parseAbi(['function setContent(bytes32 name, bytes hash)']), args: [labelOf(label), `0x${Buffer.from(spelled(address).bytes).toString('hex')}`] } as never).slice(2))
const content: ToldOptions = { contract: contentContract, content: OLD.bytes }

describe('the reading of a call to a contract a name system declared', () => {
  it('reads a confirmed call: the name, what it holds now by the Crypto\'s own proven read, and the row naming who described it and who checked', async () => {
    const { reading, asked } = await sheetOf(claimData('alice'), { holder: HELD_BY })
    expect(reading.facts.headline).toBe('Register alice.demo')
    expect(rowOf(reading, 'Name')).toBe('alice.demo')
    expect(rowOf(reading, 'Holder now')).toBe(HELD_BY)
    expect(rowOf(reading, 'Described by')).toBe(`Demo names, checked by ${FIRST}`)
    expect(reading.facts.chips).toEqual([{ kind: 'caution', text: 'This name already belongs to another address' }])
    expect(reading.note).toBe('[wallet] name call claim-name read, code proven, by demo.names')
    expect(reading.names).toEqual(['alice.demo'])
    expect(asked.filter((read) => read.fn === 'call').map((read) => (read.args[0] as { to: string }).to)).toEqual([REGISTRY])
    expect(asked.every((read) => read.proof === 'with' && read.code === 'ETH_NET_0_1_READONLY')).toBe(true)
  })

  it('shows the new value and the old one of a record, names the key in the headline and draws the cautious words on a set record only', async () => {
    const { reading } = await sheetOf(setTextData('alice', 'url', 'https://new.example'), { text: 'https://old.example' })
    expect(reading.facts.headline).toBe('Change the url record of alice.demo')
    expect(rowOf(reading, 'Record')).toBe('url')
    expect(rowOf(reading, 'Now')).toBe('"https://old.example"')
    expect(rowOf(reading, 'New')).toBe('"https://new.example"')
    expect(rowOf(reading, 'Other records')).toBe(MAYBE)
    expect(rowOf((await sheetOf(claimData('alice'))).reading, 'Other records')).toBeUndefined()
  })

  it('marks every value it read "(not verified)" when the node did not prove the code and the answers, and says so in the log', async () => {
    const { reading } = await sheetOf(claimData('alice'), { proven: false, holder: HELD_BY })
    expect(reading.facts.headline).toBe('Register alice.demo')
    expect(rowOf(reading, 'Holder now')).toBe(`${HELD_BY} (not verified)`)
    expect(reading.note).toBe('[wallet] name call claim-name read, code unproven, by demo.names')
  })

  it('keeps the risk the first reading had, whatever the declaration says', async () => {
    for (const risk of [2, 5, 8, 10]) {
      expect((await sheetOf(claimData('alice'), { risk })).reading.risk, String(risk)).toBe(risk)
    }
  })

  it('keeps its own headline when a provider also explains the function, with the provider\'s words in their own block', async () => {
    const claim = { selector: '0x4e71d92d', signature: 'claim(bytes32)', params: ['name'], does: 'Takes {name}', movesValue: false, grantsPower: false }
    const { toFunctionSelector } = await import('viem')
    const { reading } = await sheetOf(claimData('alice'), { holder: HELD_BY, providers: (hash) => [confirming(FIRST, hash, [{ ...claim, selector: toFunctionSelector('claim(bytes32)') }])] })
    expect(reading.facts.headline).toBe('Register alice.demo')
    expect(rowOf(reading, 'Holder now')).toBe(HELD_BY)
    expect(reading.explained).toMatchObject({ by: FIRST, signature: 'claim(name)' })
  })
})

describe('what leaves the facts as they were, and what the log says', () => {
  const plainSheet = async (over: ToldOptions & { fields?: { value?: bigint } } = {}, data = claimData('alice')) => {
    const sheet = await sheetOf(data, over)
    expect(sheet.reading.facts.headline).toMatch(UNKNOWN)
    expect(rowOf(sheet.reading, 'Described by')).toBeUndefined()
    return sheet
  }
  const note = async (over: ToldOptions & { fields?: { value?: bigint } }, data?: Uint8Array): Promise<string | undefined> => (await plainSheet(over, data)).reading.note

  it('does not read a declaration no provider confirms: none asked, or one that judged the contract and does not list its hash', async () => {
    expect(await note({ providers: () => [] })).toBe('[wallet] name call not read: unconfirmed')
    expect(await note({ providers: () => [confirming(FIRST, undefined)] })).toBe('[wallet] name call not read: unconfirmed')
    expect(await note({ providers: () => [confirming(FIRST, `sha256:${'ab'.repeat(32)}`)] })).toBe('[wallet] name call not read: unconfirmed')
  })

  it('does not read a declaration a provider is silent about, or is still asking about, and asks the node nothing', async () => {
    const silent = await plainSheet({ providers: (hash) => [confirming(FIRST, hash), { by: SECOND, says: 'not-judged' }] })
    expect(silent.reading.note).toBe('[wallet] name call not read: some-silent')
    expect(silent.asked).toEqual([])
    const asking = await plainSheet({ providers: (hash) => [confirming(FIRST, hash), { by: SECOND, says: 'asking' }] })
    expect(asking.reading.note).toBe('[wallet] name call not read: pending')
    expect(asking.asked).toEqual([])
  })

  it('reads a declaration both providers confirm, and names both', async () => {
    const { reading } = await sheetOf(claimData('alice'), { providers: (hash) => [confirming(FIRST, hash), confirming(SECOND, hash)] })
    expect(rowOf(reading, 'Described by')).toBe(`Demo names, checked by ${FIRST}, ${SECOND}`)
  })

  it('does not read a call whose contract the router asks another integration for', async () => {
    const other = await plainSheet({ answers: false })
    expect(other.reading.note).toBe('[wallet] name call not read: answerer-elsewhere')
    expect(other.asked).toEqual([])
  })

  it('takes no declaration whose hash is not the entry\'s own, so a provider\'s confirmation never covers another entry', async () => {
    const other = nameCallHashOf(describing(held, { namespace: '.other' }))
    const sheet = await plainSheet({ namedHash: other, providers: () => [confirming(FIRST, other)] })
    expect(sheet.reading.note).toBe('[sheet-words] not explained: none; risk high by nobody-explains')
    expect(sheet.asked).toEqual([])
  })

  it('takes no declaration an install would refuse: a claimed selector or a pinned contract', async () => {
    const claimed = describing(held, { functions: [{ ...FUNCTIONS[0]!, signature: 'transfer(address,uint256)' }] })
    const pinned = describing(held, { address: '0x000000000022d473030f116ddee9f6b43ac78ba3' })
    for (const contract of [claimed, pinned]) expect((await plainSheet({ contract })).asked).toEqual([])
  })

  it('does not read a call that sends coin, one that is not the canonical encoding, or a name that is not a lower-case ASCII label', async () => {
    expect(await note({ fields: { value: 1n } })).toBe('[wallet] name call not read: value-sent')
    expect(await note({}, claimData('alice').subarray(0, 20))).toBe('[wallet] name call not read: not-canonical')
    const odd = hexToBytes(encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [`0x${'ff'.repeat(32)}`] } as never).slice(2))
    expect(await note({}, odd)).toBe('[wallet] name call not read: name-unreadable')
  })

  it('does not read a call when the key that signs was not handed over', async () => {
    const sheet = await sheetOf(claimData('alice'), { keys: [] })
    expect(sheet.reading.facts.headline).toMatch(UNKNOWN)
  })

  it('says nothing of a call to a contract no declaration names', async () => {
    const { reading } = await sheetOf(claimData('alice'), { fields: { to: OTHER } })
    expect(reading.facts.headline).toMatch(UNKNOWN)
    expect(reading.note).not.toMatch(/name call/)
    expect(reading.names).toBeUndefined()
  })
})

describe('when the code at the contract is not the code that was checked', () => {
  const changed = plain(SIGNATURES, [0x60, 0x01, 0x50])

  it('keeps the unknown call with a danger chip first, and says code-changed', async () => {
    const { reading } = await sheetOf(claimData('alice'), { world: { [REGISTRY]: changed } })
    expect(reading.facts.headline).toMatch(UNKNOWN)
    expect(reading.facts.chips[0]).toEqual({ kind: 'danger', text: CHANGED })
    expect(rowOf(reading, 'Described by')).toBeUndefined()
    expect(reading.note).toBe('[wallet] name call not read: code-changed')
  })

  it('says implementation-changed when the proxy\'s implementation slot or its code is not the declared one', async () => {
    // The proxy's own code hands every call to the address in the ERC-1967 implementation slot.
    const forwarder = Uint8Array.from([...[0, 0, 0, 0].flatMap(() => [0x60, 0x00]), 0x7f, ...hexToBytes(ERC1967_IMPLEMENTATION_SLOT.slice(2)), 0x54, 0x5a, 0xf4, 0x00])
    const behind = describing({ code: forwarder }, { implementation: { address: IMPLEMENTATION, codeHash: describing(held).codeHash } })
    const proxied = async (deployed: Deployed) => await sheetOf(claimData('alice'), { contract: behind, world: { [REGISTRY]: deployed, [IMPLEMENTATION]: held } })
    expect((await proxied({ code: forwarder, implementation: IMPLEMENTATION })).reading.facts.headline).toBe('Register alice.demo')
    const moved = await proxied({ code: forwarder, implementation: OTHER })
    expect(moved.reading.facts.headline).toMatch(UNKNOWN)
    expect(moved.reading.facts.chips[0]).toEqual({ kind: 'danger', text: CHANGED })
    expect(moved.reading.note).toBe('[wallet] name call not read: implementation-changed')
  })

  it('says code-unread when the node gave no answer about the code', async () => {
    const { reading } = await sheetOf(claimData('alice'), { refusing: true })
    expect(reading.facts.headline).toMatch(UNKNOWN)
    expect(reading.note).toBe('[wallet] name call not read: code-unread')
  })

  it('waits for a node that never answers no longer than the call has left, and then keeps the unknown call', async () => {
    const began = Date.now()
    const { reading } = await sheetOf(claimData('alice'), { silent: true, deadlineAt: Date.now() + 40 })
    expect(Date.now() - began).toBeLessThan(NAME_CALL_READ_MS - 1_000)
    expect(reading.facts.headline).toMatch(UNKNOWN)
    expect(reading.note).toBe('[wallet] name call not read: code-unread')
  })

  it('reads the call when the node gave the code but no answer for what it holds now, with the row saying so', async () => {
    const { reading } = await sheetOf(claimData('alice'), { noViews: true })
    expect(reading.facts.headline).toBe('Register alice.demo')
    expect(rowOf(reading, 'Holder now')).toBe('the browser could not read it')
    expect(reading.facts.chips).toEqual([{ kind: 'caution', text: 'The browser could not read what it holds now' }])
  })
})

describe('the reading of a call that points a name at an address', () => {
  it('names the address it pointed at and the address it will, and marks one this browser published for the site', async () => {
    const { reading } = await sheetOf(setContent('alice', MINE.address), { ...content, published: [MINE.address] })
    expect(reading.facts.headline).toBe('Change where alice.demo points')
    expect(rowOf(reading, 'Now')).toBe(OLD.address)
    expect(rowOf(reading, 'New')).toBe(MINE.address)
    expect(rowOf(reading, 'Published here')).toBe('Yes, for this site')
    expect(reading.facts.chips).toEqual([])
  })

  it('warns that an address the browser did not publish for the site is one to be sure of, a list of nothing included', async () => {
    for (const published of [[OLD.address], [], undefined]) {
      const { reading } = await sheetOf(setContent('alice', MINE.address), { ...content, ...(published === undefined ? {} : { published }) })
      expect(rowOf(reading, 'Published here')).toBeUndefined()
      expect(reading.facts.chips).toEqual([NOT_PUBLISHED])
    }
  })

  it('marks what the record held when the node did not prove it, and says what it cannot read', async () => {
    const unproven = await sheetOf(setContent('alice', MINE.address), { ...content, proven: false })
    expect(rowOf(unproven.reading, 'Now')).toBe(`${OLD.address} (not verified)`)
    expect(rowOf((await sheetOf(setContent('alice', MINE.address), { ...content, content: new Uint8Array() })).reading, 'Now')).toBe('none')
    expect(rowOf((await sheetOf(setContent('alice', MINE.address), { ...content, content: Uint8Array.of(1, 2, 3) })).reading, 'Now')).toBe('a value the browser cannot read (0x010203)')
  })

  it('shows a name given only as its hash by the hash, says it cannot tell which name it changes, and names it when the chain carries it', async () => {
    const byHash = describing(held, { functions: [{ ...SET_CONTENT, args: [{ role: 'name', as: 'namehash' }, { role: 'value', as: 'contenthash' }] }, ...FUNCTIONS] })
    const data = hexToBytes(encodeFunctionData({ abi: parseAbi(['function setContent(bytes32 node, bytes hash)']), args: [namehash('alice.demo'), `0x${Buffer.from(MINE.bytes).toString('hex')}`] }).slice(2))
    const unknown = await sheetOf(data, { ...content, contract: byHash, published: [MINE.address] })
    expect(unknown.reading.facts.headline).toBe('Change where a name points')
    expect(rowOf(unknown.reading, 'Node')).toBe(namehash('alice.demo'))
    expect(unknown.reading.facts.chips).toEqual([{ kind: 'caution', text: 'The browser cannot tell which name this changes' }])
    const known = await sheetOf(data, { ...content, contract: byHash, names: ['alice.demo'] })
    expect(known.reading.facts.headline).toBe('Change where alice.demo points')
  })
})

describe('the names a declared call changes', () => {
  it('hold the name the arguments spell first, once, then the names the chain carried', async () => {
    const { reading } = await sheetOf(claimData('alice'), { names: ['bob.demo', 'alice.demo'] })
    expect(reading.names).toEqual(['alice.demo', 'bob.demo'])
  })

  it('keep the spelled name when the chain carries as many names as the answer holds, and are given for a call no provider confirmed', async () => {
    const names = Array.from({ length: 80 }, (_, at) => `n${at.toString()}.demo`)
    const { reading } = await sheetOf(claimData('alice'), { names, providers: () => [] })
    expect(reading.names).toHaveLength(64)
    expect(reading.names?.[0]).toBe('alice.demo')
  })
})

describe('whether a signed name call has set what it says', () => {
  const data = setTextData('alice', 'url', 'https://new.example')

  it('answers pending while the node holds the old record and landed once it answers the new one', async () => {
    const { reader, payload } = await sheetOf(data, { text: 'https://old.example' })
    expect(await reader.landed(nodeWith({ text: 'https://old.example' }), payload)).toBe('pending')
    expect(await reader.landed(nodeWith({ text: '' }), payload)).toBe('pending')
    expect(await reader.landed(nodeWith({ text: 'https://new.example' }), payload)).toBe('landed')
  })

  it('is unread while the node is silent or refuses, and for a payload it never read', async () => {
    const { reader, payload } = await sheetOf(data)
    expect(await reader.landed(nodeWith({ refusing: true }), payload)).toBe('unread')
    expect(await reader.landed({ ...nodeWith({ silent: true }), deadlineAt: Date.now() + 20 }, payload)).toBe('unread')
    expect(await createToldReader().landed(nodeWith(), payload)).toBe('unread')
  })

  it('has nothing to follow for a call that writes no record the browser can spell', async () => {
    const { reader, payload } = await sheetOf(claimData('alice'), { holder: SIGNER })
    expect(await reader.landed(nodeWith({ holder: SIGNER }), payload)).toBe('unread')
  })
})
