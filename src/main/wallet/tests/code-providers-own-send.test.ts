import { hexToBytes } from '@noble/hashes/utils.js'
import { hex } from '@scure/base'
import { describe, expect, it, vi } from 'vitest'
import { NAMES_PRINCIPAL, PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { encodeAddress } from '../../../wallet/btc/btc-address.js'
import { BIP84, buildPsbt, MASTER_FINGERPRINT, ownScript } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { swapFixture } from '../../../wallet/btc/tests/swap-fixtures.js'
import { MAX_CHIP } from '../../shell/confirm-sheet/confirm-spec.js'
import { ownSendPayer } from '../own-send-origin.js'
import { createSendBook, OWN_SEND_ORIGIN } from '../send-book.js'
import type { PaidAsset, SendBook, SendEntry } from '../send-book.js'
import { codeOf, ETH_ADDRESS_0, nextSheet, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const word = (value: string): string => value.replace(/^0x/, '').padStart(64, '0')
const PAYEE = '0x2222222222222222222222222222222222222222'
const ELSEWHERE = '0x3333333333333333333333333333333333333333'
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const DAI = '0x6B175474E89094C44Da98b954EedeAC495271d0F'
const ONE_ETHER = 1_000_000_000_000_000_000n
const FEES = { nonce: 7, gas: 70_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }

const ether = (to = PAYEE) => ({ to, value: '0xde0b6b3a7640000', ...FEES })
const token = (to = PAYEE, contract = USDC, amount = 25_000_000n) => ({ to: contract, data: hexToBytes(`a9059cbb${word(to)}${word(amount.toString(16))}`), ...FEES })

const ROWS = [{ label: 'Paid to', value: 'alice.example' }, { label: 'Account', value: PAYEE }, { label: 'Proof', value: 'Not proven' }]
const CAUTION = 'Not proven: Orivon could not check this account itself'
/** What a send's entry is bound to, and the payer its payment carries to the signature. */
const TOKEN = 'send-token'
const PAYER = ownSendPayer(TOKEN)
const ETHER: PaidAsset = { kind: 'ether', chainId: 1 }
const USDC_ASSET: PaidAsset = { kind: 'token', chainId: 1, contract: USDC }
/** An entry for the one ether the tests' `ether()` sends, an account the person typed; a test overrides what it varies. */
const entry = (over: Record<string, unknown> = {}): SendEntry => ({ kind: 'typed', token: TOKEN, account: PAYEE, asset: ETHER, amount: ONE_ETHER, rows: ROWS, cautions: [CAUTION], ...over }) as SendEntry
/** The same with a name read again: the entry of a send to a name. */
const named = (recheck: (signal: AbortSignal) => Promise<string | undefined>, over: Record<string, unknown> = {}): SendEntry => entry({ kind: 'name', recheck, ...over })
/** The entry for the token transfer the tests' `token()` sends. */
const usdc = (over: Record<string, unknown> = {}): SendEntry => entry({ asset: USDC_ASSET, amount: 25_000_000n, ...over })

interface Held { readonly book: SendBook, readonly release: () => void, readonly entry: SendEntry | null }

async function ready (made: SendEntry | null = entry()): Promise<WalletFixture & Held> {
  const book = createSendBook()
  const fixture = await walletFixture({ sends: book })
  fixture.auto.answer = 'confirm'
  const held = made === null ? undefined : book.hold(made)
  return Object.assign(fixture, { book, release: held?.ok === true ? held.release : () => {}, entry: made })
}

/** A signature as the payments ask for it on behalf of the wallet's own page: on the page's tab, or in the background. */
const sign = async (fixture: WalletFixture, transaction: unknown, options: { onBehalfOf?: string, sender?: number, background?: true } = { background: true }): Promise<unknown> =>
  await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [transaction], { onBehalfOf: PAYER, ...options })

const shown = (fixture: WalletFixture, at = 0): string => JSON.stringify(fixture.sheets[at]?.spec.facts)

describe('an own send signing through the wallet, for Ether and a token', () => {
  it('signs a transfer the book holds, shows the entry\'s rows and caution beside what the decoder read, and asks the recheck once', async () => {
    const recheck = vi.fn(async (_signal: AbortSignal): Promise<string | undefined> => undefined)
    const fixture = await ready(named(recheck))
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
    const fixture = await ready(usdc({ kind: 'name', recheck }))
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
    expect(await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'getAddresses', [], { onBehalfOf: PAYER, background: true })).toEqual([ETH_ADDRESS_0])
  })
})

describe('an own send the book does not hold', () => {
  it('is denied before any sheet or the Account, when the book holds nothing', async () => {
    const fixture = await ready(null)
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(await codeOf(sign(fixture, token()))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is denied when the bytes pay another account than the entry holds, whatever the entry says', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready(named(recheck))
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
      expect(await codeOf(fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', fn, args, { onBehalfOf: PAYER, background: true })), fn).toBe('denied')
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
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [ether()], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: PAYER, tab }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [ether()], { onBehalfOf: PAYER, tab }))).not.toBe('resolved')
    expect(await codeOf(fixture.router.callInternal(NAMES_PRINCIPAL, 'ETH_0_1', 'signTransaction', [ether()], { onBehalfOf: PAYER, background: true }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('an own send that was signed', () => {
  it('is signed again under the same entry: a payment tried again after its executor failed is not denied', async () => {
    const fixture = await ready()
    expect(await sign(fixture, ether())).toBeInstanceOf(Uint8Array)
    expect(fixture.book.holds(fixture.entry as SendEntry)).toBe(true)
    expect(await sign(fixture, ether())).toBeInstanceOf(Uint8Array)
  })

  it('leaves the entry held when the send was not signed: a rejected sheet, or a recheck that stopped it', async () => {
    const rejected = await ready()
    rejected.auto.answer = 'reject'
    expect(await codeOf(sign(rejected, ether()))).toBe('denied')
    expect(rejected.book.holds(rejected.entry as SendEntry)).toBe(true)
    const stopped = await ready(named(async () => 'Nothing was sent.'))
    expect(await codeOf(sign(stopped, ether()))).toBe('denied')
    expect(stopped.book.holds(stopped.entry as SendEntry)).toBe(true)
  })
})

describe('an own send is signed for its own payment alone', () => {
  it('is denied for the wallet page\'s bare origin, which carries no send\'s token', async () => {
    const fixture = await ready()
    expect(await codeOf(sign(fixture, ether(), { onBehalfOf: OWN_SEND_ORIGIN, background: true }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is denied for the payment of another send that pays the same account, the same asset and the same amount', async () => {
    const fixture = await ready()
    expect(await codeOf(sign(fixture, ether(), { onBehalfOf: ownSendPayer('another-send'), background: true }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('is denied for a payment whose send let go of its entry, though another send holds the same terms', async () => {
    const fixture = await ready()
    fixture.release()
    const second = fixture.book.hold(entry({ token: 'second-send' }))
    expect(second.ok).toBe(true)
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(await sign(fixture, ether(), { onBehalfOf: ownSendPayer('second-send'), background: true })).toBeInstanceOf(Uint8Array)
  })

  it('is asked as the wallet page whichever send it is: the sheet names the page, never a token', async () => {
    const fixture = await ready()
    const tab = fixture.newTab(4, OWN_SEND_ORIGIN)
    await sign(fixture, ether(), { sender: 4 })
    expect(fixture.sheets[0]?.contents).toBe(tab)
    expect(fixture.sheets[0]?.spec.asker).toEqual({ kind: 'internal', label: 'Your wallet' })
    expect(JSON.stringify(fixture.sheets[0]?.spec)).not.toContain(TOKEN)
  })
})

describe('an own send whose name is read again', () => {
  it('shows the words the recheck answers, ends denied, and never calls the Account', async () => {
    const words = 'The account alice.example is paid to changed after you looked it up. Nothing was sent. Look the name up again before you send.'
    const fixture = await ready(named(async () => words))
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(fixture.sheets[0]?.failures).toEqual([words])
    expect(fixture.sheets[0]?.failureKinds).toEqual(['browser'])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
  })

  it('is not asked at all when the person rejects', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready(named(recheck))
    fixture.auto.answer = 'reject'
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(recheck).not.toHaveBeenCalled()
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('keeps the entry for a second ask of the same send, and gives each its own recheck', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready(named(recheck))
    await sign(fixture, ether())
    await sign(fixture, ether())
    expect(recheck).toHaveBeenCalledTimes(2)
  })
})

describe('an own send whose entry was released before the signature', () => {
  it('ends denied and never calls the Account when the entry was released while the name was read again', async () => {
    let release = (): void => {}
    const fixture = await ready(named(async () => { release(); return undefined }))
    release = fixture.release
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.sheets[0]?.failures).toHaveLength(1)
    expect(fixture.sheets[0]?.failureKinds).toEqual(['browser'])
    expect(fixture.log.recent().map((line) => line.outcome)).toEqual(['failed'])
  })

  it('ends denied for a typed send released after the sheet opened, before its Confirm', async () => {
    const fixture = await ready()
    fixture.auto.answer = undefined
    const run = codeOf(sign(fixture, ether()))
    const sheet = await nextSheet(fixture)
    fixture.release()
    sheet.answer('confirm')
    expect(await run).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('what the sheet says while an own send\'s name is read again', () => {
  it('is the words the entry gave, or the fixed words when it gave none, and nothing for a typed account', async () => {
    const named1 = await ready(named(async () => undefined, { reading: 'Reading alice.eth again...' }))
    await sign(named1, ether())
    expect(named1.sheets[0]?.notes).toEqual(['Reading alice.eth again...'])
    const named2 = await ready(named(async () => undefined))
    await sign(named2, ether())
    expect(named2.sheets[0]?.notes).toEqual(['Reading the name again...'])
    const typed = await ready()
    await sign(typed, ether())
    expect(typed.sheets[0]?.notes).toEqual([])
  })
})

describe('an own send bound to the asset, the chain and the amount of its entry', () => {
  it('signs the one transfer the entry was made for', async () => {
    const fixture = await ready(usdc())
    await sign(fixture, token())
    expect(fixture.operate).toHaveBeenCalledTimes(1)
  })

  it('denies a DAI transfer, an Ether transfer and a transfer of another amount to the account of a USDC entry, before any sheet', async () => {
    const fixture = await ready(usdc())
    expect(await codeOf(sign(fixture, token(PAYEE, DAI)))).toBe('denied')
    expect(await codeOf(sign(fixture, ether()))).toBe('denied')
    expect(await codeOf(sign(fixture, token(PAYEE, USDC, 25_000_001n)))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('denies an Ether transfer of another amount, and a USDC transfer for an Ether entry', async () => {
    const fixture = await ready()
    expect(await codeOf(sign(fixture, { ...ether(), value: '0xde0b6b3a7640001' }))).toBe('denied')
    expect(await codeOf(sign(fixture, token(PAYEE, USDC, ONE_ETHER)))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})

describe('an own send on a code that is no send', () => {
  const own = { onBehalfOf: PAYER, background: true as const }
  const nostr = async (fixture: WalletFixture, fn: string, args: readonly unknown[]): Promise<unknown> =>
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'NOSTR_0_1', fn, args, own)

  it('denies every call of NOSTR_0_1 made for the wallet\'s own send, before any sheet or the Account', async () => {
    const fixture = await ready()
    const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'hello' }
    expect(await codeOf(nostr(fixture, 'getPublicKey', []))).toBe('denied')
    expect(await codeOf(nostr(fixture, 'signEvent', [event]))).toBe('denied')
    expect(await codeOf(nostr(fixture, 'nip44Encrypt', ['ab'.repeat(32), 'hello']))).toBe('denied')
    expect(await codeOf(nostr(fixture, 'nip44Decrypt', ['ab'.repeat(32), 'aGVsbG8=']))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.cipher).not.toHaveBeenCalled()
  })

  it('leaves the same calls as they were for a payment made on behalf of a site', async () => {
    const fixture = await ready()
    const answer = await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'NOSTR_0_1', 'getPublicKey', [], { onBehalfOf: SITE, background: true }) as { hex: string }
    expect(answer.hex).toMatch(/^[0-9a-f]{64}$/)
  })

  it('denies a Bitcoin message and a swap refund asked for the own send, which no book entry can be held for', async () => {
    const fixture = await ready()
    const call = async (fn: string, args: readonly unknown[]): Promise<string> => await codeOf(fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'BTC_0_1', fn, args, own))
    expect(await call('signMessage', ['prove it'])).toBe('denied')
    expect(await call('signSwapRefund', [swapFixture(4).refund(ownScript(BIP84(0), 'p2wpkh')), 4])).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('still answers the address and the chain to the own send', async () => {
    const fixture = await ready()
    expect(await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'chainId', [], own)).toBe(1)
    expect(await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'getAddresses', [], own)).toEqual([ETH_ADDRESS_0])
    expect(await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'BTC_0_1', 'getAddresses', [], own)).toHaveLength(1)
  })
})

describe('the tab of an own send, asked again after the name was read again', () => {
  it('ends closed and signs nothing, and shows no words, when the wallet page navigated away while the name was read again', async () => {
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book })
    fixture.auto.answer = 'confirm'
    const page = fixture.newTab(5, OWN_SEND_ORIGIN)
    book.hold(named(async () => { page.origin = SITE; return undefined }))
    expect(await codeOf(sign(fixture, ether(), { sender: 5 }))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.sheets[0]?.failures).toEqual([])
  })

  it('ends closed when the wallet page was closed while the name was read again', async () => {
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book })
    fixture.auto.answer = 'confirm'
    const page = fixture.newTab(5, OWN_SEND_ORIGIN)
    book.hold(named(async () => { page.alive = false; return undefined }))
    expect(await codeOf(sign(fixture, ether(), { sender: 5 }))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('signs when the wallet page is still there after the name was read again', async () => {
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book })
    fixture.auto.answer = 'confirm'
    fixture.newTab(5, OWN_SEND_ORIGIN)
    book.hold(named(async () => undefined))
    expect(await codeOf(sign(fixture, ether(), { sender: 5 }))).toBe('resolved')
    expect(fixture.operate).toHaveBeenCalledTimes(1)
  })
})

describe('a book miss, in the log and in a report', () => {
  const noted: Array<{ area?: string, summary: string, code?: string, detail?: string }> = []
  const take = (): void => { noted.length = 0; setProblemNoter((problem) => { noted.push(problem); return 'n1' }) }
  const give = (): void => { setProblemNoter(() => undefined) }

  it('still ends denied, and leaves a fixed line in the wallet\'s log and one problem note with no account, name or amount in them', async () => {
    take()
    try {
      const fixture = await ready(null)
      expect(await codeOf(sign(fixture, ether(ELSEWHERE)))).toBe('denied')
      expect(fixture.logs).toHaveLength(1)
      expect(noted).toHaveLength(1)
      const text = JSON.stringify([fixture.logs, noted])
      expect(text).toMatch(/send/i)
      for (const secret of [ELSEWHERE, ELSEWHERE.slice(2), '1000000000000000000', 'alice', 'wei']) expect(text).not.toContain(secret)
      expect(noted[0]).toMatchObject({ area: 'wallet' })
    } finally { give() }
  })

  it('writes the same line for bytes that pay another account than the entry\'s, and none for a signature the book holds', async () => {
    take()
    try {
      const fixture = await ready()
      await sign(fixture, ether())
      expect(fixture.logs).toEqual([])
      expect(noted).toEqual([])
      expect(await codeOf(sign(fixture, ether(ELSEWHERE)))).toBe('denied')
      expect(fixture.logs).toHaveLength(1)
      expect(noted).toHaveLength(1)
    } finally { give() }
  })
})

describe('a signature that is not an own send', () => {
  it('is unchanged for a payment on behalf of a site, though the book holds the same account', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const fixture = await ready(named(recheck))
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
    const fixture = await ready(named(recheck))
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
    await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'BTC_0_1', 'signTransaction', [psbt], { onBehalfOf: PAYER, background: true })
  const bitcoinEntry = (over: Record<string, unknown> = {}): SendEntry => entry({ asset: { kind: 'bitcoin' }, amount: 90_000n, account: OUTSIDE_ADDRESS, rows: [{ label: 'Account', value: OUTSIDE_ADDRESS }], ...over })

  it('signs a payment the book holds, the change being the wallet\'s own, and shows the entry\'s rows and caution', async () => {
    const recheck = vi.fn(async (): Promise<string | undefined> => undefined)
    const book = createSendBook()
    const fixture = await walletFixture({ sends: book })
    fixture.auto.answer = 'confirm'
    book.hold(bitcoinEntry({ kind: 'name', recheck }))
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
    ethereumOnly.hold(entry({ account: OUTSIDE_ADDRESS, amount: 90_000n }))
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
    book.hold(bitcoinEntry({ kind: 'name', recheck: async () => 'Nothing was sent.' }))
    expect(await codeOf(signBtc(fixture, payment()))).toBe('denied')
    expect(fixture.sheets[0]?.failures).toEqual(['Nothing was sent.'])
    expect(fixture.sheets[0]?.failureKinds).toEqual(['browser'])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})
