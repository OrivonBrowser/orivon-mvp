// The recorded transfers of an earlier version, carried, read back equal, and followed to their end by the executor of an installed facilitator: nothing is ever signed again.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { carryPayment } from '../../../../main/payments/carried-legs.js'
import type { LegState } from '../../../../main/payments/executors/executor.js'
import { receiptOf, rig, USDC } from '../../../../main/payments/executors/tests/rig.js'
import { transferExecutor } from '../../../../main/payments/executors/tests/transfer-rig.js'
import { readPayment } from '../../../../main/payments/in-progress-model.js'
import { paymentCarriesOf } from '../../../../main/preinstalled/listed.js'
import { WALLET_PACKET } from '../index.js'

const ID = 'https://wallet.orivon.eth#transfer'
const KNOWN = new Set(['facilitator-channel'])
const CARRIES = paymentCarriesOf([WALLET_PACKET])

/** The record as the store takes it up: kept only when it reads back equal to what is written. */
function takenUp (name: string): LegState {
  const { payments } = JSON.parse(readFileSync(fileURLToPath(new URL(`./recorded/payments-${name}.json`, import.meta.url)), 'utf8')) as { payments: unknown[] }
  const { value } = carryPayment(payments[0], CARRIES, () => undefined, (payment) => readPayment(payment, KNOWN) !== undefined, () => {})
  const held = readPayment(value, KNOWN)?.legs[0]?.held
  if (held === undefined) throw new Error(`${name} was not taken up`)
  return held
}

describe('a carried transfer', () => {
  it.each(['eth-signed-not-sent', 'eth-sent', 'eth-let-go', 'usdc-signed-not-sent', 'usdc-sent', 'sepolia-signed-not-sent', 'sepolia-sent'])('recorded %s is followed to its end with the bytes it was signed with', async (name) => {
    const r = rig()
    r.settings.testNetworks = true
    const asked: string[] = []
    const executor = transferExecutor(r, ID, asked)
    const held = takenUp(name)
    executor.adopt(held)
    const waiting = await executor.advance(held, r.signal)
    expect(waiting).toMatchObject({ phase: 'broadcast', txid: held.txid, signedHex: held.signedHex, nonce: held.nonce })
    const { token, to, amount } = held.expected
    r.eth.world.receipts.set(held.txid, { receipt: receiptOf(held.txid, 1, token === undefined ? undefined : { token, to, amount: BigInt(amount) }), verified: true })
    expect(await executor.advance(waiting, r.signal)).toMatchObject({ phase: 'done', delivered: amount })
    if (name.startsWith('usdc')) expect(token).toBe(USDC)
    expect(r.eth.world.sent.every((raw) => Buffer.from(raw).toString('hex') === held.signedHex)).toBe(true)
    expect(r.eth.world.signs).toBe(0)
    expect(asked).toEqual([])
  })

  it('recorded eth-failed stays failed, and nothing is signed or asked for it', async () => {
    const r = rig()
    const asked: string[] = []
    const executor = transferExecutor(r, ID, asked)
    const held = takenUp('eth-failed')
    executor.adopt(held)
    const after = await executor.watch?.(held, r.signal) ?? held
    expect(after).toMatchObject({ phase: 'failed', txid: held.txid, signedHex: held.signedHex, nonce: held.nonce })
    expect([r.eth.world.signs, r.eth.world.sent.length, asked.length]).toEqual([0, 0, 0])
  })

  it.each(['btc-signed-not-sent', 'btc-sent', 'btc-confirming', 'btc-may-arrive'])('recorded %s goes on under its id and is never signed again', async (name) => {
    const r = rig()
    const asked: string[] = []
    const executor = transferExecutor(r, ID, asked)
    const held = takenUp(name)
    executor.adopt(held)
    const next = held.phase === 'failed' ? await executor.watch?.(held, r.signal) : await executor.advance(held, r.signal)
    expect(next).toMatchObject({ txid: held.txid, signedHex: held.signedHex, move: held.move })
    expect(next?.phase).not.toBe('done')
    expect(r.btc.world.signs).toBe(0)
    expect(asked).toEqual([])
  })
})
