// Each row of a payment an earlier version kept in core, as that version wrote it (`recorded/`), read into the form this package's leg takes.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MAY_ARRIVE_FAILURE } from '../../../../main/payments/executors/executor.js'
import type { LegState } from '../../../../main/payments/executors/executor.js'
import { createLaterStep } from '../../../../main/payments/executors/facilitator-step.js'
import { sendOver } from '../../../../main/payments/executors/tests/send-over.js'
import { channelRig } from '../../../../main/payments/executors/tests/channel-rig.js'
import { decodeBolt11 } from '../../../../payments/bolt11.js'
import { readSpendingTransaction } from '../../../coin-lib/btc/swap-spend.js'
import { readKeep } from '../../integration/keep.js'
import { BOLTZ_PAYMENT_CARRY } from '../earlier-legs.js'

type Json = Record<string, any>
const recorded = (name: string): string => readFileSync(fileURLToPath(new URL(`./recorded/${name}`, import.meta.url)), 'utf8')
const SWAPS = recorded('boltz-swaps-plain.json')
const INVOICE = (JSON.parse(recorded('facts.json')) as { invoice: string }).invoice
/** What the swap pays: the invoice, known by its payment hash, and the satoshis it is for. */
const PAYS = { kind: 'bitcoin', to: Buffer.from(decodeBolt11(INVOICE).paymentHash).toString('hex'), amount: String((decodeBolt11(INVOICE).amountMsat ?? 0n) / 1000n) }
const legOf = (name: string): Json => (JSON.parse(recorded(`payments-${name}.json`)) as { payments: Array<{ legs: Json[] }> }).payments[0]?.legs[0] as Json
const carry = (leg: Json, beside: string | undefined = SWAPS): Json => BOLTZ_PAYMENT_CARRY.leg(leg, beside) as Json
const NEW_ID = 'https://boltz.orivon.eth#swap'
const SEND_BY = decodeBolt11(INVOICE).expiresAt * 1000 - 1_800_000
/** The preimage of the recorded invoice's payment hash. */
const PREIMAGE = '21'.repeat(32)

/** What every leg of a swap holds after the carry: the facilitator of the package, the channel executor, the note and the key of the old record. */
function expectCarried (out: Json, leg: Json): void {
  expect(out['leg']).toEqual({ ...leg['leg'], facilitator: NEW_ID, provider: 'https://boltz.orivon.eth' })
  expect(out['held']).toMatchObject({ executor: 'facilitator-channel', txid: leg['held'].txid, signedHex: leg['held'].signedHex, expected: PAYS, sendBy: SEND_BY })
  const lock = readKeep(out['held'].keep)
  expect(lock).toMatchObject({ address: leg['held'].expected.to, lock: Number(leg['held'].expected.amount), id: 'Ab12Cd34Ef' })
  expect(out['held'].key).toEqual({ index: 4, publicKey: lock?.refund, account: 'Savings' })
  expect({ ...out, leg: leg['leg'], held: leg['held'] }).toEqual(leg)
}

describe('the swaps of an earlier version', () => {
  it('is declared under the ids the earlier version stored, over the file of swaps it kept', () => {
    expect(BOLTZ_PAYMENT_CARRY).toMatchObject({ payment: 'builtin:boltz-swap', declaration: 'swap', executor: 'boltz-swap', beside: 'payments/boltz-swaps.json' })
  })

  it.each([['signed, no send recorded', 'signed'], ['sent and confirming', 'confirming'], ['with its refund due, not signed', 'refund-due']])('keeps the note and key of a leg %s, and sends nothing after the invoice could be paid', (_name, file) => {
    const leg = legOf(file)
    const out = carry(leg)
    expectCarried(out, leg)
    expect(out['held']).not.toHaveProperty('step')
    expect(out['held']).not.toHaveProperty('payTo')
    expect(out['held'].phase).toBe(leg['held'].phase)
  })

  it.each([['sent and confirming', 'confirming'], ['with its refund due', 'refund-due']])('ends a leg %s as paid once the page gives the proof of the invoice', async (_name, file) => {
    const held = carry(legOf(file))['held'] as LegState
    const r = channelRig()
    r.btc.world.confirmations.set(held.txid, 3)
    r.world.status = () => ({ state: 'sent', proof: PREIMAGE, delivered: PAYS.amount })
    expect(await r.executor().advance(held, r.signal)).toMatchObject({ phase: 'done', delivered: PAYS.amount, preimage: PREIMAGE })
  })

  it('stops sending a signed refund once the page gives the proof of the invoice', async () => {
    const held = carry(legOf('refund-signed'))['held'] as LegState
    const r = channelRig()
    r.world.status = () => ({ state: 'sent', proof: PREIMAGE, delivered: PAYS.amount })
    const follow = r.executor()
    const step = createLaterStep({
      portsFor: () => r.ports,
      send: sendOver(() => r.ports),
      next: async () => { throw new Error('a signed step is not written again') },
      recheck: async ({ step: _step, ...unsigned }, _payer, signal) => { const found = await follow.advance(unsigned, signal); return found.phase === 'done' ? found : undefined }
    })
    expect(await step(held, { origin: held.payer }, r.signal)).toMatchObject({ phase: 'done', delivered: PAYS.amount })
  })

  it('pays the address the record had already chosen for the refund', () => {
    const leg = legOf('refund-due')
    const swaps = recorded('boltz-swaps-with-refund-address.json')
    const record = (JSON.parse(swaps) as { swaps: Json[] }).swaps[0] as Json
    expect(carry(leg, swaps)['held'].payTo).toEqual({ address: record['refundAddress'], path: record['refundAddressPath'] })
  })

  it('keeps a signed refund as the step that is sent again, never signed again', () => {
    const leg = legOf('refund-signed')
    const out = carry(leg)
    const txid = readSpendingTransaction(Buffer.from(leg['held'].refundHex as string, 'hex'))?.txid
    expect(out['held'].step).toEqual({ hex: leg['held'].refundHex, txid, ends: 'returned' })
    expect(out['held']).not.toHaveProperty('refundHex')
  })

  it('reads a watched lockup as a send that may still arrive', () => {
    const leg = legOf('watched-lockup')
    const out = carry(leg)
    expect(out['held']).toMatchObject({ ending: 'may-arrive', failure: MAY_ARRIVE_FAILURE, phase: 'failed' })
    expect(readKeep(out['held'].keep)).not.toBeNull()
    expect(out['state']).toBe('failed')
  })

  it('reads a watched lockup that has only the words of its end the same way', () => {
    const leg = legOf('watched-lockup')
    const { ending: _code, ...held } = leg['held'] as Json
    expect(carry({ ...leg, held })['held']).toMatchObject({ ending: 'may-arrive' })
  })

  it.each([['paid', 'ended-paid'], ['refunded', 'ended-refunded'], ['spent another way', 'ended-elsewhere']])('leaves a leg %s ended, with its words, and needs no record for it', (_name, file) => {
    const leg = legOf(file)
    for (const beside of [SWAPS, undefined]) {
      const out = BOLTZ_PAYMENT_CARRY.leg(leg, beside) as Json
      expect(out['held']).toEqual({ ...leg['held'], executor: 'facilitator-channel' })
      expect(out['state']).toBe(leg['state'])
    }
  })

  it('has a leg that signed nothing quoted and prepared again', () => {
    const leg = legOf('awaiting-signature')
    const out = carry(leg)
    expect(out).not.toHaveProperty('prepared')
    expect(out['state']).toBe('quoted')
    expect(out['leg']['facilitator']).toBe(NEW_ID)
  })

  it.each<[string, string | undefined]>([
    ['cannot be read', undefined],
    ['is not JSON', '{'],
    ['is of another version', '{"version":3,"swaps":[]}'],
    ['holds no record of the leg', '{"version":2,"nextIndex":1,"swaps":[]}'],
    ['holds two records at the same address', JSON.stringify({ version: 2, nextIndex: 2, swaps: [...(JSON.parse(SWAPS) as { swaps: Json[] }).swaps, ...(JSON.parse(SWAPS) as { swaps: Json[] }).swaps] })]
  ])('waits, changing nothing, while the file of swaps %s', (_name, beside) => {
    expect(BOLTZ_PAYMENT_CARRY.leg(legOf('confirming'), beside)).toBe('wait')
  })

  it.each<[string, Json]>([
    ['an address that is not its tree\'s', { internalKey: 'ab'.repeat(32) }],
    ['another output key', { outputKey: 'ab'.repeat(32) }],
    ['another merkle root', { merkleRoot: 'ab'.repeat(32) }],
    ['another claim leaf', { claimLeaf: 'ab'.repeat(40) }],
    ['another payment hash', { paymentHash: 'ab'.repeat(32) }],
    ['another timeout', { timeoutBlockHeight: 900_145 }],
    ['a refund address without its path', { refundAddress: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4' }],
    ['an invoice that cannot be read', { invoice: 'lnbc1nothing' }]
  ])('waits on a record with %s, so no coins are followed by it', (_name, change) => {
    const body = JSON.parse(SWAPS) as { swaps: Json[] }
    body.swaps[0] = { ...body.swaps[0], ...change }
    expect(BOLTZ_PAYMENT_CARRY.leg(legOf('confirming'), JSON.stringify(body))).toBe('wait')
  })

  it('reads a record of the first version of the file, which holds no refund address', () => {
    expect(carry(legOf('confirming'), SWAPS.replace('"version":2', '"version":1'))['held'].executor).toBe('facilitator-channel')
  })

  it('leaves the leg of another service as it is', () => {
    const leg = { ...legOf('confirming'), leg: { ...legOf('confirming')['leg'], facilitator: 'builtin:thorchain' } }
    expect(BOLTZ_PAYMENT_CARRY.leg(leg, undefined)).toBe(leg)
  })

  it('keeps no key, preimage or signed bytes in the note', () => {
    for (const file of ['signed', 'confirming', 'refund-due', 'refund-signed', 'watched-lockup']) {
      const note = carry(legOf(file))['held'].keep as string
      expect(note).not.toContain(legOf(file)['held'].signedHex)
      expect(Object.keys(JSON.parse(note) as Json)).toEqual(['v', 'net', 'id', 'hash', 'claim', 'refund', 'height', 'lock', 'sats', 'address'])
    }
  })
})
