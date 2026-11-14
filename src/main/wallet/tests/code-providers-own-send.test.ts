import { hexToBytes } from '@noble/hashes/utils.js'
import { hex } from '@scure/base'
import { describe, expect, it, vi } from 'vitest'
import { NAMES_PRINCIPAL, PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { MAX_CHIP } from '../../shell/confirm-sheet/confirm-spec.js'
import { createSendBook, OWN_SEND_ORIGIN } from '../send-book.js'
import type { SendBook, SendEntry } from '../send-book.js'
import { codeOf, ETH_ADDRESS_0, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const word = (value: string): string => value.replace(/^0x/, '').padStart(64, '0')
const PAYEE = '0x2222222222222222222222222222222222222222'
const ELSEWHERE = '0x3333333333333333333333333333333333333333'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const FEES = { nonce: 7, gas: 70_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }

const ether = (to = PAYEE) => ({ to, value: '0xde0b6b3a7640000', ...FEES })
const token = (to = PAYEE) => ({ to: USDC, data: hexToBytes(`a9059cbb${word(to)}${word((25_000_000).toString(16))}`), ...FEES })

const ROWS = [{ label: 'Paid to', value: 'alice.example' }, { label: 'Account', value: PAYEE }, { label: 'Proof', value: 'Not proven' }]
const CAUTION = 'Not proven: Orivon could not check this account itself'
const entry = (over: Partial<SendEntry> = {}): SendEntry => ({ code: 'ETH_0_1', account: PAYEE, rows: ROWS, cautions: [CAUTION], ...over })

interface Held { readonly book: SendBook, readonly release: () => void }

async function ready (over: Partial<SendEntry> = {}, hold = true): Promise<WalletFixture & Held> {
  const book = createSendBook()
  const fixture = await walletFixture({ sends: book })
  fixture.auto.answer = 'confirm'
  const held = hold ? book.hold(entry(over)) : undefined
  return Object.assign(fixture, { book, release: held?.ok === true ? held.release : () => {} })
}

/** A signature as the payments ask for it on behalf of the wallet's own page: on the page's tab, or in the background. */
const sign = async (fixture: WalletFixture, transaction: unknown, options: { onBehalfOf?: string, sender?: number, background?: true } = { background: true }): Promise<unknown> =>
  await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [transaction], { onBehalfOf: OWN_SEND_ORIGIN, ...options })

const shown = (fixture: WalletFixture, at = 0): string => JSON.stringify(fixture.sheets[at]?.spec.facts)

describe('an own send signing through the wallet, for Ether and a token', () => {
  it('signs a transfer the book holds, shows the entry\'s rows and caution beside what the decoder read, and asks the recheck once', async () => {
    const recheck = vi.fn(async (_signal: AbortSignal): Promise<string | undefined> => undefined)
    const fixture = await ready({ recheck })
    const signed = await sign(fixture, ether()) as Uint8Array
    expect(signed.length).toBeGreaterThan(100)
    expect(fixture.operate).toHaveBeenCalledTimes(1)
    expect(recheck).toHaveBeenCalledTimes(1)
    expect(fixture.sheets).toHaveLength(1)
    const rows = fixture.sheets[0]?.spec.facts.rows ?? []
    for (const row of ROWS) expect(rows).toContainEqual({ ...row, shell: true })
    expect(shown(fixture)).toContain('1 ETH')
    const chips = fixture.sheets[0]?.spec.facts.chips ?? []
    expect(chips).toContainEqual({ kind: 'caution', text: CAUTION })
    for (const chip of chips) expect(chip.text.length).toBeLessThanOrEqual(MAX_CHIP)
    expect(fixture.log.recent()[0]).toMatchObject({ outcome: 'signed' })
  })

  it('finds a pinned token\'s transfer by its recipient, to the token\'s contract', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready({ recheck })
    await sign(fixture, token())
    expect(recheck).toHaveBeenCalledTimes(1)
    expect(shown(fixture)).toContain('25 USDC')
    expect(fixture.sheets[0]?.spec.facts.rows).toContainEqual({ label: 'Account', value: PAYEE, shell: true })
  })

  it('asks as the wallet\'s own: on the page\'s tab as "Your wallet", or anchored as "A send from your wallet", marked as a payment', async () => {
    const fixture = await ready()
    const tab = fixture.newTab(4, OWN_SEND_ORIGIN)
    await sign(fixture, ether(), { sender: 4 })
    expect(fixture.sheets[0]?.contents).toBe(tab)
    expect(fixture.sheets[0]?.spec.asker).toEqual({ kind: 'internal', label: 'Your wallet' })
    expect(fixture.sheets[0]?.ofPayment).toBe(true)
    await sign(fixture, ether())
    expect(fixture.sheets[1]?.anchored).toEqual({ kind: 'internal' })
    expect(fixture.sheets[1]?.spec.asker).toEqual({ kind: 'internal', label: 'A send from your wallet' })
  })

  it('signs for the main address the payments are given', async () => {
    const fixture = await ready()
    await sign(fixture, ether())
    expect(await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'getAddresses', [], { onBehalfOf: OWN_SEND_ORIGIN, background: true })).toEqual([ETH_ADDRESS_0])
  })
})

describe('an own send the book does not hold', () => {
  it('is denied before any sheet or the Account, when the book holds nothing', async () => {
    const fixture = await ready({}, false)
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(await codeOf(sign(fixture, token()))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is denied when the bytes pay another account than the entry holds, whatever the entry says', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready({ recheck })
    expect(await codeOf(sign(fixture, ether(ELSEWHERE)))).toBe('denied')
    expect(await codeOf(sign(fixture, token(ELSEWHERE)))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(recheck).not.toHaveBeenCalled()
  })

  it('is denied after the send ended and released its entry', async () => {
    const fixture = await ready()
    fixture.release()
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is denied for a call that is no transfer: a message, typed data, a call to a contract, or no book at all', async () => {
    const fixture = await ready()
    const typed = JSON.stringify({ types: { EIP712Domain: [{ name: 'name', type: 'string' }], Mail: [{ name: 'contents', type: 'string' }] }, primaryType: 'Mail', domain: { name: 'Shop' }, message: { contents: 'hi' } })
    for (const [fn, args] of [['signMessage', [new TextEncoder().encode('hello')]], ['signTypedData', [typed]], ['signTransaction', [{ ...ether(), data: hexToBytes('12345678') }]]] as const) {
      expect(await codeOf(fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', fn, args, { onBehalfOf: OWN_SEND_ORIGIN, background: true })), fn).toBe('denied')
    }
    const bare = await walletFixture()
    bare.auto.answer = 'confirm'
    expect(await codeOf(sign(bare, ether()))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(bare.operate).not.toHaveBeenCalled()
  })

  it('is denied when the call merely carries the payments name or the send origin, through the page door', async () => {
    const fixture = await ready()
    const tab = fixture.newTab(4)
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [ether()], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: OWN_SEND_ORIGIN, tab }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [ether()], { onBehalfOf: OWN_SEND_ORIGIN, tab }))).not.toBe('resolved')
    expect(await codeOf(fixture.router.callInternal(NAMES_PRINCIPAL, 'ETH_0_1', 'signTransaction', [ether()], { onBehalfOf: OWN_SEND_ORIGIN, background: true }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('an own send whose name is read again', () => {
  it('shows the words the recheck answers, ends denied, and never calls the Account', async () => {
    const words = 'The account alice.example is paid to changed after you looked it up. Nothing was sent. Look the name up again before you send.'
    const fixture = await ready({ recheck: async () => words })
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(fixture.sheets[0]?.failures).toEqual([words])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
  })

  it('is not asked at all when the person rejects', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready({ recheck })
    fixture.auto.answer = 'reject'
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(recheck).not.toHaveBeenCalled()
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('keeps the entry for a second ask of the same send, and gives each its own recheck', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready({ recheck })
    await sign(fixture, ether())
    await sign(fixture, ether())
    expect(recheck).toHaveBeenCalledTimes(2)
  })
})

describe('a signature that is not an own send', () => {
  it('is unchanged for a payment on behalf of a site, though the book holds the same account', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready({ recheck })
    fixture.newTab(4)
    await sign(fixture, ether(), { onBehalfOf: SITE, sender: 4 })
    expect(recheck).not.toHaveBeenCalled()
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.spec.asker).toMatchObject({ kind: 'site', origin: SITE })
    expect(fixture.sheets[0]?.spec.facts.rows.filter((row) => row.shell === true)).toEqual([])
    expect(fixture.sheets[0]?.spec.facts.chips.map((chip) => chip.text)).not.toContain(CAUTION)
  })

  it('is unchanged for a site that signs the same bytes itself', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready({ recheck })
    const tab = fixture.newTab(4)
    await fixture.call('ETH_0_1', 'signTransaction', [ether()], { tab })
    expect(recheck).not.toHaveBeenCalled()
    expect(fixture.sheets[0]?.spec.facts.chips.map((chip) => chip.text)).not.toContain(CAUTION)
  })

  it('is unchanged for a payment that has no site to name: no book is looked in', async () => {
    const fixture = await walletFixture({ sends: createSendBook() })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(sign(fixture, ether(), { onBehalfOf: SITE, background: true }))).toBe('resolved')
    expect(fixture.sheets[0]?.spec.asker).toEqual({ kind: 'internal', label: 'A payment in progress (shop.example)' })
  })
})

describe('an own send of Bitcoin', () => {
  const outside = hex.decode(`0014${'11'.repeat(20)}`)
  const OUTSIDE_ADDRESS = encodeAddress(outside, 'mainnet') ?? ''
  const spend = { script: ownScript(BIP84(0), 'p2wpkh'), amount: 100_000n, path: BIP84(0), fingerprint: MASTER_FINGERPRINT, proof: true }
  const change = { script: ownScript(BIP84(0, 1), 'p2wpkh'), amount: 9_000n, path: BIP84(0, 1) }
  const payment = (to: Uint8Array = outside) => buildPsbt([spend], [{ script: to, amount: 90_000n }, change]).bytes
  const signBtc = async (fixture: WalletFixture, psbt: Uint8Array): Promise<unknown> =>
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'BTC_0_1', 'signTransaction', [psbt], { onBehalfOf: OWN_SEND_ORIGIN, background: true })
  const bitcoinEntry = (over: Partial<SendEntry> = {}): SendEntry => entry({ code: 'BTC_0_1', account: OUTSIDE_ADDRESS, rows: [{ label: 'Account', value: OUTSIDE_ADDRESS }], ...over })

  it('signs a payment the book holds, the change being the wallet\'s own, and shows the entry\'s rows and caution', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book })
    fixture.auto.answer = 'confirm'
    book.hold(bitcoinEntry({ recheck }))
    const signed = await signBtc(fixture, payment()) as { txHex: string | null }
    expect(signed.txHex).toMatch(/^0[0-9a-f]+$/)
    expect(recheck).toHaveBeenCalledTimes(1)
    expect(fixture.sheets[0]?.spec.facts.rows).toContainEqual({ label: 'Account', value: OUTSIDE_ADDRESS, shell: true })
    expect(fixture.sheets[0]?.spec.facts.chips).toContainEqual({ kind: 'caution', text: CAUTION })
    expect(fixture.sheets[0]?.spec.asker).toEqual({ kind: 'internal', label: 'A send from your wallet' })
  })

  it('is denied before any sheet or the Account when the book holds nothing, another address, or the same address for another coin', async () => {
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(signBtc(fixture, payment()))).toBe('denied')
    book.hold(bitcoinEntry())
    expect(await codeOf(signBtc(fixture, payment(hex.decode(`0014${'22'.repeat(20)}`))))).toBe('denied')
    const ethereumOnly = createSendBook()
    ethereumOnly.hold(entry({ account: OUTSIDE_ADDRESS }))
    const other = await walletFixture({ sends: ethereumOnly })
    other.auto.answer = 'confirm'
    expect(await codeOf(signBtc(other, payment()))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(other.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(other.operate).not.toHaveBeenCalled()
  })

  it('ends denied with the words, and never calls the Account, when the recheck answers words', async () => {
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book })
    fixture.auto.answer = 'confirm'
    book.hold(bitcoinEntry({ recheck: async () => 'Nothing was sent.' }))
    expect(await codeOf(signBtc(fixture, payment()))).toBe('denied')
    expect(fixture.sheets[0]?.failures).toEqual(['Nothing was sent.'])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})
