import { describe, expect, it } from 'vitest'
import { fileText, readFile } from '../in-progress-model.js'
import type { StoredPayment } from '../in-progress-model.js'
import { heldOf, paymentOf, storedLeg } from './payments-fixture.js'
import { KEEP, legKeyOf, STEP_TXID } from './step-rig.js'

const EXECUTORS = new Set(['fake'])

const full = heldOf({
  spends: [`${STEP_TXID}:0`],
  keep: KEEP,
  key: legKeyOf,
  sendBy: 1,
  depositMined: { block: 2, at: 3 },
  words: 'waiting',
  payTo: { address: 'bc1qfresh', path: "m/84'/0'/0'/1/5" },
  step: { hex: '02ff', txid: STEP_TXID, ends: 'sent' }
})

const payment = (over: Record<string, unknown> = {}): StoredPayment => paymentOf({
  legs: [storedLeg({
    state: 'refund-pending',
    held: { ...full, ...over },
    prepared: { input: 1n, output: 1n, fee: { asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 1n }, target: 'x', keep: KEEP, key: legKeyOf, deposit: { to: 'bc1qto', memo: 'm', feeRate: 2, sendBy: 9 } }
  })]
})

const read = (stored: StoredPayment): readonly StoredPayment[] => readFile(fileText([stored]), EXECUTORS).payments

describe('what a leg holds for after its signature', () => {
  it('is read back as it was written', () => {
    expect(read(payment())).toEqual([payment()])
  })

  it.each<[string, Record<string, unknown>]>([
    ['coins that are not a list', { spends: 'a:0' }],
    ['a list of no coin', { spends: [] }],
    ['the name of a coin with a blank in it', { spends: ['a 0'] }],
    ['more coins than one transaction is said to spend', { spends: Array.from({ length: 257 }, (_, at) => `a:${String(at)}`) }],
    ['a note that is not printable', { keep: 'a\u0001' }],
    ['a note past 2048 characters', { keep: 'a'.repeat(2049) }],
    ['a key index past a hardened level', { key: { ...legKeyOf, index: 2 ** 31 } }],
    ['a key that is not a compressed public key', { key: { ...legKeyOf, publicKey: '04' + '0'.repeat(64) } }],
    ['an address path of another shape', { payTo: { address: 'bc1qfresh', path: 'm/../1' } }],
    ['a step that ends another way', { step: { hex: '02', txid: STEP_TXID, ends: 'lost' } }],
    ['a step with no bytes', { step: { hex: '', txid: STEP_TXID, ends: 'sent' } }]
  ])('keeps the record unread for %s', (_name, over) => {
    expect(read(payment(over))).toEqual([])
  })
})
