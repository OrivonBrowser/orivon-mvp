// Places in line on the one path: a site's own transaction, a series and a payment of the browser's own from one address never take the same number. The Ethereum Crypto says where a
// transaction stands (`place`) and signs at the place core took (`about.place`), over the payments' own ledger.
import { describe, expect, it } from 'vitest'
import { cryptoOver, newAsked, sendMany } from '../../wallet/tests/many-support.js'
import { ETH_ADDRESS_0, MINED, SITE, walletFixture } from '../../wallet/tests/wallet-fixture.js'
import { readSignedTransaction } from '../../../../test/support/signed-transactions.js'
import type { SeriesProgress } from '../../wallet/series-store.js'
import { createPlaceLedger, HOLD_WAIT_MS, PROBE_EVERY_MS } from '../executors/place-ledger.js'
import type { After } from '../executors/place-ledger.js'
import { keyOfLeg } from '../executors/place-holds.js'
import { NO_RECEIPT_WORDS } from '../../../packages/helios/integration/light-client/tests/recorded/transaction-answers.js'
import { createSiteNonces, UNCONFIRMED_HOLD_MS } from '../site-nonces.js'
import { lineOf } from '../../wallet/site-nonces.js'
import type { SiteNonces } from '../../wallet/site-nonces.js'

const PAYEE = '0x1111111111111111111111111111111111111111'
const KEY = keyOfLeg({ chainId: 1, from: ETH_ADDRESS_0 })

/** The clock of the ledger, and the wait of a payment that asks the chain again after a moment, not for real time. */
const quickly: After = (_ms, fire) => {
  const timer = setTimeout(fire, 1)
  return () => { clearTimeout(timer) }
}

async function world (clock?: () => number) {
  const ledger = clock === undefined ? createPlaceLedger() : createPlaceLedger(clock, quickly)
  const door = createSiteNonces(ledger, { log: () => {} })
  /** Every number a signature was made at, in order, and each transaction's send told as soon as it is signed. */
  const signed: number[] = []
  let sends = true
  const nonces: SiteNonces = {
    claim: async (request) => {
      const claim = await door.claim(request)
      return {
        ...claim,
        signed: (raw, id) => {
          claim.signed(raw, id)
          const read = raw === undefined ? null : readSignedTransaction(raw)
          if (read === null || request.sendsLater === true) return
          signed.push(read.nonce)
          if (!sends) return
          setTimeout(() => { door.sent(ETH_ADDRESS_0, raw as Uint8Array, 'sent') }, 5)
        }
      }
    },
    sent: (address, raw, outcome) => {
      const read = readSignedTransaction(raw)
      if (read !== null && outcome === 'sent') signed.push(read.nonce)
      door.sent(address, raw, outcome)
    }
  }
  const fixture: Awaited<ReturnType<typeof walletFixture>> = await walletFixture({ over: { clientFor: () => cryptoOver(fixture, newAsked()) }, nonces })
  fixture.auto.answer = 'confirm'
  const asked: unknown[] = []
  const cryptos = fixture.providerDeps.cryptos as { placesFor: NonNullable<NonNullable<typeof fixture.providerDeps.cryptos>['placesFor']> }
  const { placesFor } = cryptos
  cryptos.placesFor = (code, serving) => { asked.push(serving); return placesFor(code, serving) }
  const base = fixture.reply.eth
  fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? 7 : fn === 'getTransactionReceipt' ? MINED : base(fn, args)
  await fixture.call('ETH_0_1', 'getAddresses', [], { tab: fixture.newTab(1) })
  const site = async (tab: number): Promise<unknown> => await fixture.call('ETH_0_1', 'signTransaction', [{ to: PAYEE, value: '0x1', gas: 21_000 }], { tab: fixture.newTab(tab) })
  /** A payment of the browser's own: the ledger's turn held from reading the number until it is taken, as every executor holds it. */
  const payment = async (): Promise<void> => {
    await ledger.exclusive(KEY, async (floor) => {
      const nonce = Math.max(7, floor)
      await new Promise((resolve) => setTimeout(resolve, 20))
      ledger.take(KEY, nonce)
      signed.push(nonce)
      return nonce
    })
  }
  return { ledger, door, fixture, signed, site, payment, sending: (on: boolean) => { sends = on }, asked }
}

/** The site each reading made with no call going on was made for. */
const sitesOf = (asked: readonly unknown[]): unknown[] => asked.filter((serving) => typeof serving !== 'object' || serving === null || !('deadlineAt' in serving)).map((serving) => (serving as { readonly onBehalfOf?: string } | undefined)?.onBehalfOf)

describe('two transactions of one address never take the same place', () => {
  it('the ledger spells a Crypto\'s line as a payment of that address does', () => {
    expect(lineOf('eip155:1', ETH_ADDRESS_0)).toBe(KEY)
  })

  it('gives two transactions of a site and two payments started at once four numbers', async () => {
    const w = await world()
    await Promise.all([w.site(2), w.payment(), w.site(3), w.payment()])
    expect([...w.signed].sort((a, b) => a - b)).toEqual([7, 8, 9, 10])
  })

  it('gives a series, a second series, a site\'s transaction and a payment started at once numbers that do not repeat', async () => {
    const w = await world()
    const steps = [{ to: PAYEE, value: '0x1', gas: 21_000 }, { to: PAYEE, value: '0x2', gas: 21_000 }]
    const said = newAsked()
    const series = async (): Promise<SeriesProgress> => await sendMany({ fixture: w.fixture, asked: said }, 'sendSeries', { chainId: 1, steps })
    // The other three come once the person has answered for the first: before that they are told a request waits.
    const first = series()
    for (let turn = 0; turn < 500 && !w.fixture.logs.some((line) => line.includes(' started: ')); turn += 1) await new Promise((resolve) => setImmediate(resolve))
    const done = await Promise.allSettled([first, series(), w.site(4), w.payment()])
    // One series at a time sends from an address: the second is refused before it asks for any number.
    expect(done.map((each) => each.status)).toEqual(['fulfilled', 'rejected', 'fulfilled', 'fulfilled'])
    for (let turn = 0; turn < 200 && w.signed.length < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(w.signed).toHaveLength(4)
    // What the payment behind the series asked of its places was asked for the site of the series.
    expect(sitesOf(said.served).length).toBeGreaterThan(0)
    expect(new Set(sitesOf(said.served))).toEqual(new Set([SITE]))
    expect([...w.signed].sort((a, b) => a - b)).toEqual([7, 8, 9, 10])
  })
})

describe('a transaction the Crypto could not place', () => {
  it('is never signed, though the Crypto can still prepare it', async () => {
    const w = await world()
    const counted = w.fixture.reply.eth
    let reads = 0
    // The first count is the one `place` makes; `prepare` reads its own after it.
    w.fixture.reply.eth = (fn, args) => {
      if (fn === 'getTransactionCount' && reads++ === 0) throw new Error('down')
      return counted(fn, args)
    }
    w.fixture.operate.mockClear()
    await expect(w.site(2)).rejects.toMatchObject({ code: 'unavailable' })
    expect(w.fixture.operate).not.toHaveBeenCalled()
    expect(w.fixture.sheets).toHaveLength(0)
    await w.site(3)
    expect(w.signed).toEqual([7])
  })
})

describe('a transaction a site had signed and that never reached the network', () => {
  it('lets the address go a moment after the signature, and its place is given to the next payment', async () => {
    let now = 1_000_000
    const w = await world(() => now)
    const base = w.fixture.reply.eth
    // What the light client says of a transaction nobody has: no receipt to be read, and no transaction.
    w.fixture.reply.eth = (fn, args) => {
      if (fn === 'getTransactionReceipt') throw new Error(NO_RECEIPT_WORDS)
      return fn === 'getTransaction' ? null : base(fn, args)
    }
    w.sending(false)
    await w.site(2)
    now += UNCONFIRMED_HOLD_MS + PROBE_EVERY_MS
    const paid = w.payment()
    // The wait a payment is given runs out unless the chain's answer lets the hold go.
    const late = setTimeout(() => { now += HOLD_WAIT_MS }, 1_000)
    await paid
    clearTimeout(late)
    expect(w.signed).toEqual([7, 7])
    // The chain was asked for the site the transaction is of, so by the site's own route.
    expect(sitesOf(w.asked).length).toBeGreaterThan(0)
    expect(new Set(sitesOf(w.asked))).toEqual(new Set([SITE]))
  })
})
