import { describe, expect, it } from 'vitest'
import type { LegState } from '../executors/executor.js'
import type { StoredLeg, StoredPayment } from '../in-progress-model.js'
import { pendingPayments } from '../pending-payments.js'

const TXID = 'a'.repeat(64)
const PAYEE = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'

const held = (over: Partial<LegState> = {}): LegState => ({
  executor: 'direct-transfer', phase: 'failed', network: 'bitcoin', payer: 'https://shop.eth', from: 'bc1qsender', signedHex: '00', txid: TXID,
  expected: { kind: 'bitcoin', to: PAYEE, amount: '10000' }, signedAt: 1, ...over
})

const leg = (over: Partial<StoredLeg> = {}): StoredLeg => ({ leg: {} as never, destination: PAYEE, state: 'failed', since: 1, ...over })

const payment = (legs: StoredLeg[], over: Partial<StoredPayment> = {}): StoredPayment => ({ id: '0123456789abcdef', payer: 'https://shop.eth', unit: { symbol: 'BTC', decimals: 8 }, amount: '0.0001', waived: [], createdAt: 1, legs, ...over })

describe('the earlier payments that may still arrive', () => {
  it('lists a payment whose Bitcoin transaction the ledger holds, with whom it paid, for which site and from which address', () => {
    expect(pendingPayments([payment([leg({ held: held() })])], new Set([TXID]))).toEqual([{ origin: 'https://shop.eth', payee: PAYEE, amount: '0.0001', unit: 'BTC', txid: TXID, from: 'bc1qsender' }])
  })

  it('names the payee of the last step, which may be another address than the one the Bitcoin leg paid', () => {
    const swap = payment([leg({ destination: 'bc1qvault', held: held() }), leg({ destination: '0x2222222222222222222222222222222222222222', state: 'quoted' })])
    expect(pendingPayments([swap], new Set([TXID]))[0]?.payee).toBe('0x2222222222222222222222222222222222222222')
  })

  it('leaves out what the ledger does not hold, a leg with no transaction and an Ethereum transaction', () => {
    expect(pendingPayments([payment([leg({ held: held() })])], new Set())).toEqual([])
    expect(pendingPayments([payment([leg({ state: 'quoted' })])], new Set([TXID]))).toEqual([])
    expect(pendingPayments([payment([leg({ held: held({ network: 'ethereum' }) })])], new Set([TXID]))).toEqual([])
  })

  it('leaves out a send a node showed, which the ledger holds until it is done but the network did show', () => {
    expect(pendingPayments([payment([leg({ state: 'confirming', held: held({ phase: 'confirming' }) })])], new Set([TXID]))).toEqual([])
    expect(pendingPayments([payment([leg({ state: 'broadcast', held: held({ phase: 'broadcast' }) })])], new Set([TXID]))).toHaveLength(1)
  })
})
