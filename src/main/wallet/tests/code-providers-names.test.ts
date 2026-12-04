import { hexToBytes } from '@noble/hashes/utils.js'
import { encodeFunctionData, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { namehash } from 'viem/ens'
import { describe, expect, it } from 'vitest'
import { NAMES_PRINCIPAL, PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { encodeContenthash } from '../../../protocols/resolution/contenthash-encode.js'
import { MAX_CHIP } from '../../shell/confirm-sheet/confirm-spec.js'
import { createNameChangeBook } from '../name-change-book.js'
import { codeOf, ETH_ADDRESS_0, INTEGRATION, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const RESOLVER = '0xF29100983E058B709F3D539b0c765937B804AC15'
const NAME = 'site.eth'
const KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const abi = parseAbi(['function setContenthash(bytes32 node, bytes hash)'])
const encoded = encodeContenthash(`ipns://${KEY}`)
const NEW_HASH: Hex = encoded.ok ? `0x${Buffer.from(encoded.bytes).toString('hex')}` : '0x'

const calldata = (name = NAME, hash: Hex = NEW_HASH): Hex => encodeFunctionData({ abi, functionName: 'setContenthash', args: [namehash(name), hash] })
const change = (over = {}) => ({ name: NAME, resolver: RESOLVER, previous: new Uint8Array(0), previousProven: true, published: [], ...over })
const transaction = (data: Hex = calldata()) => ({ to: RESOLVER, data: hexToBytes(data.slice(2)), nonce: 7, gas: 80_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 })

interface Held { readonly book: ReturnType<typeof createNameChangeBook>, readonly release: () => void }

async function fixtureWithBook (): Promise<WalletFixture & Held> {
  const book = createNameChangeBook()
  const fixture = await walletFixture({ nameChanges: book })
  return Object.assign(fixture, { book, release: book.hold(SITE, RESOLVER, hexToBytes(calldata().slice(2)), change()) })
}

const signAs = async (fixture: WalletFixture, options: { onBehalfOf?: string, sender?: number, background?: true } = {}, tx: unknown = transaction()): Promise<unknown> =>
  await fixture.router.callInternal(NAMES_PRINCIPAL, 'ETH_0_1', 'signTransaction', [tx], { onBehalfOf: SITE, ...options })

describe('a name change signing through the wallet', () => {
  it('signs for the main address, asks on the tab of the site, and names the name, the old and the new value', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    const signed = await signAs(fixture, { sender: 4 }) as Uint8Array
    expect(signed.length).toBeGreaterThan(100)
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.contents).toBe(tab)
    expect(fixture.sheets[0]?.spec.asker).toMatchObject({ kind: 'site', origin: SITE })
    expect(fixture.sheets[0]?.spec.verb).toBe('change where one of your names points')
    expect(fixture.sheets[0]?.ofPayment).toBe(false)
    const facts = JSON.stringify(fixture.sheets[0]?.spec.facts)
    expect(facts).toContain('site.eth')
    expect(facts).toContain('Now')
    expect(facts).toContain('Not published here for this site')
    expect(facts).toContain(`ipns://${KEY}`)
    // The sheet cuts a chip at its limit with an ellipsis, so a warning longer than that would reach the person unfinished.
    expect(fixture.sheets[0]?.spec.facts.chips.length).toBeGreaterThan(0)
    for (const chip of fixture.sheets[0]?.spec.facts.chips ?? []) expect(chip.text.length).toBeLessThanOrEqual(MAX_CHIP)
    expect(fixture.log.recent()[0]).toMatchObject({ principal: SITE, outcome: 'signed' })
    expect(await fixture.router.callInternal(NAMES_PRINCIPAL, 'ETH_0_1', 'getAddresses', [], { onBehalfOf: SITE, sender: 4 })).toEqual([ETH_ADDRESS_0])
  })

  it('says plainly when the new value is an address this browser published for the site, and warns of nothing', async () => {
    const book = createNameChangeBook()
    const fixture = await walletFixture({ nameChanges: book })
    book.hold(SITE, RESOLVER, hexToBytes(calldata().slice(2)), change({ published: [`ipns://${KEY}`] }))
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    await signAs(fixture, { sender: 4 })
    const facts = JSON.stringify(fixture.sheets[0]?.spec.facts)
    expect(facts).toContain('Published here')
    expect(facts).not.toContain('was not published')
  })

  it('signs nothing without the person: Reject answers denied and the Account is not used', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'reject'
    fixture.newTab(4)
    expect(await codeOf(signAs(fixture, { sender: 4 }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('signs only the change the browser holds for this site: another transaction, another site or a released change is denied before any sheet', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    expect(await codeOf(signAs(fixture, { sender: 4 }, transaction(calldata('other.eth'))))).toBe('denied')
    expect(await codeOf(signAs(fixture, { sender: 4 }, { ...transaction(), to: '0x1111111111111111111111111111111111111111' }))).toBe('denied')
    expect(await codeOf(signAs(fixture, { onBehalfOf: 'https://other.example', sender: 4 }))).toBe('denied')
    fixture.release()
    expect(await codeOf(signAs(fixture, { sender: 4 }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('answers the names caller nothing but an address and a held transaction', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    const typed = JSON.stringify({ types: { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'chainId', type: 'uint256' }], Mail: [{ name: 'contents', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'Shop', chainId: 1 }, message: { contents: 'hi' } })
    for (const [fn, args] of [['signMessage', [new TextEncoder().encode('hello')]], ['signTypedData', [typed]]] as const) {
      expect(await codeOf(fixture.router.callInternal(NAMES_PRINCIPAL, 'ETH_0_1', fn, args, { onBehalfOf: SITE, sender: 4 })), fn).toBe('denied')
    }
    expect(await codeOf(fixture.router.callInternal(NAMES_PRINCIPAL, 'BTC_0_1', 'getAddresses', [], { onBehalfOf: SITE, sender: 4 }))).not.toBe('resolved')
    expect(fixture.sheets).toEqual([])
  })

  it('does not hand the held change to a payment or to a site that signs the same bytes', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [transaction()], { onBehalfOf: SITE, sender: 4 })
    await fixture.call('ETH_0_1', 'signTransaction', [transaction()], { tab })
    expect(fixture.sheets).toHaveLength(2)
    for (const sheet of fixture.sheets) {
      expect(JSON.stringify(sheet.spec.facts)).not.toContain('site.eth')
      expect(JSON.stringify(sheet.spec.facts)).toContain('The browser cannot tell which name this changes')
      for (const chip of sheet.spec.facts.chips) expect(chip.text.length).toBeLessThanOrEqual(MAX_CHIP)
    }
  })

  it('does not answer the names name when a call merely carries it, through the page door', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [transaction()], { caller: NAMES_PRINCIPAL, tab }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [transaction()], { caller: NAMES_PRINCIPAL, onBehalfOf: SITE, sender: 4 }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { caller: NAMES_PRINCIPAL, tab }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks nowhere when the tab has left the site or there is no tab', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    tab.origin = 'https://elsewhere.example'
    expect(await codeOf(signAs(fixture, { sender: 4 }))).toBe('closed')
    expect(await codeOf(signAs(fixture))).toBe('closed')
    expect(fixture.sheets).toEqual([])
  })

  it('asks for an integration working for no site as the integration, and still on the wallet\'s page', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    fixture.book.hold(INTEGRATION, RESOLVER, hexToBytes(calldata().slice(2)), change())
    await fixture.router.callInternal(NAMES_PRINCIPAL, 'ETH_0_1', 'signTransaction', [transaction()], { onBehalfOf: INTEGRATION })
    expect(fixture.sheets[0]?.spec.asker).toEqual({ kind: 'internal', label: 'The integration from https://attila.example' })
  })

  it('marks no payment: the sheet is the wallet\'s ordinary one', async () => {
    const fixture = await fixtureWithBook()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    await signAs(fixture, { sender: 4 })
    expect(fixture.sheets.map((sheet) => sheet.ofPayment)).toEqual([false])
  })
})
