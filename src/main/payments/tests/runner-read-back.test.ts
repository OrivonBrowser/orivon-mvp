// A payment signed before a restart is sent after it. The browser puts on a network only bytes it knows were signed here, and what it knew died with the launch before: the runner tells it of every
// signed transaction the payments file holds, whatever service the leg is of and in either spelling, before any leg takes a step.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bytesToHex } from '@noble/hashes/utils.js'
import { ethereumAsset } from '../../../payments/assets.js'
import { NO_RULES } from '../../../payments/rules.js'
import { directExecutor, TRANSFER_ID } from '../../../packages/wallet/transfer/tests/transfer-facilitator.js'
import { createBroadcastSigned } from '../../wallet/broadcast-signed.js'
import { createSignedBytes } from '../../wallet/signed-bytes.js'
import type { SendSigned } from '../executors/chain-port.js'
import { ask, PAYEE, PAYER, rig } from '../executors/tests/rig.js'
import type { StoredPayment } from '../in-progress-model.js'
import { IN_PROGRESS_FILE } from '../in-progress-store.js'
import { tellExecutors } from '../runner-adopt.js'
import type { ReadBack } from '../runner-adopt.js'
import { confirmedPayment, createPaymentRunner } from '../runner.js'
import type { PaymentRunner } from '../runner.js'

const ETH = ethereumAsset('mainnet', 'ETH')
const SEND = { code: 'ETH_0_1', node: 'ETH_NET_0_1', fn: 'sendRawTransaction', takes: 'bytes' } as const

function launch (r: ReturnType<typeof rig>, dir: string, send: SendSigned, readBack: ReadBack | undefined): PaymentRunner {
  const executor = directExecutor({ now: () => r.clock.now, monotonic: () => r.clock.now, testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ({ eth: r.eth.port, btc: r.btc.port, sign: { ...r.eth.sign, ...r.btc.sign } }), send })
  let ticks = 0
  const runner: PaymentRunner = createPaymentRunner({
    dir, privateSession: false, executorFor: (id) => id === TRANSFER_ID ? executor : undefined, knownExecutors: new Set([executor.id]), facilitatorFor: () => undefined, rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }), tabIsLive: () => true, now: () => r.clock.now,
    delay: async () => { ticks += 1; if (ticks > 2) runner.stop(); await Promise.resolve() }, log: () => {}, ...(readBack === undefined ? {} : { readBack })
  })
  return runner
}

/** The transactions the browser put on the network at a launch over a payment that was signed at the launch before and never sent. */
async function sentAfterRestart (told: boolean): Promise<{ readonly sent: string[], readonly held: string, readonly signs: number }> {
  const r = rig()
  const dir = mkdtempSync(join(tmpdir(), 'orivon-read-back-'))
  const confirmed = await r.confirm(ask(ETH, 10n ** 17n), PAYEE)
  const first = launch(r, dir, async () => 'unsent', undefined)
  first.begin(confirmedPayment({ payer: PAYER, legs: [confirmed.leg], details: [{ destination: PAYEE }], first: confirmed.prepared, unit: { symbol: 'ETH', decimals: 18 }, amount: '0.1', waived: [] }))
  await first.settled()
  const held = (JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')) as { payments: { legs: { held: { phase: string, signedHex: string } }[] }[] }).payments[0]?.legs[0]?.held
  expect(held?.phase).toBe('signed')

  const sent: string[] = []
  const signed = createSignedBytes()
  const broadcast = createBroadcastSigned({
    signed, sends: () => [SEND],
    callInternal: (async (_who: unknown, _code: unknown, _fn: unknown, args: readonly unknown[], options: { readonly onWork?: (work: Promise<unknown>) => void }) => { options.onWork?.(Promise.resolve()); sent.push(bytesToHex(args[0] as Uint8Array)); return 'id' }) as never
  })
  const second = launch(r, dir, async ({ payer, ...transaction }, signal) => await broadcast({ ...transaction, origin: payer, signal }), told ? signed.readBack : undefined)
  second.resume()
  await second.settled()
  return { sent, held: held?.signedHex ?? '', signs: r.eth.world.signs }
}

describe('a payment signed at the launch before and not sent', () => {
  it('is sent after the restart, the same bytes, and is not signed again', async () => {
    const { sent, held, signs } = await sentAfterRestart(true)
    expect(sent[0]).toBe(held)
    expect(new Set(sent)).toEqual(new Set([held]))
    expect(signs).toBe(1)
  })

  it('would never leave if the browser were not told of its bytes', async () => {
    expect((await sentAfterRestart(false)).sent).toEqual([])
  })

  it('is told of first, for a service nobody knows and in either spelling, with the later step a leg holds and a transaction one sent ahead of its own', () => {
    const order: unknown[] = []
    const leg = (held: object): object => ({ leg: { facilitator: 'https://gone.example#pay' }, held })
    const payments = [{ id: 'a', payer: PAYER.origin, legs: [
      leg({ network: 'bitcoin', signedHex: 'aa', payout: 'x:0', step: { hex: 'bb', txid: 'b', ends: 'sent' } }), leg({ network: 'ethereum', chainId: 1, nonce: 3, signedHex: 'cc' }), leg({ network: 'ethereum', code: 'ETH_0_1', signedHex: 'dd' }), { leg: { facilitator: 'x' } },
      { leg: { facilitator: 'x', from: { code: 'ETH_0_1', asset: 'DAI' } }, sent: 'step', pending: { chainId: 1, from: '0x1', nonce: 3, txid: '0x2', sentAt: 1, signedHex: 'ee' } }
    ] }] as unknown as StoredPayment[]
    tellExecutors(payments, () => { order.push('executor'); return undefined }, () => {}, undefined, (code, raw) => { order.push([code, raw]) })
    expect(order).toEqual([['BTC_0_1', 'aa'], ['BTC_0_1', 'bb'], ['ETH_0_1', 'cc'], ['ETH_0_1', 'dd'], ['ETH_0_1', 'ee'], 'executor', 'executor'])
  })
})
