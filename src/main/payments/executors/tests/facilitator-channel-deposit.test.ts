// A leg of an installed facilitator that is paid by a Bitcoin deposit, and every way a leg ends: what is checked before the Account signs,
// the time after which the bytes are never sent, the key of the leg, and what counts as the payout.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { describe, expect, it } from 'vitest'
import { BITCOIN_ASSET, ethereumAsset } from '../../../../payments/assets.js'
import { readDeclaredLegs } from '../../../../payments/declared-legs.js'
import type { PreparedDeposit, PreparedLeg } from '../../../../payments/facilitator.js'
import { readQuotedLeg } from '../../../../payments/facilitator-wire.js'
import type { AssetRef, Leg } from '../../../../payments/types.js'
import { validInvoice } from '../../../../payments/tests/invoice-builder.js'
import { dataScriptOf } from '../../../../../test/support/recorded-coin-bytes.js'
import { legKey, stepsKey } from '../../facilitator-channel.js'
import type { QuoteMemo, StepsMemo } from '../../facilitator-channel.js'
import { DEPOSIT_LATE_FAILURE } from '../chain-transfer.js'
import { confirmedLeg, LegError, REFUSAL_GRACE_MS, RefundAccountError } from '../executor.js'
import type { ConfirmedLeg, LegExecutor, LegState } from '../executor.js'
import type { ChannelExecutorDeps } from '../facilitator-channel.js'
import { PortError } from '../ports.js'
import { ATTACKER, channelRig, DAI, ORIGIN, OUTPUT, paying, ROW, USDC } from './channel-rig.js'
import type { ChannelRig } from './channel-rig.js'
import { rigMoney } from './rig-money.js'
import type { CryptoMoney } from '../../../wallet/crypto-money.js'
import { BTC_PAYEE, BTC_PAYEE_SCRIPT, ETH_ADDRESS, NOW, PAYEE, PAYER, fundedCoin } from './rig.js'

const INPUT = 250_000n
const MEMO = '=:ETH.ETH:0x2222222222222222222222222222222222222222:0'
const KEY = new Uint8Array(33).fill(3)
/** A leg that holds what a later step is taken with. */
const KEYED = { prepared: { keep: 'v1:abc', key: { index: 7, publicKey: bytesToHex(KEY) } } }
const PAYOUT_TX = `0x${'cd'.repeat(32)}`
const BTC_OUT_TX = 'ef'.repeat(32)
const LIGHTNING: AssetRef = { code: 'LN_0_1', asset: 'BTC' }
const HASH = sha256(new Uint8Array(32).fill(5))
const INVOICE = validInvoice({ hash: HASH })
const PROOF = bytesToHex(new Uint8Array(32).fill(5))

const ETHER = ethereumAsset('mainnet', 'ETH')
const DOLLARS = ethereumAsset('mainnet', 'USDC')

interface Asked {
  readonly to?: AssetRef
  readonly destination?: string
  readonly deposit?: Partial<PreparedDeposit>
  readonly prepared?: Partial<PreparedLeg>
  readonly memo?: Partial<QuoteMemo>
  readonly claims?: Set<string>
}

/** What the browser remembers of a deposit quoted as a facilitator may quote one, read by the reader every quote goes through. */
function remembered (to: AssetRef): QuoteMemo {
  const routes = readDeclaredLegs(['swap:BTC>ETH', 'swap:BTC>USDC', 'lightning:BTC>LN'])
  const mechanism = to.code === LIGHTNING.code ? 'lightning' : 'swap'
  const read = readQuotedLeg({
    from: { standard: 'BTC_0_1', asset: 'BTC' }, to: { standard: to.code, asset: to.asset }, mechanism, input: INPUT.toString(), output: OUTPUT.toString(),
    fee: { asset: { standard: to.code, asset: to.asset }, amount: '1' }, expiresAt: NOW + 120_000, duration: { expected: 120, worst: 900 }, custody: 'network', whoCanStop: ['network'],
    ifItFails: 'The vault sends it back.', contracts: [], steps: 1, shape: 'deposit', memoBytes: 80
  }, { from: BITCOIN_ASSET, to, amount: OUTPUT }, routes.ok ? routes.legs : [], { id: ROW.id, origin: ORIGIN, mechanisms: ['swap', 'lightning'] }, NOW)
  if (!read.ok) throw new Error(`the quote was dropped: ${read.drop}`)
  const { leg: _leg, ...memo } = read.quoted
  return memo
}

function deposit (r: ChannelRig, asked: Asked = {}): { readonly input: ConfirmedLeg, readonly executor: LegExecutor, readonly statuses: unknown[][] } {
  const to = asked.to ?? ETHER
  const destination = asked.destination ?? PAYEE
  const leg = {
    facilitator: ROW.id, provider: 'https://testswap.eth', from: BITCOIN_ASSET, to, mechanism: 'swap', input: INPUT, output: OUTPUT,
    fee: { asset: to, amount: 1n }, expiresAt: NOW + 120_000, duration: { expected: 120, worst: 900 }
  } as unknown as Leg
  const prepared: PreparedLeg = { input: INPUT, output: OUTPUT, fee: leg.fee, target: BTC_PAYEE, deposit: { to: BTC_PAYEE, memo: MEMO, ...asked.deposit }, ...asked.prepared }
  const memo: StepsMemo = { ...remembered(to), steps: [], ...asked.memo }
  const statuses: unknown[][] = []
  const executor = r.executor({
    ...(asked.claims === undefined ? {} : { claims: asked.claims }),
    stepsOf: () => memo,
    statusOf: async (...args: Parameters<ChannelExecutorDeps['statusOf']>) => { statuses.push([args[2], args[4]]); return r.world.status(args[2]) }
  })
  return { input: confirmedLeg({ leg, prepared, destination, payer: PAYER }), executor, statuses }
}

const failure = async (promise: Promise<unknown>): Promise<LegError> => {
  const error: unknown = await promise.then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  return error as LegError
}

async function sent (r: ChannelRig, asked: Asked = {}) {
  const d = deposit(r, asked)
  const signed = await d.executor.start(d.input, r.signal)
  const broadcast = await d.executor.advance(signed, r.signal)
  r.btc.world.confirmations.set(signed.txid, 1)
  return { ...d, signed, broadcast, step: async (state: LegState = broadcast) => await d.executor.advance(state, r.signal) }
}

describe('a Bitcoin deposit of an installed facilitator', () => {
  it('signs once a payment of the leg\'s amount to the deposit address with the memo in one data output, and sends nothing', async () => {
    const r = channelRig()
    const d = deposit(r, { prepared: { keep: 'v1:abc' }, deposit: { sendBy: NOW + 60_000 } })
    const state = await d.executor.start(d.input, r.signal)
    expect(state).toMatchObject({ phase: 'signed', network: 'bitcoin', keep: 'v1:abc', sendBy: NOW + 60_000, expected: { kind: 'ether', to: PAYEE, amount: OUTPUT.toString() } })
    expect(r.btc.world.signs).toBe(1)
    expect(r.btc.world.sent).toHaveLength(0)
    const made = state.signedHex
    expect(made).toContain(bytesToHex(BTC_PAYEE_SCRIPT))
    expect(made).toContain(bytesToHex(dataScriptOf(new TextEncoder().encode(MEMO))))
  })

  it.each<[string, Asked]>([
    ['the target is another address than the deposit', { prepared: { target: ETH_ADDRESS } }],
    ['the address is not one of Bitcoin', { deposit: { to: PAYEE }, prepared: { target: PAYEE } }],
    ['the quote did not say deposit', { memo: { shape: 'calls' } }],
    ['the memo is longer than the quote said', { memo: { memoBytes: 4 } }],
    ['the memo does not fit a data output', { deposit: { memo: 'x'.repeat(81) } }],
    ['the time to send it has passed', { deposit: { sendBy: NOW } }]
  ])('signs nothing when %s', async (_why, asked) => {
    const r = channelRig()
    const d = deposit(r, asked)
    await failure(d.executor.start(d.input, r.signal))
    expect(r.btc.world.signs).toBe(0)
  })

  it('is not signed when its transaction costs more than the leg may', async () => {
    const r = channelRig()
    const d = deposit(r)
    expect(await failure(d.executor.start(confirmedLeg({ ...d.input, most: 100n }), r.signal))).toMatchObject({ problem: 'too-high' })
    expect(r.btc.world.signs).toBe(0)
    expect((await d.executor.start(confirmedLeg({ ...d.input, most: 100_000n }), r.signal)).phase).toBe('signed')
  })

  it('keeps the coins it spends in its record, as the Crypto named them', async () => {
    const r = channelRig()
    const d = deposit(r)
    expect((await d.executor.start(d.input, r.signal)).spends).toEqual([`${fundedCoin(1).txid}:0`])
  })

  it('refuses a deposit that the time to send it passed while the Account was signing', async () => {
    const r = channelRig()
    const sign = r.ports.sign.bitcoin
    r.ports.sign.bitcoin = async (psbt, payer, signal) => { r.world.now += 40_000; return await sign(psbt, payer, signal) }
    const d = deposit(r, { deposit: { sendBy: NOW + 30_000 } })
    expect((await failure(d.executor.start(d.input, r.signal))).reason).toMatch(/time to send/)
  })

  it('takes a signature that came after the quote was all but over, or over, while the deposit may still be sent', async () => {
    for (const signing of [105_000, 130_000]) {
      const r = channelRig()
      const sign = r.ports.sign.bitcoin
      r.ports.sign.bitcoin = async (psbt, payer, signal) => { r.world.now += signing; return await sign(psbt, payer, signal) }
      const d = deposit(r, { deposit: { sendBy: NOW + 1_800_000 } })
      expect(await d.executor.start(d.input, r.signal), String(signing)).toMatchObject({ phase: 'signed', sendBy: NOW + 1_800_000 })
    }
  })

  it('holds a deposit that names no time to its quote, before the signature and after it', async () => {
    const r = channelRig()
    const sign = r.ports.sign.bitcoin
    r.ports.sign.bitcoin = async (psbt, payer, signal) => { r.world.now += 105_000; return await sign(psbt, payer, signal) }
    const d = deposit(r)
    expect((await failure(d.executor.start(d.input, r.signal))).reason).toMatch(/quote has ended/)
    expect((await failure(d.executor.start(d.input, r.signal))).reason).toMatch(/quote has ended/)
    expect(r.btc.world.signs).toBe(1)
  })

  it('takes no signature of a payment that was cancelled while the Account was signing', async () => {
    const r = channelRig()
    const stop = new AbortController()
    const sign = r.ports.sign.bitcoin
    r.ports.sign.bitcoin = async (psbt, payer, signal) => { const raw = await sign(psbt, payer, signal); stop.abort(); return raw }
    const d = deposit(r, { deposit: { sendBy: NOW + 1_800_000 } })
    expect((await failure(d.executor.start(d.input, stop.signal))).reason).toMatch(/cancelled/)
  })

  it('goes by the deposit kept with the leg when its steps are no longer at hand, and only when that says until when it may be sent', async () => {
    const r = channelRig()
    const forgotten = r.executor({ stepsOf: () => undefined })
    const timed = deposit(r, { deposit: { sendBy: NOW + 1_800_000 } })
    r.world.now = NOW + 600_000
    const state = await forgotten.start(timed.input, r.signal)
    expect(state).toMatchObject({ phase: 'signed', expected: { kind: 'ether', to: PAYEE } })
    expect(state.signedHex).toContain(bytesToHex(dataScriptOf(new TextEncoder().encode(MEMO))))
    r.world.now = NOW
    expect((await failure(forgotten.start(deposit(r).input, r.signal))).reason).toMatch(/no longer at hand/)
  })

  it('asks the Account for the key of the leg before the deposit, and signs nothing when it gives another', async () => {
    const r = channelRig()
    r.ports.btc.legKey = async () => new Uint8Array(33).fill(4)
    const key = { index: 7, publicKey: bytesToHex(KEY), account: 'Savings' }
    const d = deposit(r, { prepared: { key } })
    const error = await failure(d.executor.start(d.input, r.signal))
    expect(error).toBeInstanceOf(RefundAccountError)
    expect((error as RefundAccountError).account).toBe('Savings')
    expect(r.btc.world.signs).toBe(0)

    const indexes: number[] = []
    r.ports.btc.legKey = async (index) => { indexes.push(index); return KEY }
    const again = deposit(r, { prepared: { key } })
    expect(await again.executor.start(again.input, r.signal)).toMatchObject({ key })
    expect(indexes).toEqual([7])
  })

  it('sends the same bytes again after a restart and never signs a second time', async () => {
    const r = channelRig()
    const s = await sent(r)
    r.btc.world.confirmations.delete(s.signed.txid)
    const stored = JSON.parse(JSON.stringify(s.signed)) as LegState
    const restarted = deposit(r).executor
    await restarted.advance(stored, r.signal)
    expect(r.btc.world.sent.map((raw) => bytesToHex(raw))).toEqual([stored.signedHex, stored.signedHex])
    expect(r.btc.world.signs).toBe(1)
  })

  it('never sends a deposit for the first time past its time, and ends it as not sent once the grace is over', async () => {
    const r = channelRig()
    const d = deposit(r, { deposit: { sendBy: NOW + 30_000 } })
    const signed = await d.executor.start(d.input, r.signal)
    r.world.now = NOW + 30_001
    expect((await d.executor.advance(signed, r.signal)).phase).toBe('signed')
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await d.executor.advance(signed, r.signal)).toMatchObject({ phase: 'failed', failure: DEPOSIT_LATE_FAILURE })
    expect(r.btc.world.attempts).toHaveLength(0)
  })

  it('waits for, and does not send again, a deposit that may have left, once its time has passed', async () => {
    const r = channelRig()
    const d = deposit(r, { deposit: { sendBy: NOW + 30_000 } })
    const signed = await d.executor.start(d.input, r.signal)
    r.btc.world.sendError = new PortError('unknown')
    const tried = await d.executor.advance(signed, r.signal)
    const attempts = r.btc.world.attempts.length
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    const later = await d.executor.advance(tried, r.signal)
    expect(later.phase).not.toBe('failed')
    expect(r.btc.world.attempts).toHaveLength(attempts)
  })

  it('holds the coins of a deposit the network has not shown: a second deposit from other coins is refused', async () => {
    const r = channelRig()
    r.btc.world.coins = [fundedCoin(1)]
    const first = deposit(r)
    const signed = await first.executor.start(first.input, r.signal)
    r.btc.world.sendError = new PortError('unknown')
    await first.executor.advance(signed, r.signal)
    r.btc.world.sendError = null
    r.btc.world.coins = [fundedCoin(2)]
    await failure(first.executor.start(deposit(r).input, r.signal))
    expect(r.btc.world.signs).toBe(1)
  })

  it('is given up as not sent when the site stops accepting it and no node knows it', async () => {
    const r = channelRig()
    const d = deposit(r)
    const signed = await d.executor.start(d.input, r.signal)
    r.world.now = NOW + REFUSAL_GRACE_MS + 1
    expect(await d.executor.abandon?.(signed, r.signal)).toMatchObject({ phase: 'failed' })
  })
})

describe('how a leg of an installed facilitator ends', () => {
  it('asks status with the leg\'s own transaction and keep, only once the deposit is in a block', async () => {
    const r = channelRig()
    const d = deposit(r, { prepared: { keep: 'v1:abc' } })
    const signed = await d.executor.start(d.input, r.signal)
    const broadcast = await d.executor.advance(signed, r.signal)
    expect(d.statuses).toEqual([])
    r.btc.world.confirmations.set(signed.txid, 1)
    const found = await d.executor.advance(broadcast, r.signal)
    expect(d.statuses).toEqual([[signed.txid, 'v1:abc']])
    expect(found).toMatchObject({ phase: 'confirming', depositMined: { block: 0, at: NOW } })
    expect(found.delivered).toBeUndefined()
  })

  it('shows the facilitator\'s words while it waits, and nothing it cannot read', async () => {
    const r = channelRig()
    const s = await sent(r)
    r.world.status = () => ({ state: 'waiting', words: 'Waiting for the swap' })
    const waiting = await s.step()
    expect(waiting.words).toBe('Waiting for the swap')
    r.world.status = () => ({ state: 'waiting', words: 'a\nb' })
    expect((await s.step(waiting)).words).toBeUndefined()
  })

  it('is done in Ether only when the named transaction is in a block, proved, gone through and worth at least the output', async () => {
    const r = channelRig()
    const s = await sent(r)
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX, delivered: OUTPUT.toString() })
    expect((await s.step()).phase).toBe('confirming')
    const receipt = { transactionHash: PAYOUT_TX, status: 1, blockNumber: 10, logs: [] }
    r.eth.world.receipts.set(PAYOUT_TX, { receipt, verified: false })
    expect((await s.step()).phase).toBe('confirming')
    r.eth.world.receipts.set(PAYOUT_TX, { receipt: { ...receipt, status: 0 }, verified: true })
    expect((await s.step()).phase).toBe('confirming')
    r.eth.world.receipts.set(PAYOUT_TX, { receipt, verified: true })
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX, delivered: (OUTPUT - 1n).toString() })
    expect((await s.step()).phase).toBe('confirming')
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX })
    expect((await s.step()).phase).toBe('confirming')
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX, delivered: (OUTPUT + 1n).toString() })
    expect(await s.step()).toMatchObject({ phase: 'done', delivered: (OUTPUT + 1n).toString() })
  })

  it('is done in a token when a proven payout of any sender carries the deposit id in its input, as a deposit names no contract', async () => {
    const r = channelRig()
    const s = await sent(r, { to: DOLLARS })
    expect(s.signed.expected).toEqual({ kind: 'token', to: PAYEE, amount: OUTPUT.toString(), token: USDC })
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX })
    r.eth.world.receipts.set(PAYOUT_TX, paying(PAYOUT_TX, OUTPUT))
    expect((await s.step()).phase).toBe('confirming')
    r.eth.world.inputs.set(PAYOUT_TX, { input: new TextEncoder().encode(`OUT:${s.signed.txid.toUpperCase()}`), verified: true })
    expect(await s.step()).toMatchObject({ phase: 'done', delivered: OUTPUT.toString(), payout: `${PAYOUT_TX}:0`, expected: { kind: 'token', token: USDC } })
  })

  it.each<[string, (r: ChannelRig, txid: string) => void]>([
    ['goes to another address', (r) => { r.eth.world.receipts.set(PAYOUT_TX, paying(PAYOUT_TX, OUTPUT, 100, ATTACKER)) }],
    ['is of another token', (r) => { r.eth.world.receipts.set(PAYOUT_TX, paying(PAYOUT_TX, OUTPUT, 100, PAYEE, DAI)) }],
    ['is short', (r) => { r.eth.world.receipts.set(PAYOUT_TX, paying(PAYOUT_TX, OUTPUT - 1n)) }],
    ['stands in a receipt no node proved', (r) => { r.eth.world.receipts.set(PAYOUT_TX, { ...paying(PAYOUT_TX, OUTPUT), verified: false }) }],
    ['stands in a transaction that reverted', (r) => { const made = paying(PAYOUT_TX, OUTPUT); r.eth.world.receipts.set(PAYOUT_TX, { ...made, receipt: { ...made.receipt, status: 0 } }) }],
    ['carries the deposit id in an input no node proved', (r, txid) => { r.eth.world.inputs.set(PAYOUT_TX, { input: hexToBytes(txid), verified: false }) }],
    ['carries the id of another deposit', (r) => { r.eth.world.inputs.set(PAYOUT_TX, { input: hexToBytes('12'.repeat(32)), verified: true }) }],
    ['carries the deposit id in a log alone, which any contract can write', (r, txid) => { r.eth.world.inputs.delete(PAYOUT_TX); r.eth.world.receipts.set(PAYOUT_TX, paying(PAYOUT_TX, OUTPUT, 100, PAYEE, USDC, ATTACKER, `0x${txid}`)) }]
  ])('is not done in a token when the payout of a deposit %s', async (_why, arrange) => {
    const r = channelRig()
    const s = await sent(r, { to: DOLLARS })
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX })
    r.eth.world.receipts.set(PAYOUT_TX, paying(PAYOUT_TX, OUTPUT))
    r.eth.world.inputs.set(PAYOUT_TX, { input: hexToBytes(s.signed.txid), verified: true })
    arrange(r, s.signed.txid)
    expect((await s.step()).phase).toBe('confirming')
  })

  it('does not end a second deposit by the payout that ended the first', async () => {
    const r = channelRig()
    const claims = new Set<string>()
    const first = await sent(r, { to: DOLLARS, claims })
    r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX })
    r.eth.world.receipts.set(PAYOUT_TX, paying(PAYOUT_TX, OUTPUT))
    r.eth.world.inputs.set(PAYOUT_TX, { input: hexToBytes(first.signed.txid), verified: true })
    expect((await first.step()).phase).toBe('done')
    const again = deposit(r, { to: DOLLARS, claims })
    expect((await again.executor.advance(first.broadcast, r.signal)).phase).toBe('confirming')
  })

  it('asks the Crypto of the coin that is paid out whether the payee is one of its own, and signs nothing when it is not or nobody says', async () => {
    const start = async (destination: string, recipient?: CryptoMoney['recipient']): Promise<{ readonly error: LegError, readonly signs: number }> => {
      const r = channelRig()
      const leg = await r.confirm()
      const money = rigMoney(() => r.ports)
      const executor = r.executor({
        stepsOf: () => r.memory.steps(stepsKey(legKey(ROW.id, leg.leg), PAYEE)),
        money: (...asked) => { const found = money(...asked); return found === undefined || recipient === undefined ? found : { ...found, recipient } }
      })
      const error = await failure(executor.start(confirmedLeg({ leg: { ...leg.leg, to: BITCOIN_ASSET }, prepared: leg.prepared, destination, payer: PAYER }), r.signal))
      return { error, signs: r.eth.world.signs }
    }
    const refused = { error: { kind: 'refused', reason: 'the payee is not a Bitcoin address' }, signs: 0 }
    expect(await start(PAYEE)).toMatchObject(refused)
    expect(await start(BTC_PAYEE, async () => ({ ok: true, value: { ok: false } }))).toMatchObject(refused)
    expect(await start(BTC_PAYEE, async () => ({ ok: false, reason: 'unavailable' }))).toMatchObject({ error: { kind: 'unavailable' }, signs: 0 })
  })

  it('is done in Bitcoin when the named transaction has a confirmation', async () => {
    const r = channelRig()
    const leg = await r.confirm()
    const stepsOf: ChannelExecutorDeps['stepsOf'] = () => r.memory.steps(stepsKey(legKey(ROW.id, leg.leg), PAYEE))
    const executor = r.executor({ stepsOf })
    const bitcoinOut: ConfirmedLeg = confirmedLeg({ leg: { ...leg.leg, to: BITCOIN_ASSET }, prepared: leg.prepared, destination: BTC_PAYEE, payer: PAYER })
    const state = await executor.start(bitcoinOut, r.signal)
    expect(state.expected).toEqual({ kind: 'bitcoin', to: BTC_PAYEE, amount: OUTPUT.toString() })
    r.world.status = () => ({ state: 'sent', transaction: BTC_OUT_TX, delivered: OUTPUT.toString() })
    const mined = await executor.advance(state, r.signal)
    expect(mined.phase).toBe('confirming')
    r.btc.world.confirmations.set(BTC_OUT_TX, 0)
    expect((await executor.advance(mined, r.signal)).phase).toBe('confirming')
    // A proof is what an invoice is ended by: beside an address it is worth nothing.
    r.world.status = () => ({ state: 'sent', proof: PROOF })
    expect((await executor.advance(mined, r.signal)).phase).toBe('confirming')
    r.world.status = () => ({ state: 'sent', transaction: BTC_OUT_TX, delivered: OUTPUT.toString() })
    r.btc.world.confirmations.set(BTC_OUT_TX, 1)
    expect(await executor.advance(mined, r.signal)).toMatchObject({ phase: 'done', delivered: OUTPUT.toString() })
  })

  it('pays an invoice: kept by its payment hash, done only with a proof that is the preimage of that hash, and needs no light client', async () => {
    const r = channelRig({ receiptsProvable: false })
    const s = await sent(r, { to: LIGHTNING, destination: INVOICE })
    expect(s.signed.expected).toEqual({ kind: 'bitcoin', to: bytesToHex(HASH), amount: OUTPUT.toString() })
    r.world.status = () => ({ state: 'sent' })
    expect((await s.step()).phase).toBe('confirming')
    r.world.status = () => ({ state: 'sent', proof: 'ab'.repeat(32) })
    expect((await s.step()).phase).toBe('confirming')
    r.world.status = () => ({ state: 'sent', proof: PROOF })
    expect(await s.step()).toMatchObject({ phase: 'done', preimage: PROOF, delivered: OUTPUT.toString() })
  })

  it('refuses a token or Ether payout while no receipt can be proven', async () => {
    const r = channelRig({ receiptsProvable: false })
    const d = deposit(r)
    await failure(d.executor.start(d.input, r.signal))
    expect(r.btc.world.signs).toBe(0)
  })

  it('takes returned, failed and step from the facilitator', async () => {
    for (const [said, expected] of [['returned', 'refunded'], ['failed', 'failed'], ['step', 'refund-pending']] as const) {
      const r = channelRig()
      r.ports.btc.legKey = async () => KEY
      const s = await sent(r, KEYED)
      r.world.status = () => ({ state: said, words: 'Take your coins back' })
      const found = await s.step()
      expect(found.phase).toBe(expected)
      expect(found.delivered).toBeUndefined()
    }
  })

  it('waits, shown the page\'s words, when a step is asked for a leg that holds no key or no note to take one with, and still ends paid', async () => {
    for (const prepared of [{}, { keep: 'v1:abc' }, { key: KEYED.prepared.key }]) {
      const r = channelRig()
      r.ports.btc.legKey = async () => KEY
      const s = await sent(r, { prepared })
      r.world.status = () => ({ state: 'step', words: 'Take your coins back' })
      const waiting = await s.step()
      expect(waiting).toMatchObject({ phase: 'confirming', words: 'Take your coins back' })
      r.world.status = () => ({ state: 'sent', transaction: PAYOUT_TX, delivered: OUTPUT.toString() })
      r.eth.world.receipts.set(PAYOUT_TX, { receipt: { transactionHash: PAYOUT_TX, status: 1, blockNumber: 10, logs: [] }, verified: true })
      expect((await s.step(waiting)).phase).toBe('done')
    }
  })

  it('keeps the page\'s words of why a payment failed', async () => {
    const r = channelRig()
    const s = await sent(r)
    r.world.status = () => ({ state: 'waiting', words: 'Waiting for the swap' })
    const waiting = await s.step()
    r.world.status = () => ({ state: 'failed', words: 'The coins were spent another way.' })
    expect(await s.step(waiting)).toMatchObject({ phase: 'failed', words: 'The coins were spent another way.' })
    r.world.status = () => ({ state: 'failed' })
    expect((await s.step(waiting)).words).toBeUndefined()
  })

  it('keeps a leg whose step is due, sends nothing for it, and ends it when the coins come back', async () => {
    const r = channelRig()
    r.ports.btc.legKey = async () => KEY
    const s = await sent(r, KEYED)
    r.world.status = () => ({ state: 'step', words: 'Take your coins back' })
    const due = await s.step()
    expect(due.words).toBe('Take your coins back')
    const attempts = r.btc.world.attempts.length
    r.world.status = () => ({ state: 'waiting' })
    expect(await s.step(due)).toBe(due)
    expect(r.btc.world.attempts).toHaveLength(attempts)
    const signedStep: LegState = { ...due, step: { hex: '00', txid: '11'.repeat(32), ends: 'returned' } }
    const asked = s.statuses.length
    expect(await s.step(signedStep)).toBe(signedStep)
    expect(s.statuses).toHaveLength(asked)
    r.world.status = () => ({ state: 'returned' })
    const back = await s.step(due)
    expect(back.phase).toBe('refunded')
    expect(await s.step(back)).toBe(back)
  })

  it('signs within the cap the quote stated for a signature, and refuses one that needs more', async () => {
    const r = channelRig()
    const leg = await r.confirm()
    const memo = r.memory.steps(stepsKey(legKey(ROW.id, leg.leg), PAYEE)) as StepsMemo
    const capped = (gas: number) => r.executor({ stepsOf: () => ({ ...memo, gas: [gas] }) })
    const gases: number[] = []
    const sign = r.ports.sign.ethereum
    r.ports.sign.ethereum = async (transaction, payer, signal) => { gases.push(transaction.gas); return await sign(transaction, payer, signal) }
    r.eth.world.gas = 100_000
    await capped(100_000).start(leg, r.signal)
    expect(gases).toEqual([100_000])
    expect((await failure(capped(99_999).start(leg, r.signal))).reason).toMatch(/more gas/)
  })
})
