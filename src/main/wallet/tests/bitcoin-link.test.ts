import { describe, expect, it } from 'vitest'
import { bech32Of } from '../../../protocols/links/tests/encode.js'
import { BIP84, funding, ownScript } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { createBitcoinLinks } from '../bitcoin-link.js'
import { FRAMED_WORDS, LIGHTNING_WORDS, LINK_NOTICE_TITLE, NO_AMOUNT_WORDS, NO_COINS_WORDS, NO_FEES_WORDS, NOT_BUILT_WORDS, NOT_SENT_WORDS, PRIVATE_WORDS, wrongNetworkWords } from '../bitcoin-link-plan.js'
import type { LinkNotice } from '../bitcoin-link-plan.js'
import type { BuiltInLinkSource } from '../../sessions/external-links.js'
import { createNetReads } from '../net-reads.js'
import { BTC_ADDRESS_0, SITE, nextSheet, walletFixture } from './wallet-fixture.js'
import type { FakeTab, WalletFixture } from './wallet-fixture.js'

const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'
const TXID = 'ab'.repeat(32)
// Built, not copied: the parser checks an invoice's checksum and its length, nothing else.
const INVOICE = bech32Of('lnbc2500u', Array.from({ length: 120 }, (_, i) => (i * 7) % 32))

interface Told { readonly tab: unknown, readonly origin: string, readonly notice: LinkNotice }

/** The wallet's own coins at its receive address: one confirmed coin of 200,000 sats, which the funding transaction proves. */
async function ready (options: { privateSession?: boolean, coinSats?: number, confirmed?: boolean } = {}) {
  const fixture = await walletFixture()
  const tab = fixture.newTab(1)
  const made = funding([{ script: ownScript(BIP84(0), 'p2wpkh'), amount: BigInt(options.coinSats ?? 200_000) }], 1)
  const broadcasts: Uint8Array[] = []
  const state = { failBroadcast: false, failFees: false, failCoins: false }
  fixture.reply.btc = (fn, args) => {
    if (fn === 'estimateFees') return state.failFees ? null : { fastest: 4, fast: 3, normal: 2, economy: 1 }
    if (fn === 'getUTXOs') {
      if (state.failCoins) throw new Error('down')
      return args[0] === BTC_ADDRESS_0 ? [{ txid: made.txid, index: 0, sats: options.coinSats ?? 200_000, height: options.confirmed === false ? null : 800_000 }] : []
    }
    if (fn === 'getTransaction') return args[0] === made.txid ? { raw: made.raw, height: 800_000, confirmations: 3 } : null
    if (fn === 'broadcastTransaction') {
      broadcasts.push(args[0] as Uint8Array)
      return state.failBroadcast ? null : TXID
    }
    return null
  }
  const told: Told[] = []
  const logged: string[] = []
  const reads = createNetReads({ callInternal: (...call) => fixture.router.callInternal(...call), now: Date.now, routedApp: () => false })
  const handler = createBitcoinLinks({
    service: fixture.service,
    reads,
    flow: fixture.flow,
    tell: async (target, origin, notice) => { told.push({ tab: target, origin, notice }) },
    privateSession: options.privateSession ?? false,
    now: Date.now,
    log: (message) => { logged.push(message) }
  })
  const ended = async (count = 1): Promise<void> => {
    for (let turn = 0; turn < 400 && told.length + logged.length < count; turn += 1) await new Promise((resolve) => setTimeout(resolve, 5))
  }
  const click = (url: string, on: FakeTab = tab): void => { handler.open(url, { tab: on as unknown as BuiltInLinkSource['tab'], origin: on.origin }) }
  return { fixture, tab, handler, told, logged, broadcasts, ended, click, state, made }
}

type Ready = Awaited<ReturnType<typeof ready>>

const shownOf = (fixture: WalletFixture): string => {
  const spec = fixture.sheets[0]?.spec
  return `${spec?.facts.headline ?? ''} ${(spec?.facts.rows ?? []).map((row) => `${row.label} ${row.value}`).join(' ')}`
}

const pay = (extra = ''): string => `bitcoin:${MERCHANT}?amount=0.001${extra}`

describe('a bitcoin: link the built-in wallet pays', () => {
  it('asks on the tab that held the link, once, and sends the payment after Confirm', async () => {
    const { fixture, tab, click, ended, told, broadcasts } = await ready()
    fixture.auto.answer = 'confirm'
    click(pay())
    await ended()
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.contents).toBe(tab)
    expect(fixture.sheets[0]?.spec.verb).toBe('send 0.001 BTC')
    expect(fixture.sheets[0]?.spec.confirmLabel).toBe('Send')
    expect(fixture.sheets[0]?.spec.risk).toBe('high')
    expect(shownOf(fixture)).toContain(MERCHANT)
    expect(broadcasts).toHaveLength(1)
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ tab, origin: SITE, notice: { title: LINK_NOTICE_TITLE } })
    expect(told[0]?.notice.message).toContain('Sent 0.001 BTC')
    expect(fixture.log.recent()[0]).toMatchObject({ kind: 'sign', outcome: 'signed' })
  })

  it('shows the label and the message of the link apart from the facts, never in the headline', async () => {
    const { fixture, click, ended } = await ready()
    fixture.auto.answer = 'confirm'
    click(pay('&label=Order&message=1042'))
    await ended()
    const spec = fixture.sheets[0]?.spec
    const note = spec?.facts.rows.find((row) => row.label === 'The link says')
    expect(note).toEqual({ label: 'The link says', value: 'Order: 1042', payload: true })
    expect(spec?.facts.headline).not.toContain('Order')
    expect(spec?.facts.rows.filter((row) => row.payload !== true).some((row) => row.value.includes('Order'))).toBe(false)
  })

  it('sends nothing, and says nothing more, when the person rejects', async () => {
    const { fixture, click, ended, told, logged, broadcasts } = await ready()
    fixture.auto.answer = 'reject'
    click(pay())
    await ended()
    expect(broadcasts).toEqual([])
    expect(told).toEqual([])
    expect(logged).toHaveLength(1)
    expect(fixture.log.recent().map((line) => line.outcome)).not.toContain('signed')
  })

  it('pays on the chain when the link also offers Lightning, and the on-chain address is the one on the sheet', async () => {
    const { fixture, click, ended, broadcasts } = await ready()
    fixture.auto.answer = 'confirm'
    click(pay(`&lightning=${INVOICE}`))
    await ended()
    expect(broadcasts).toHaveLength(1)
    expect(shownOf(fixture)).toContain(MERCHANT)
  })

  it('stops a second link on the same tab while the first waits, and takes the next once the first is dealt with', async () => {
    const { fixture, click, ended, logged } = await ready()
    click(pay())
    const sheet = await nextSheet(fixture)
    click(pay('&label=again'))
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(fixture.sheets).toHaveLength(1)
    sheet.answer('reject')
    await ended()
    expect(logged).toHaveLength(1)
    fixture.auto.answer = 'reject'
    click(pay())
    await ended(2)
    expect(fixture.sheets).toHaveLength(2)
  })

  it('does not send when the page left before the person confirmed', async () => {
    const { fixture, tab, click, ended, told, logged, broadcasts } = await ready()
    click(pay())
    const sheet = await nextSheet(fixture)
    tab.alive = false
    sheet.answer('confirm')
    await ended()
    expect(broadcasts).toEqual([])
    expect(told).toEqual([])
    expect(logged).toHaveLength(1)
  })

  it('says the network took no payment it could confirm, when the broadcast fails', async () => {
    const { fixture, click, ended, told, state } = await ready()
    fixture.auto.answer = 'confirm'
    state.failBroadcast = true
    click(pay())
    await ended()
    expect(told[0]?.notice.message).toBe(NOT_SENT_WORDS)
  })
})

describe('a bitcoin: link the wallet cannot pay', () => {
  it('tells a Lightning-only link so, and opens no sheet', async () => {
    const { fixture, click, ended, told } = await ready()
    click(`bitcoin:?lightning=${INVOICE}`)
    await ended()
    expect(told[0]?.notice).toEqual({ title: LINK_NOTICE_TITLE, message: LIGHTNING_WORDS })
    expect(fixture.sheets).toEqual([])
  })

  it('tells a private window that payments are not available there, before anything is read', async () => {
    const { fixture, click, ended, told, fixture: { netCalls } } = await ready({ privateSession: true })
    click(pay())
    await ended()
    expect(told[0]?.notice.message).toBe(PRIVATE_WORDS)
    expect(fixture.sheets).toEqual([])
    expect(netCalls).toEqual([])
  })

  it('tells a link in a frame of another site so, with no sheet and no reads', async () => {
    const { fixture, tab, handler, ended, told, fixture: { netCalls } } = await ready()
    handler.open(pay(), { tab: tab as unknown as BuiltInLinkSource['tab'], origin: 'https://frame.example' })
    await ended()
    expect(told).toHaveLength(1)
    expect(told[0]?.notice.message).toBe(FRAMED_WORDS)
    expect(fixture.sheets).toEqual([])
    expect(netCalls).toEqual([])
  })

  it('tells a link with no amount so', async () => {
    const { click, ended, told } = await ready()
    click(`bitcoin:${MERCHANT}`)
    await ended()
    expect(told[0]?.notice.message).toBe(NO_AMOUNT_WORDS)
  })

  it('tells a link for another network that the wallet is set up for the main one', async () => {
    const { fixture, click, ended, told } = await ready()
    click(`bitcoin:${TESTNET}?amount=0.001`)
    await ended()
    expect(told[0]?.notice.message).toBe(wrongNetworkWords('testnet', 'mainnet'))
    expect(fixture.sheets).toEqual([])
  })

  it('tells a wallet that holds too little, counting only the confirmed coins', async () => {
    const poor = await ready({ coinSats: 50_000 })
    poor.click(pay())
    await poor.ended()
    expect(poor.told[0]?.notice.message).toContain('does not hold enough confirmed Bitcoin')
    const tight = await ready({ coinSats: 100_000 })
    tight.click(pay())
    await tight.ended()
    expect(tight.told[0]?.notice.message).toBe(NOT_BUILT_WORDS)
    const waiting: Ready = await ready({ confirmed: false })
    waiting.click(pay())
    await waiting.ended()
    expect(waiting.told[0]?.notice.message).toContain('does not hold enough confirmed Bitcoin')
    expect(waiting.fixture.sheets).toEqual([])
  })

  it('says what could not be read when the fees or the coins are out of reach', async () => {
    const fees = await ready()
    fees.state.failFees = true
    fees.click(pay())
    await fees.ended()
    expect(fees.told[0]?.notice.message).toBe(NO_FEES_WORDS)
    const coins = await ready()
    coins.state.failCoins = true
    coins.click(pay())
    await coins.ended()
    expect(coins.told[0]?.notice.message).toBe(NO_COINS_WORDS)
  })

  it('does nothing for text that is not a bitcoin: link', async () => {
    const { fixture, click, told, logged } = await ready()
    click('bitcoin:not an address?amount=1')
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(fixture.sheets).toEqual([])
    expect(told).toEqual([])
    expect(logged).toEqual([])
  })
})
