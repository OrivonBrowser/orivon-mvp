// The signing sheet of a call that points a name at an address, for a contract a name system declared: the name, what the record held, read by the browser itself and
// marked when it was not proven, and whether the new address is one this browser published for the site that asks. The list is asked only for a call that sets a contenthash,
// for the site and page that asked, and a list that cannot be had reads as a list of nothing.
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, namehash, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import { encodeContenthash } from '../../../protocols/ens/contenthash-encode.js'
import { REGISTRY, SET_CONTENT, SIGNATURES_WITH_CONTENT, describing, plain } from '../../integrations/tests/name-call-world.js'
import { PRINCIPAL, labelOf, nameCallLines, setTextData, worldOf } from './name-call-sheet-support.js'
import type { WorldOptions } from './name-call-sheet-support.js'
import { nextSheet, SITE } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'
import type { PublishedFor } from '../published-seat.js'

const deployed = plain(SIGNATURES_WITH_CONTENT)
const contract = describing(deployed, { functions: [SET_CONTENT, ...describing(deployed).functions] })

const spelled = (address: string): { readonly address: string, readonly bytes: Uint8Array } => {
  const encoded = encodeContenthash(address)
  if (!encoded.ok) throw new Error(address)
  return encoded
}
const OLD = spelled('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')
const MINE = spelled('ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8')
const NOT_PUBLISHED = { kind: 'caution', text: 'Not published here for this site: make sure you control it' }

const setContent = (label: string, address: string): Uint8Array => hexToBytes(encodeFunctionData({ abi: parseAbi(['function setContent(bytes32 name, bytes hash)']), args: [labelOf(label), `0x${Buffer.from(spelled(address).bytes).toString('hex')}`] } as never).slice(2))

async function sheetOf (fixture: WalletFixture, data: Uint8Array) {
  fixture.auto.answer = 'reject'
  const tab = fixture.newTab(7)
  await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data }], { tab }).catch(() => undefined)
  return (await nextSheet(fixture)).spec
}

const rowOf = (spec: Awaited<ReturnType<typeof sheetOf>>, label: string) => spec.facts.rows.find((row) => row.label === label)

const world = async (over: WorldOptions = {}) => await worldOf({ contract, world: { [REGISTRY]: deployed }, content: OLD.bytes, ...over })

describe('the sheet of a call that points a name at an address', () => {
  it('names the name, the address it pointed at, read by the browser, and the address it will, and marks one this browser published for the site', async () => {
    const asked: PublishedFor[] = []
    const { fixture } = await world({ published: async (call) => { asked.push(call); return [MINE.address] } })
    const spec = await sheetOf(fixture, setContent('alice', MINE.address))
    expect(spec.facts.headline).toBe('Change where alice.demo points')
    expect(rowOf(spec, 'Name')?.value).toBe('alice.demo')
    expect(rowOf(spec, 'Now')?.value).toBe(OLD.address)
    expect(rowOf(spec, 'New')?.value).toBe(MINE.address)
    expect(rowOf(spec, 'Published here')?.value).toBe('Yes, for this site')
    expect(spec.facts.chips).toEqual([])
    expect(nameCallLines(fixture)).toEqual(['[wallet] name call set-record by demo: now proven, code proven'])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ origin: SITE, sender: 7 })
    expect(asked[0]?.caller).toContain('shop.example')
  })

  it('warns that an address the browser did not publish for the site is one to be sure of, and marks nothing', async () => {
    const { fixture } = await world({ published: async () => [OLD.address] })
    const spec = await sheetOf(fixture, setContent('alice', MINE.address))
    expect(rowOf(spec, 'Published here')).toBeUndefined()
    expect(spec.facts.chips).toEqual([NOT_PUBLISHED])
  })

  it('reads a list that cannot be had, and a build that lists none, as a list of nothing, and still draws the sheet', async () => {
    for (const published of [async (): Promise<readonly string[]> => { throw new Error('no node') }, undefined]) {
      const { fixture } = await world(published === undefined ? {} : { published })
      const spec = await sheetOf(fixture, setContent('alice', MINE.address))
      expect(spec.facts.headline).toBe('Change where alice.demo points')
      expect(rowOf(spec, 'Published here')).toBeUndefined()
      expect(spec.facts.chips).toEqual([NOT_PUBLISHED])
    }
  })

  it('reads a list that never answers as a list of nothing, once the sheet\'s own bound has passed', async () => {
    const { fixture } = await world({ deadlineMs: 150, published: async () => await new Promise<readonly string[]>(() => {}) })
    const spec = await sheetOf(fixture, setContent('alice', MINE.address))
    expect(spec.facts.chips).toEqual([NOT_PUBLISHED])
  })

  it('does not ask for the list for a call that sets no contenthash', async () => {
    let asked = 0
    const { fixture } = await world({ text: 'https://old.example', published: async () => { asked += 1; return [] } })
    const spec = await sheetOf(fixture, setTextData('alice', 'url', 'https://new.example'))
    expect(spec.facts.headline).toBe('Change the url record of alice.demo')
    expect(asked).toBe(0)
  })

  it('marks what the record held "(not verified)" when the node did not prove it, and says it could not read it when the node gave no answer', async () => {
    const unproven = await world({ proven: false, published: async () => [MINE.address] })
    const spec = await sheetOf(unproven.fixture, setContent('alice', MINE.address))
    expect(rowOf(spec, 'Now')?.value).toBe(`${OLD.address} (not verified)`)
    expect(nameCallLines(unproven.fixture)).toEqual(['[wallet] name call set-record by demo: now unproven, code unproven'])

    const empty = await world({ content: new Uint8Array(), published: async () => [MINE.address] })
    expect(rowOf(await sheetOf(empty.fixture, setContent('alice', MINE.address)), 'Now')?.value).toBe('none')

    const silent = await world({ content: new Uint8Array([1, 2, 3]), published: async () => [MINE.address] })
    const odd = await sheetOf(silent.fixture, setContent('alice', MINE.address))
    expect(rowOf(odd, 'Now')?.value).toBe('a value the browser cannot read (0x010203)')
  })
})

describe('what the resolver that answers for the name says of its other records', () => {
  const NOTE = { label: 'Other records' }
  const INHERITED = 'Its inherited address and records stop applying once sent'
  const MAYBE = 'Any inherited address and records stop applying once sent'
  /** The sheet of a call the answering resolver made itself (`caller` is its principal), with the word it said, or none. */
  const say = async (word: 'inherited' | 'set' | 'unknown' | undefined, caller: string = PRINCIPAL, data: Uint8Array = setContent('alice', MINE.address)) => {
    const { fixture } = await world({ published: async () => [MINE.address] })
    fixture.auto.answer = 'reject'
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data }], { tab: fixture.newTab(7), caller, ...(word === undefined ? {} : { otherRecords: word }) }).catch(() => undefined)
    return (await nextSheet(fixture)).spec
  }
  const noteOf = (spec: Awaited<ReturnType<typeof say>>) => spec.facts.rows.find((row) => row.label === NOTE.label)

  it('draws the resolver\'s word as a line of the request\'s box under its name, never as a caution of the browser\'s own', async () => {
    const inherited = await say('inherited')
    expect(noteOf(inherited)).toEqual({ label: 'Other records', value: INHERITED, payload: true })
    expect(inherited.saidBy).toBe(inherited.facts.rows.find((row) => row.label === 'Described by')?.value.split(',')[0])
    expect(inherited.facts.chips.map((chip) => chip.text)).not.toContain(INHERITED)
    expect(noteOf(await say('unknown'))?.value).toBe(MAYBE)
  })

  it('says nothing when the resolver says the name has records of its own, and the cautious words when it says nothing', async () => {
    const own = await say('set')
    expect(noteOf(own)).toBeUndefined()
    expect(own.saidBy).toBeUndefined()
    // With no word the cautious words are the browser's own row, outside the box of what the resolver said, and no one is named as having said them.
    const unsaid = await say(undefined)
    expect(noteOf(unsaid)).toEqual({ label: 'Other records', value: MAYBE, shell: true })
    expect(unsaid.saidBy).toBeUndefined()
  })

  it('ignores the word of a caller that is not the resolver answering for the contract, and draws the cautious words as the browser\'s own row', async () => {
    const site = await say('inherited', SITE)
    expect(noteOf(site)).toEqual({ label: 'Other records', value: MAYBE, shell: true })
    expect(site.saidBy).toBeUndefined()
  })

  it('says it of a call that sets a record and of no other', async () => {
    const claim = await say('inherited', PRINCIPAL, hexToBytes(encodeFunctionData({ abi: parseAbi(['function claim(bytes32 name)']), args: [labelOf('alice')] }).slice(2)))
    expect(noteOf(claim)).toBeUndefined()
    expect(claim.saidBy).toBeUndefined()
  })
})

describe('a call that gives the name as its hash, from a site that carries no name', () => {
  const byHash = describing(deployed, { functions: [{ ...SET_CONTENT, args: [{ role: 'name', as: 'namehash' }, { role: 'value', as: 'contenthash' }] }, ...describing(deployed).functions] })
  const data = hexToBytes(encodeFunctionData({ abi: parseAbi(['function setContent(bytes32 node, bytes hash)']), args: [namehash('alice.demo'), `0x${Buffer.from(spelled(MINE.address).bytes).toString('hex')}`] }).slice(2))

  it('shows the hash, says the browser cannot tell which name it changes, and still shows what the hash holds now as the browser read it', async () => {
    const { fixture } = await world({ contract: byHash, published: async () => [MINE.address] })
    const spec = await sheetOf(fixture, data)
    expect(spec.facts.headline).toBe('Change where a name points')
    expect(rowOf(spec, 'Node')?.value).toBe(namehash('alice.demo'))
    expect(rowOf(spec, 'Name')).toBeUndefined()
    expect(rowOf(spec, 'Now')?.value).toBe(OLD.address)
    expect(rowOf(spec, 'New')?.value).toBe(MINE.address)
    expect(spec.facts.chips).toEqual([{ kind: 'caution', text: 'The browser cannot tell which name this changes' }])
  })

  it('marks what the hash holds now when the node did not prove it', async () => {
    const { fixture } = await world({ contract: byHash, proven: false })
    const spec = await sheetOf(fixture, data)
    expect(rowOf(spec, 'Now')?.value).toBe(`${OLD.address} (not verified)`)
  })
})
