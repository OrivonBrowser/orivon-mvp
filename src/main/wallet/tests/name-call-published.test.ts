// The addresses this browser published for a site, which the wallet lists for the installed Crypto beside a call a name system declared: asked for the site and page that asked,
// only when a declaration names the contract, and a list that cannot be had reads as a list of nothing. What the Crypto draws of them is tested in its package.
import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi } from 'viem'
import { describe, expect, it } from 'vitest'
import { claimData, CONTENT, describing, labelOf, OTHER, plain, REGISTRY, SET_CONTENT, SIGNATURES } from '../../../packages/wallet/eth/told/tests/world.js'
import { writeContenthash } from '../../../standards/record-writing.js'
import type { PublishedFor } from '../published-seat.js'
import { toldWorld } from './told-world-support.js'
import type { ToldWorldOptions } from './told-world-support.js'
import { nextSheet, SITE } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const deployed = plain(SIGNATURES)
const contract = describing(deployed, { functions: [SET_CONTENT, ...describing(deployed).functions] })

const spelled = (address: string): { readonly address: string, readonly bytes: Uint8Array } => {
  const encoded = writeContenthash(address, ['ipfs', 'bzz'])
  if (!encoded.ok) throw new Error(address)
  return encoded
}
const OLD = spelled('ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi')
const MINE = spelled('ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8')
const NOT_PUBLISHED = { kind: 'caution', text: 'Not published here for this site: make sure you control it', quoted: true }

const setContent = hexToBytes(encodeFunctionData({ abi: parseAbi(['function setContent(bytes32 name, bytes hash)']), args: [labelOf('alice'), `0x${Buffer.from(MINE.bytes).toString('hex')}`] } as never).slice(2))

async function sheetOf (fixture: WalletFixture, to = REGISTRY, data = setContent) {
  fixture.auto.answer = 'reject'
  const tab = fixture.newTab(7)
  await fixture.call('ETH_0_1', 'signTransaction', [{ to, data }], { tab }).catch(() => undefined)
  return (await nextSheet(fixture)).spec
}

const rowOf = (spec: Awaited<ReturnType<typeof sheetOf>>, label: string) => spec.facts.rows.find((row) => row.label === label)
const world = async (over: ToldWorldOptions = {}) => await toldWorld({ contract, world: { [REGISTRY]: deployed }, content: OLD.bytes, ...over })

describe('the addresses published for a site, listed for a call a name system declared', () => {
  it('asks for them once, for the site and page that asked, and the address among them is marked', async () => {
    expect(CONTENT.returns).toBe('contenthash')
    const asked: PublishedFor[] = []
    const { fixture } = await world({ published: async (call) => { asked.push(call); return [MINE.address] } })
    const spec = await sheetOf(fixture)
    expect(spec.facts.headline).toBe('Change where alice.demo points')
    expect(rowOf(spec, 'Now')?.value).toBe(OLD.address)
    expect(rowOf(spec, 'Published here')?.value).toBe('Yes, for this site')
    expect(spec.facts.chips).toEqual([])
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ origin: SITE, sender: 7 })
    expect(asked[0]?.caller).toContain('shop.example')
  })

  it('reads a list that cannot be had, and a build that lists none, as a list of nothing, and still draws the sheet', async () => {
    for (const published of [async (): Promise<readonly string[]> => { throw new Error('no node') }, undefined]) {
      const { fixture } = await world(published === undefined ? {} : { published })
      const spec = await sheetOf(fixture)
      expect(spec.facts.headline).toBe('Change where alice.demo points')
      expect(rowOf(spec, 'Published here')).toBeUndefined()
      expect(spec.facts.chips).toEqual([NOT_PUBLISHED])
    }
  })

  it('reads a list that never answers as a list of nothing, once the wallet\'s own bound has passed', async () => {
    const { fixture } = await world({ published: async () => await new Promise<readonly string[]>(() => {}) })
    const spec = await sheetOf(fixture)
    expect(spec.facts.chips).toEqual([NOT_PUBLISHED])
  }, 15_000)

  it('does not ask for the list for a call to a contract no name system declared', async () => {
    let asked = 0
    const { fixture } = await world({ published: async () => { asked += 1; return [] } })
    await sheetOf(fixture, OTHER, claimData('alice'))
    expect(asked).toBe(0)
  })
})
