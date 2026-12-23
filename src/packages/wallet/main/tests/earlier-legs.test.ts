// The direct transfers an earlier version kept, one file for each phase as its runner wrote them (`recorded/`), carried to the wallet's own payment declaration.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { carryPayment } from '../../../../main/payments/carried-legs.js'
import type { LegCarry } from '../../../../main/payments/carried-legs.js'
import { readFile } from '../../../../main/payments/in-progress-model.js'
import { IN_PROGRESS_FILE, openInProgressStore } from '../../../../main/payments/in-progress-store.js'
import { paymentCarriesOf, rowCarriesOf } from '../../../../main/preinstalled/listed.js'
import { DIRECT_TRANSFER_PAYMENT_CARRY, EARLIER_PAYMENT_ID } from '../earlier-legs.js'
import { chainNamesOf } from '../held-names.js'
import { WALLET_PACKET } from '../index.js'

type Json = Record<string, any>
const NEW_ID = 'https://wallet.orivon.eth#transfer'
const KNOWN = new Set(['direct-transfer', 'facilitator-channel'])
const PHASES = [
  'eth-signed-not-sent', 'eth-sent', 'eth-let-go', 'eth-failed', 'usdc-signed-not-sent', 'usdc-sent', 'sepolia-signed-not-sent', 'sepolia-sent',
  'btc-signed-not-sent', 'btc-sent', 'btc-confirming', 'btc-may-arrive'
]
const UNSIGNED = ['eth-awaiting-signature', 'usdc-awaiting-signature', 'sepolia-awaiting-signature', 'btc-awaiting-signature']

const textOf = (name: string): string => readFileSync(fileURLToPath(new URL(`./recorded/payments-${name}.json`, import.meta.url)), 'utf8')
const paymentOf = (name: string): Json => (JSON.parse(textOf(name)) as { payments: Json[] }).payments[0] as Json
const legOf = (name: string): Json => paymentOf(name)['legs'][0] as Json

const PACKET = { ...WALLET_PACKET, carries: [DIRECT_TRANSFER_PAYMENT_CARRY] }
const CARRIES: readonly LegCarry[] = paymentCarriesOf([PACKET])
const carried = (payment: Json): Json => carryPayment(payment, CARRIES, () => undefined, () => true, () => {}).value as Json
const carry = (leg: Json): Json | 'wait' => DIRECT_TRANSFER_PAYMENT_CARRY.leg(structuredClone(leg), undefined)

describe('the direct transfers of an earlier version', () => {
  it('goes to the row of the wallet package: its payments, the person\'s choice for it and the rules that name it', () => {
    expect(CARRIES).toMatchObject([{ payment: EARLIER_PAYMENT_ID, to: NEW_ID }])
    expect(rowCarriesOf([PACKET])).toContainEqual({ from: EARLIER_PAYMENT_ID, entry: EARLIER_PAYMENT_ID, to: NEW_ID })
  })

  it.each(PHASES)('keeps the bytes, the id, the times and the phase of a transfer recorded %s, under the names that name no chain', (name) => {
    const before = legOf(name)
    const after = carried(paymentOf(name))['legs'][0] as Json
    const { network, chainId, nonce, expected, executor: _was, ...same } = before['held'] as Json
    const { code, place, move, executor, ...kept } = after['held'] as Json
    expect(kept).toStrictEqual(same)
    expect(executor).toBe('facilitator-channel')
    expect(chainNamesOf(after['held'])).toEqual({ network, ...(chainId === undefined ? {} : { chainId, nonce }) })
    expect(code).toBe(network === 'bitcoin' ? 'BTC_0_1' : 'ETH_0_1')
    expect(place).toEqual(chainId === undefined ? undefined : { key: `eip155:${String(chainId)}`, at: nonce })
    expect(move).toEqual({ kind: 'transfer', asset: before['leg'].from.asset, to: expected.to, amount: expected.amount })
    expect(after['leg']).toEqual({ ...before['leg'], facilitator: NEW_ID, provider: 'https://wallet.orivon.eth' })
    expect({ ...after, leg: before['leg'], held: before['held'] }).toEqual(before)
  })

  it.each(UNSIGNED)('has a transfer recorded %s, which signed nothing, quoted again', (name) => {
    const after = carried(paymentOf(name))['legs'][0] as Json
    expect(after).not.toHaveProperty('prepared')
    expect(after).not.toHaveProperty('held')
    expect(after['state']).toBe('quoted')
    expect(after['leg']['facilitator']).toBe(NEW_ID)
  })

  it('leaves the leg of another service, with its allowance in no block, as it is', () => {
    const leg = legOf('channel-allowance-pending')
    expect(leg['pending']).toBeDefined()
    expect(DIRECT_TRANSFER_PAYMENT_CARRY.leg(leg, undefined)).toBe(leg)
  })

  it.each<[string, string, (leg: Json) => void]>([
    ['moves another token', 'usdc-sent', (leg) => { leg['held'].expected.token = `0x${'11'.repeat(20)}` }],
    ['moves Ether on a leg of a token', 'usdc-sent', (leg) => { leg['held'].expected.kind = 'ether' }],
    ['is of another chain than the asset', 'eth-sent', (leg) => { leg['held'].chainId = 11155111 }],
    ['names senders', 'usdc-sent', (leg) => { leg['held'].expected.senders = [`0x${'11'.repeat(20)}`] }],
    ['has no number on Ethereum', 'eth-sent', (leg) => { delete leg['held'].nonce }],
    ['has a chain on Bitcoin', 'btc-sent', (leg) => { leg['held'].chainId = 1 }],
    ['is of another executor', 'eth-sent', (leg) => { leg['held'].executor = 'facilitator-channel' }]
  ])('waits on a record that %s', (_case, name, spoil) => {
    const leg = legOf(name)
    spoil(leg)
    expect(carry(leg)).toBe('wait')
  })

  it.each<[string, (held: Json) => void]>([
    ['other bytes', (held) => { held['signedHex'] = '02ff' }],
    ['another id', (held) => { held['txid'] = `0x${'00'.repeat(32)}` }],
    ['another number', (held) => { held['place'].at += 1 }],
    ['another chain', (held) => { held['place'].key = 'eip155:10' }],
    ['another coin', (held) => { held['code'] = 'BTC_0_1'; delete held['place'] }],
    ['its old number beside the new', (held) => { held['nonce'] = 5 }],
    ['another time of signing', (held) => { held['signedAt'] += 1 }],
    ['no time of a send', (held) => { delete held['broadcastAt'] }],
    ['another phase', (held) => { held['phase'] = 'signed' }],
    ['another payee', (held) => { held['move'].to = `0x${'33'.repeat(20)}` }],
    ['another amount', (held) => { held['move'].amount = '1' }],
    ['another asset', (held) => { held['move'].asset = 'DAI' }]
  ])('is refused by the browser when what comes back has %s', (_case, spoil) => {
    const lying: LegCarry = {
      ...CARRIES[0] as LegCarry,
      leg: (leg) => {
        const out = structuredClone(carry(leg as Json)) as Json
        spoil(out['held'])
        return out
      }
    }
    const payment = paymentOf('eth-sent')
    const logs: string[] = []
    expect(carryPayment(payment, [lying], () => undefined, () => true, (line) => { logs.push(line) }).value).toBe(payment)
    expect(logs).toHaveLength(1)
  })

  it('is refused by the browser when a carry writes other names and does not say what they stood for', () => {
    const silent: LegCarry = { ...CARRIES[0] as LegCarry, earlier: () => undefined }
    const untold: LegCarry = { ...CARRIES[0] as LegCarry, earlier: undefined } as unknown as LegCarry
    const payment = paymentOf('eth-sent')
    for (const carry of [silent, untold]) expect(carryPayment(payment, [carry], () => undefined, () => true, () => {}).value).toBe(payment)
  })

  it.each(PHASES)('is taken up whole by the browser once carried, and written back under the names that name no chain (%s)', (name) => {
    const userData = mkdtempSync(join(tmpdir(), 'orivon-transfer-carry-'))
    const dir = join(userData, 'payments')
    mkdirSync(dir)
    writeFileSync(join(dir, IN_PROGRESS_FILE), textOf(name))
    const store = openInProgressStore({ dir, knownExecutors: KNOWN, carries: CARRIES, log: () => {} })
    const before = legOf(name)['held'] as Json
    expect(store.kept()).toBe(0)
    expect(store.loaded.payments).toHaveLength(1)
    expect(store.loaded.payments[0]?.legs[0]).toMatchObject({ leg: { facilitator: NEW_ID }, held: { ...before, executor: 'facilitator-channel' } })
    store.write(store.loaded.payments)
    expect(JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))).toEqual({ version: 1, payments: [carried(paymentOf(name))] })
  })

  it('keeps the leg of another service, with its allowance in no block, as written', () => {
    const text = textOf('channel-allowance-pending')
    const userData = mkdtempSync(join(tmpdir(), 'orivon-transfer-carry-'))
    const dir = join(userData, 'payments')
    mkdirSync(dir)
    writeFileSync(join(dir, IN_PROGRESS_FILE), text)
    const store = openInProgressStore({ dir, knownExecutors: KNOWN, carries: CARRIES, log: () => {} })
    expect(store.loaded.payments).toEqual(readFile(text, KNOWN).payments)
    expect(store.loaded.payments).toHaveLength(1)
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe(text)
  })

  it.each(PHASES)('is left alone and counted as unread by a browser that does not know its coin (%s)', (name) => {
    const payment = carried(paymentOf(name))
    payment['legs'][0]['held']['code'] = 'NEW_0_1'
    const text = JSON.stringify({ version: 1, payments: [payment] })
    const read = readFile(text, KNOWN)
    expect(read.payments).toEqual([])
    const userData = mkdtempSync(join(tmpdir(), 'orivon-transfer-older-'))
    const dir = join(userData, 'payments')
    mkdirSync(dir)
    writeFileSync(join(dir, IN_PROGRESS_FILE), text)
    const store = openInProgressStore({ dir, knownExecutors: KNOWN, log: () => {} })
    expect([store.loaded.payments.length, store.kept()]).toEqual([0, 1])
    store.write([])
    expect(JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8'))).toEqual(JSON.parse(text))
  })
})
