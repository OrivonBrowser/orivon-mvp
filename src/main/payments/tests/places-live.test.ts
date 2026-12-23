// Places in line on the one path: a site's own transaction, a series and a payment of the browser's own from one address never take the same number. The Ethereum Crypto says where a
// transaction stands (`place`) and signs at the place core took (`about.place`), over the payments' own ledger.
import { describe, expect, it } from 'vitest'
import { fixtureCrypto } from '../../wallet/tests/one-path-support.js'
import { newAsked, sendMany } from '../../wallet/tests/many-support.js'
import { ETH_ADDRESS_0, MINED, walletFixture } from '../../wallet/tests/wallet-fixture.js'
import { readSignedTransaction } from '../../../wallet/eth/eth-signed.js'
import type { SeriesProgress } from '../../wallet/series-store.js'
import { createPlaceLedger } from '../executors/place-ledger.js'
import { keyOfLeg } from '../executors/place-holds.js'
import { createSiteNonces } from '../site-nonces.js'
import { lineOf } from '../../wallet/site-nonces.js'
import type { SiteNonces } from '../../wallet/site-nonces.js'

const PAYEE = '0x1111111111111111111111111111111111111111'
const KEY = keyOfLeg({ chainId: 1, from: ETH_ADDRESS_0 })

async function world () {
  const ledger = createPlaceLedger()
  const door = createSiteNonces(ledger, { log: () => {} })
  /** Every number a signature was made at, in order, and each transaction's send told as soon as it is signed. */
  const signed: number[] = []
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
  const fixture = await walletFixture({ onePath: { clientFor: fixtureCrypto({}).clientFor }, nonces })
  fixture.auto.answer = 'confirm'
  const base = fixture.reply.eth
  fixture.reply.eth = (fn, args) => fn === 'getTransactionCount' ? 7 : fn === 'getTransactionReceipt' ? MINED : base(fn, args)
  await fixture.call('ETH_0_1', 'getAddresses', [], { tab: fixture.newTab(1) })
  const site = async (tab: number): Promise<unknown> => await fixture.call('ETH_0_1', 'signTransaction', [{ to: PAYEE, value: '0x1' }], { tab: fixture.newTab(tab) })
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
  return { ledger, door, fixture, signed, site, payment }
}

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
    const series = async (): Promise<SeriesProgress> => await sendMany({ fixture: w.fixture, asked: newAsked() }, 'sendSeries', { chainId: 1, steps })
    const done = await Promise.allSettled([series(), series(), w.site(4), w.payment()])
    // One series at a time sends from an address: the second is refused before it asks for any number.
    expect(done.filter((each) => each.status === 'rejected')).toHaveLength(1)
    for (let turn = 0; turn < 200 && w.signed.length < 4; turn += 1) await new Promise((resolve) => setTimeout(resolve, 10))
    expect(w.signed).toHaveLength(4)
    expect(new Set(w.signed).size).toBe(4)
  })
})
