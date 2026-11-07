import { describe, expect, it } from 'vitest'
import { validInvoice } from '../../../payments/lightning/tests/invoice-builder.js'
import { bech32Of } from '../../../protocols/links/tests/encode.js'
import { parseBitcoinUri } from '../../../protocols/links/bip321.js'
import { readOffer } from '../../payments/pay-offer.js'
import { NO_AMOUNT_WORDS, NO_ROUTE_WORDS, NOT_MAINNET_WORDS, PRIVATE_WORDS, planOf } from '../bitcoin-link-plan.js'

const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'
// Built, not copied: the link grammar checks an invoice's checksum and its length, nothing else; the invoice reader checks the rest.
const UNREADABLE = bech32Of('lnbc2500u', Array.from({ length: 120 }, (_, i) => (i * 7) % 32))

const NOW = 1_800_000_000_000
const HASH = new Uint8Array(32).fill(5)
/** An invoice of `sats`, written at `NOW` and good for an hour unless told otherwise. */
const invoice = (sats: number | undefined, over: { expirySeconds?: number, hrp?: string } = {}): string => validInvoice({ hash: HASH, ...(sats === undefined ? {} : { amountSats: sats }), timestamp: NOW / 1000, expirySeconds: over.expirySeconds ?? 3600, ...(over.hrp === undefined ? {} : { hrp: over.hrp }) })

function plan (url: string, privateSession = false, now = NOW) {
  const link = parseBitcoinUri(url)
  if (!link.ok) throw new Error(`not a link: ${url}`)
  return planOf(link.value, privateSession, now)
}

describe('what a bitcoin: link asks', () => {
  it('is a request for the stated amount in BTC to the address on the chain, with the words the page wrote as its reference', () => {
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001&label=Order&message=1042`)).toEqual({
      kind: 'pay',
      request: { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: ADDRESS }], reference: 'Order: 1042' }
    })
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001`)).toEqual({ kind: 'pay', request: { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: ADDRESS }] } })
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001&label=Shop`)).toMatchObject({ request: { reference: 'Shop' } })
  })

  it('spells the blank-drawing characters of the page\'s words so the request still passes the reader', () => {
    const said = plan(`bitcoin:${ADDRESS}?amount=0.001&message=Thanks%20%E2%9D%A4%EF%B8%8F%E2%A0%80x`)
    expect(said.kind === 'pay' ? said.request.reference : undefined).toBe('Thanks ❤\\u{fe0f}\\u{2800}x')
  })

  it.each([
    ['a line feed', '%0A'],
    ['a tab', '%09'],
    ['a line separator', '%E2%80%A8']
  ])('reads %s in a message as a space', (_name, escape) => {
    const said = plan(`bitcoin:${ADDRESS}?amount=0.001&message=Order%2042${escape}thanks`)
    expect(said).toMatchObject({ kind: 'pay' })
    expect(said.kind === 'pay' ? said.request.reference : undefined).toBe('Order 42 thanks')
  })

  it('spells a bidirectional override in a message and still opens the sheet', () => {
    const said = plan(`bitcoin:${ADDRESS}?amount=0.001&message=pay%20%E2%80%AE1000`)
    expect(said.kind === 'pay' ? said.request.reference : undefined).toBe('pay \\u{202e}1000')
  })

  it('ends a reference it cut with a mark, inside the length a reference may have, and the payment reader still reads it', () => {
    for (const message of [`${'a'.repeat(115)}%E2%A0%80TAIL`, '%E2%9D%A4%EF%B8%8F'.repeat(60)]) {
      const said = plan(`bitcoin:${ADDRESS}?amount=0.001&message=${message}`)
      if (said.kind !== 'pay') throw new Error('expected a payment')
      const reference = said.request.reference ?? ''
      expect(reference.endsWith('...')).toBe(true)
      expect(reference.length).toBeLessThanOrEqual(120)
      expect(reference).not.toMatch(/\\(?:u(?:\{[0-9a-f]*)?)?\.\.\.$/)
      expect(readOffer(said.request, NOW).ok).toBe(true)
    }
    const afterBlank = plan(`bitcoin:${ADDRESS}?amount=0.001&message=${'a'.repeat(115)}%E2%A0%80TAIL`)
    expect(afterBlank.kind === 'pay' ? afterBlank.request.reference : undefined).toBe(`${'a'.repeat(115)}...`)
  })

  it('cuts the page\'s words to the length of a reference, with a mark, never in the middle of a character', () => {
    const long = 'x'.repeat(200)
    const said = plan(`bitcoin:${ADDRESS}?amount=0.001&label=${long}`)
    expect(said).toMatchObject({ kind: 'pay' })
    expect(said.kind === 'pay' ? said.request.reference : undefined).toBe(`${'x'.repeat(117)}...`)
    const wide = '%F0%9F%98%80'.repeat(70)
    const cut = plan(`bitcoin:${ADDRESS}?amount=0.001&label=${wide}`)
    const reference = cut.kind === 'pay' ? cut.request.reference ?? '' : ''
    expect(reference).toBe(`${'\u{1F600}'.repeat(58)}...`)
  })

  it('takes the on-chain address of a link with no address in its path', () => {
    expect(plan(`bitcoin:?bc=${ADDRESS}&amount=0.001`)).toMatchObject({ kind: 'pay', request: { accepts: [{ to: ADDRESS }] } })
  })

  it('never makes an accept of a BOLT 12 offer, and says it cannot pay a link that has no address on the chain', () => {
    expect(plan(`bitcoin:?lno=lno1${'q'.repeat(30)}`)).toEqual({ kind: 'say', words: NO_ROUTE_WORDS })
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001&lno=lno1${'q'.repeat(30)}`)).toEqual({ kind: 'pay', request: { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: ADDRESS }] } })
  })

  it('says it cannot pay a link with an amount missing or zero', () => {
    expect(plan(`bitcoin:${ADDRESS}`)).toEqual({ kind: 'say', words: NO_AMOUNT_WORDS })
    expect(plan(`bitcoin:${ADDRESS}?amount=0`)).toEqual({ kind: 'say', words: NO_AMOUNT_WORDS })
  })

  it('says a link for a test network is not paid, since Orivon pays on the main network only', () => {
    expect(plan(`bitcoin:${TESTNET}?amount=0.001`)).toEqual({ kind: 'say', words: NOT_MAINNET_WORDS })
  })

  it('says the private window pays nothing before it reads the rest', () => {
    expect(plan(`bitcoin:${ADDRESS}?amount=0.001`, true)).toEqual({ kind: 'say', words: PRIVATE_WORDS })
    expect(plan(`bitcoin:?lno=lno1${'q'.repeat(30)}`, true)).toEqual({ kind: 'say', words: PRIVATE_WORDS })
  })
})

describe('the Lightning invoice of a link', () => {
  const chain = { code: 'BTC_0_1', to: ADDRESS }
  const accepts = (url: string): unknown => { const said = plan(url); return said.kind === 'pay' ? said.request.accepts : said }

  it('joins the chain as the same payment when it reads, is on the main network, has not expired and asks what the link states', () => {
    const lightning = invoice(100_000)
    expect(accepts(`bitcoin:${ADDRESS}?amount=0.001&lightning=${lightning}`)).toEqual([{ ...chain, lightning }])
  })

  it('is dropped, and the chain kept, when it is not an invoice the reader can decode', () => {
    expect(accepts(`bitcoin:${ADDRESS}?amount=0.001&lightning=${UNREADABLE}`)).toEqual([chain])
  })

  it('is dropped, and the chain kept, when it has expired', () => {
    const lightning = invoice(100_000, { expirySeconds: 60 })
    const url = `bitcoin:${ADDRESS}?amount=0.001&lightning=${lightning}`
    expect(accepts(url)).toEqual([{ ...chain, lightning }])
    expect(plan(url, false, NOW + 61_000)).toMatchObject({ request: { accepts: [chain] } })
  })

  it('is dropped, and the chain kept, when it carries no amount', () => {
    expect(accepts(`bitcoin:${ADDRESS}?amount=0.001&lightning=${invoice(undefined)}`)).toEqual([chain])
  })

  it('is dropped, and the chain kept, when it asks for another amount than the link states', () => {
    expect(accepts(`bitcoin:${ADDRESS}?amount=0.001&lightning=${invoice(100_001)}`)).toEqual([chain])
  })

  it('sets the amount of a link that states none, when the invoice is one the sheet can pay', () => {
    const lightning = invoice(25_000)
    expect(plan(`bitcoin:${ADDRESS}?lightning=${lightning}`)).toMatchObject({ kind: 'pay', request: { amount: { value: '0.00025', unit: 'BTC' }, accepts: [{ ...chain, lightning }] } })
  })

  it('does not stand in for an amount the link does not state when it cannot be paid', () => {
    expect(plan(`bitcoin:${ADDRESS}?lightning=${UNREADABLE}`)).toEqual({ kind: 'say', words: NO_AMOUNT_WORDS })
    expect(plan(`bitcoin:${ADDRESS}?lightning=${invoice(25_000, { expirySeconds: 60 })}`, false, NOW + 61_000)).toEqual({ kind: 'say', words: NO_AMOUNT_WORDS })
  })
})
