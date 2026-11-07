// The payment `window.webln.sendPayment` asks for, planned and shown by the payment sheet over the built-in Boltz leg: the ask compat-webln.ts
// builds has a route only because the Boltz source lists Lightning among its assets, the row is the one Boltz leg, and the receipt of
// a payment that ended is the preimage the runner read, never the lockup's transaction id.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import type { BoltzClient } from '../../../payments/clients/boltz.js'
import { BITCOIN, createBoltzFacilitator, LIGHTNING } from '../../../payments/facilitators/boltz.js'
import { validInvoice } from '../../../payments/lightning/tests/invoice-builder.js'
import { BITCOIN_ASSET } from '../../../payments/assets.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { Confirmation, PaymentHold } from '../../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmAnswer, ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import type { PaymentBody, PaymentControl } from '../../shell/confirm-sheet/payment-body.js'
import { createPaymentSheet } from '../ask-payment.js'
import type { AskPaymentDeps } from '../ask-payment.js'
import { boltzSource } from '../boltz-source.js'
import { createWeblnCompat } from '../compat-webln.js'
import type { PayOffer } from '../pay-offer.js'
import type { PaymentSheetInput } from '../pay-sheet.js'
import type { PlanServices } from '../payment-plan.js'
import type { BeginResult, ConfirmedPayment, PaymentRunner } from '../runner.js'
import type { PayRequests } from '../pay-request.js'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'

const NOW = 1_800_000_000_000
const SITE = 'https://shop.example'
const PREIMAGE = new Uint8Array(32).fill(0xab)
const PREIMAGE_HEX = bytesToHex(PREIMAGE)
const LOCKUP = 'c'.repeat(64)
const TAB = { id: 7 }
const INVOICE = validInvoice({ hash: sha256(PREIMAGE), amountSats: 2100, timestamp: NOW / 1000, expirySeconds: 3600 })

const service = {
  pairs: async () => ({ hash: 'cd'.repeat(32), minimalSats: 1000, maximalSats: 25_000_000, feeMilliPercent: 100, minerFeeSats: 462 })
} as unknown as BoltzClient

/** The ask compat-webln.ts hands the gate, taken from the call it makes. */
async function askOf (): Promise<{ offer: PayOffer, ask: PaymentSheetInput['ask'] }> {
  let seen: { offer: PayOffer, ask: PaymentSheetInput['ask'] } | undefined
  const handler = createWeblnCompat({
    requests: { beginInternal: async (call: Parameters<PayRequests['beginInternal']>[0]) => { seen = { offer: call.offer, ask: call.ask }; return { id: 'pay_1' } }, status: async () => ({ status: 'asking' }) } as unknown as Pick<PayRequests, 'beginInternal' | 'status'>,
    now: () => NOW,
    network: 'mainnet'
  })
  const tools = { abandoned: new AbortController().signal, caller: { window: () => undefined, stillOn: () => true, id: TAB }, payGrant: async () => ({ signal: new AbortController().signal, release: () => {} }) } as unknown as CompatTools
  await handler(SITE, { method: 'sendPayment', params: { invoice: INVOICE } }, tools)
  if (seen === undefined) throw new Error('the handler built no ask')
  return seen
}

interface Opened { readonly spec: ConfirmSpec, readonly payment: PaymentControl, readonly answer: (answer: ConfirmAnswer) => void }

function setup (over: { preimage?: string | undefined, holdings?: bigint } = {}) {
  const real = createBoltzFacilitator({ service, network: 'mainnet', now: () => NOW, tipHeight: async () => 850_000, refundKeys: { reserve: async () => ({ index: 0, publicKey: new Uint8Array(33) }) }, swaps: { save: async () => {} } })
  // The quote is the real one; the swap itself is made at Pay, which the Boltz facilitator's own tests cover.
  const facilitator = { ...real, prepare: async (leg: Parameters<typeof real.prepare>[0]) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: 'bc1pswapaddress' }) }
  const supported = boltzSource({ now: () => NOW, network: 'mainnet', swaps: {} as never, portsFor: {} as never, clientFor: () => service }).assets()
  const plan: PlanServices = {
    facilitators: () => [facilitator],
    supportedAssets: () => supported,
    holdings: async () => [{ asset: BITCOIN_ASSET, balance: over.holdings ?? 1_000_000n }],
    rules: () => ({ rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount === 0n ? 0n : undefined }) }),
    scores: { rate: async (routes) => routes },
    now: () => NOW,
    codeAt: async () => null
  }
  const opens: Opened[] = []
  const begun: ConfirmedPayment[] = []
  const runner = {
    begin: (payment: ConfirmedPayment): BeginResult => {
      begun.push(payment)
      return { ok: true, id: 'pay-1', outcome: Promise.resolve('paid'), txid: Promise.resolve(LOCKUP), preimage: Promise.resolve(over.preimage) }
    },
    view: () => ({ items: [{ id: 'pay-1', status: 'done', legs: [{ icon: 'done' }] }] }),
    onChange: () => () => {}
  } as unknown as PaymentRunner
  const deps: AskPaymentDeps = {
    plan: () => plan,
    runner: () => runner,
    shell: {
      findTab: () => ({ window: {} as never, tabId: 'a', sender: 7 }),
      open: (_window, _tab, spec, opened) => {
        let resolve: (answer: ConfirmAnswer) => void = () => {}
        const answer = new Promise<ConfirmAnswer>((done) => { resolve = done })
        opens.push({ spec, payment: opened.payment as PaymentControl, answer: (value) => { resolve(value) } })
        return { answer, failed: async () => {}, finish: () => {} } satisfies Confirmation
      },
      hold: () => ({ release: () => {}, navigated: () => false }) satisfies PaymentHold,
      stillOn: () => true
    },
    ownAddress: async () => 'bc1qown',
    pending: () => [],
    siteScore: async () => ({ level: 4 }),
    facilitatorName: (id) => id === 'builtin:boltz-swap' ? 'Boltz (built in)' : id,
    account: async () => 'Main account',
    log: () => {}
  }
  const sheet = createPaymentSheet(deps)
  const until = async (done: () => boolean): Promise<void> => { for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 2)) }
  const bodyOf = (): PaymentBody => (opens[0] as Opened).payment.frame().body
  return { sheet, opens, begun, until, bodyOf }
}

describe('the sheet for a WebLN payment', () => {
  it('lists the Boltz leg as the way to pay the invoice, with the invoice\'s own amount and nothing the invoice said', async () => {
    const { offer, ask } = await askOf()
    const made = setup()
    const result = made.sheet.show({ origin: SITE, tab: TAB, offer, ask, unprotected: false, signal: new AbortController().signal })
    await made.until(() => made.opens.length > 0)
    const body = made.bodyOf()
    expect(made.opens[0]?.spec).toMatchObject({ asker: { kind: 'site', origin: SITE }, verb: 'pay 2,100 sats (Lightning)', code: 'PAY_0_1' })
    expect(body.amount).toBe('0.00002100 BTC')
    expect(body.routes).toHaveLength(1)
    expect(body.routes[0]).toMatchObject({ account: 'Main account', toFull: INVOICE, broken: undefined })
    expect(body.routes[0]?.path).toBe('BTC (Bitcoin) -> BTC (Boltz (built in))')
    expect(JSON.stringify(made.opens[0]?.spec)).not.toContain('a test payment')
    made.opens[0]?.answer('reject')
    await expect(result).resolves.toEqual({ kind: 'closed' })
  })

  it('hands the runner a Lightning leg to the invoice and ends with the preimage as the receipt', async () => {
    const { offer, ask } = await askOf()
    const made = setup({ preimage: PREIMAGE_HEX })
    const result = made.sheet.show({ origin: SITE, tab: TAB, offer, ask, unprotected: false, signal: new AbortController().signal })
    await made.until(() => made.opens.length > 0)
    ;(made.opens[0] as Opened).payment.pay(made.bodyOf().routes[0]?.id as string)
    made.opens[0]?.answer('confirm')
    const shown = await result
    expect(made.begun).toHaveLength(1)
    expect(made.begun[0]?.legs.map((leg) => [leg.from, leg.to])).toEqual([[BITCOIN, LIGHTNING]])
    expect(made.begun[0]?.details).toEqual([{ destination: INVOICE }])
    expect(made.begun[0]?.amount).toBe('0.00002100')
    if (shown.kind !== 'confirmed') throw new Error('not confirmed')
    await expect(shown.completion).resolves.toEqual({ kind: 'paid', receipt: { accepted: 0, preimage: PREIMAGE_HEX } })
  })

  it('ends as a failed payment when the leg ended paid without a preimage, whatever transaction it shows', async () => {
    const { offer, ask } = await askOf()
    const made = setup({ preimage: undefined })
    const result = made.sheet.show({ origin: SITE, tab: TAB, offer, ask, unprotected: false, signal: new AbortController().signal })
    await made.until(() => made.opens.length > 0)
    ;(made.opens[0] as Opened).payment.pay(made.bodyOf().routes[0]?.id as string)
    made.opens[0]?.answer('confirm')
    const shown = await result
    if (shown.kind !== 'confirmed') throw new Error('not confirmed')
    await expect(shown.completion).resolves.toEqual({ kind: 'failed' })
  })

  it('carries the invoice\'s own expiry as the offer\'s deadline, and lists no way to pay one that lapses inside a route\'s expected duration', async () => {
    const { offer, ask } = await askOf()
    expect(offer.deadlineAt).toBe(NOW + 3_600_000)
    const made = setup()
    const result = made.sheet.show({ origin: SITE, tab: TAB, offer: { ...offer, deadlineAt: NOW + 60_000 }, ask, unprotected: false, signal: new AbortController().signal })
    await made.until(() => made.opens.length > 0)
    expect(made.bodyOf().routes).toEqual([])
    made.opens[0]?.answer('reject')
    await result
  })

  it('has no row when the person holds no bitcoin', async () => {
    const { offer, ask } = await askOf()
    const made = setup({ holdings: 0n })
    const result = made.sheet.show({ origin: SITE, tab: TAB, offer, ask, unprotected: false, signal: new AbortController().signal })
    await made.until(() => made.opens.length > 0)
    expect(made.bodyOf().routes).toEqual([])
    made.opens[0]?.answer('reject')
    await result
  })
})
