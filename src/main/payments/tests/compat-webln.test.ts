import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it, vi } from 'vitest'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import type { PayGrant, PayStatusAnswer } from '../../../broker/transport/pay-host.js'
import { LIGHTNING } from '../../../payments/facilitators/boltz.js'
import { buildInvoice, descriptionField, expiryField, hashField, payeeField, paymentHashField, secretField, TEST_PAYEE, validInvoice } from '../../../payments/lightning/tests/invoice-builder.js'
import { fail } from '../../../broker/errors.js'
import { BUSY_WORDS, checkInvoice, createWeblnCompat, DENIED_WORDS, NOT_SUPPORTED_WORDS, UNREACHABLE_WORDS } from '../compat-webln.js'
import { MAX_RECORDS_PER_ORIGIN } from '../pay-records.js'
import { createPayRequests } from '../pay-request.js'
import type { PayRequests } from '../pay-request.js'
import type { PaymentSheetResult } from '../pay-sheet.js'

const SITE = 'https://shop.example'
const NOW = 1_800_000_000_000
const PREIMAGE = new Uint8Array(32).fill(0xab)
const HASH = sha256(PREIMAGE)
const PREIMAGE_HEX = bytesToHex(PREIMAGE)
const OTHER_KEY = new Uint8Array(32).fill(9)
const SECONDS = NOW / 1000

const invoice = (over: { sats?: number, timestamp?: number, expirySeconds?: number, hrp?: string, hash?: Uint8Array } = {}): string =>
  validInvoice({ hash: over.hash ?? HASH, amountSats: over.sats ?? 2100, timestamp: over.timestamp ?? SECONDS, expirySeconds: over.expirySeconds ?? 3600, ...(over.hrp === undefined ? {} : { hrp: over.hrp }) })

describe('the invoice checks', () => {
  const ok = invoice()

  it('reads a mainnet invoice with an amount and time to spare as whole satoshis and the payment hash', () => {
    const checked = checkInvoice(ok, NOW, 'mainnet')
    expect(checked).toMatchObject({ ok: true, sats: 2100n })
    expect(checked.ok && bytesToHex(checked.paymentHash)).toBe(bytesToHex(HASH))
  })

  const refused: Array<[string, string, RegExp]> = [
    ['expired', invoice({ timestamp: SECONDS - 7200 }), /expired/],
    ['lapsing before a lockup could confirm', invoice({ expirySeconds: 600 }), /before .*confirm/],
    ['lapsing exactly when the allowance ends', invoice({ expirySeconds: 1800 }), /before .*confirm/],
    ['amountless', buildInvoice({ hrp: 'lnbc', timestamp: SECONDS, fields: [paymentHashField(HASH), secretField(), descriptionField('x'), expiryField(3600)] }), /no amount/],
    ['another network (testnet)', invoice({ hrp: 'lntb2100n' }), /another network/],
    ['another network (signet)', invoice({ hrp: 'lntbs2100n' }), /another network/],
    ['a regtest invoice outside the test seam', invoice({ hrp: 'lnbcrt21u' }), /another network/],
    ['a part of a satoshi', invoice({ hrp: 'lnbc2101n' }), /part of a satoshi/],
    ['more than all the bitcoin there will be', invoice({ hrp: 'lnbc22000000' }), /more bitcoin than exists/],
    ['a signature that does not verify', buildInvoice({ hrp: 'lnbc21u', timestamp: SECONDS, key: OTHER_KEY, fields: [paymentHashField(HASH), secretField(), descriptionField('x'), payeeField(TEST_PAYEE)] }), /signature/],
    ['no payment hash', buildInvoice({ hrp: 'lnbc21u', timestamp: SECONDS, fields: [secretField(), descriptionField('x')] }), /payment hash/],
    ['no payment secret', buildInvoice({ hrp: 'lnbc21u', timestamp: SECONDS, fields: [paymentHashField(HASH), descriptionField('x')] }), /payment secret/],
    ['a description and a description hash together', buildInvoice({ hrp: 'lnbc21u', timestamp: SECONDS, fields: [paymentHashField(HASH), secretField(), descriptionField('x'), hashField(23, HASH)] }), /not a valid/],
    ['text that is no invoice', 'lnbc1 hello', /not a valid/],
    ['an over-long string', `lnbc21u1${'q'.repeat(5000)}`, /not a valid/]
  ]
  it.each(refused)('refuses %s with words that say why', (_name, text, words) => {
    const checked = checkInvoice(text, NOW, 'mainnet')
    expect(checked.ok).toBe(false)
    expect(checked.ok ? '' : checked.message).toMatch(words)
  })

  it('takes a regtest invoice only where the Boltz node is a test build\'s', () => {
    const regtest = invoice({ hrp: 'lnbcrt21u' })
    expect(checkInvoice(regtest, NOW, 'regtest')).toMatchObject({ ok: true, sats: 2100n })
    expect(checkInvoice(ok, NOW, 'regtest')).toMatchObject({ ok: false })
  })

  it('takes an invoice that outlasts the lockup allowance by a second, and not one that lapses on it', () => {
    expect(checkInvoice(invoice({ expirySeconds: 1801 }), NOW, 'mainnet').ok).toBe(true)
    expect(checkInvoice(invoice({ expirySeconds: 1800 }), NOW, 'mainnet').ok).toBe(false)
  })

  it('never says anything the invoice\'s own description said', () => {
    const wordy = buildInvoice({ hrp: 'lnbc21u', timestamp: SECONDS - 7200, fields: [paymentHashField(HASH), secretField(), descriptionField('SECRET-DESCRIPTION-SAYS-PAY-ME'), expiryField(3600)] })
    const checked = checkInvoice(wordy, NOW, 'mainnet')
    expect(JSON.stringify(checked)).not.toContain('SECRET-DESCRIPTION')
  })
})

interface Begun { readonly origin: string, readonly sender: unknown, readonly offer: unknown, readonly ask: unknown, readonly grant: () => Promise<PayGrant> }

function setup (over: { begin?: () => Promise<{ id: string }>, answers?: PayStatusAnswer[], network?: 'mainnet' | 'regtest' } = {}) {
  const tab = { name: 'tab' }
  const begun: Begun[] = []
  const statusCalls: Array<{ origin: string, id: string, since?: string }> = []
  const answers = [...(over.answers ?? [])]
  const requests = {
    beginInternal: vi.fn(async (call: Begun) => { begun.push(call); return await (over.begin ?? (async () => ({ id: 'pay_1' })))() }),
    status: vi.fn(async (call: { origin: string, id: string, since?: string }) => { statusCalls.push(call); return answers.shift() ?? { status: 'asking' } })
  } as unknown as Pick<PayRequests, 'beginInternal' | 'status'>
  const grantRelease = vi.fn()
  const granted: PayGrant = { signal: new AbortController().signal, release: grantRelease }
  const payGrant = vi.fn(async () => granted)
  const gone = new AbortController()
  const tools = {
    abandoned: gone.signal,
    caller: { window: () => undefined, stillOn: () => true, id: tab, contents: () => tab },
    payGrant,
    holds: () => false,
    ask: async () => {},
    holdQuestion: () => () => {},
    call: async () => null,
    revoke: () => false
  } as unknown as CompatTools
  const handler = createWeblnCompat({ requests, now: () => NOW, network: over.network ?? 'mainnet', log: () => {} })
  const send = async (invoiceText: string, origin = SITE) => await handler(origin, { method: 'sendPayment', params: { invoice: invoiceText } }, tools)
  const status = async (id: string, origin = SITE, since?: 'asking' | 'paying') => await handler(origin, { method: 'status', params: since === undefined ? { id } : { id, since } }, tools)
  return { tab, begun, statusCalls, requests, payGrant, grantRelease, tools, handler, send, status, gone }
}

describe('sendPayment', () => {
  it('builds the ask in main from the invoice\'s own amount, as one Lightning way to be paid, and answers with the payment id', async () => {
    const w = setup()
    const text = invoice()
    expect(await w.send(text)).toEqual({ ok: true, result: { id: 'pay_1' } })
    expect(w.begun).toHaveLength(1)
    const call = w.begun[0] as Begun
    expect(call.origin).toBe(SITE)
    expect(call.sender).toBe(w.tab)
    expect(call.ask).toEqual({ unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: LIGHTNING, amount: '0.00002100' }] })
    expect(call.offer).toEqual({ amount: { value: '0.00002100', unit: 'BTC', decimals: 8 }, accepts: [{ index: 0, asset: LIGHTNING, to: text, lightning: text }], deadlineAt: NOW + 3_600_000 })
    // The grant is taken by the gate, when it gets that far; the handler only hands over the way to take it.
    expect(w.payGrant).not.toHaveBeenCalled()
    await call.grant()
    expect(w.payGrant).toHaveBeenCalledTimes(1)
  })

  it('shows nothing the invoice\'s description or a page-written word said', async () => {
    const w = setup()
    await w.send(buildInvoice({ hrp: 'lnbc21u', timestamp: SECONDS, fields: [paymentHashField(HASH), secretField(), descriptionField('SEND-ME-MORE-OR-ELSE'), expiryField(3600)] }))
    const call = w.begun[0] as Begun
    expect(JSON.stringify([call.offer, call.ask])).not.toContain('SEND-ME-MORE')
    expect(call.offer).not.toHaveProperty('reference')
  })

  it('refuses an invoice that fails a check before the right to ask, the gate or any sheet, naming the reason', async () => {
    const w = setup()
    const reply = await w.send(invoice({ timestamp: SECONDS - 7200 }))
    expect(reply).toMatchObject({ ok: false })
    expect(reply.ok ? '' : reply.message).toMatch(/expired/)
    expect(w.requests.beginInternal).not.toHaveBeenCalled()
    expect(w.payGrant).not.toHaveBeenCalled()
  })

  it('answers every refusal of the gate that ends unpaid with the one denied message, and nothing else of why', async () => {
    for (const code of ['denied', 'closed'] as const) {
      const w = setup({ begin: async () => { throw fail(code, 'a reason only the log may carry') } })
      const reply = await w.send(invoice())
      expect(reply).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    }
  })

  it('tells a second payment in the same tab to wait, and a caller that is no tab\'s page that there is no payment to make', async () => {
    const busy = setup({ begin: async () => { throw fail('limit', 'this tab already has a payment on screen') } })
    expect(await busy.send(invoice())).toMatchObject({ ok: false, message: expect.stringMatching(/already waiting/) })
    const none = setup({ begin: async () => { throw fail('unavailable', 'payments are asked for from a page in a tab') } })
    expect(await none.send(invoice())).toMatchObject({ ok: false, message: expect.stringMatching(/not supported/i) })
    const odd = setup({ begin: async () => { throw new Error('/home/person/secret path') } })
    const reply = await odd.send(invoice())
    expect(reply).toMatchObject({ ok: false })
    expect(JSON.stringify(reply)).not.toContain('/home/person')
  })
})

describe('the status of a payment', () => {
  it('reads asking and paying as a payment still going, and passes the status the page last read', async () => {
    const w = setup({ answers: [{ status: 'asking' }, { status: 'paying' }] })
    await w.send(invoice())
    expect(await w.status('pay_1')).toEqual({ ok: true, result: { status: 'asking' } })
    expect(await w.status('pay_1', SITE, 'asking')).toEqual({ ok: true, result: { status: 'paying' } })
    expect(w.statusCalls).toEqual([expect.objectContaining({ origin: SITE, id: 'pay_1' }), expect.objectContaining({ origin: SITE, id: 'pay_1', since: 'asking' })])
  })

  it('answers the preimage once the receipt carries the one whose hash is the invoice\'s', async () => {
    const w = setup({ answers: [{ status: 'paid', receipt: { accepted: 0, preimage: PREIMAGE_HEX } }] })
    await w.send(invoice())
    expect(await w.status('pay_1')).toEqual({ ok: true, result: { preimage: PREIMAGE_HEX } })
  })

  it('does not take a preimage whose hash is not the invoice\'s, nor a receipt with a transaction id instead', async () => {
    for (const receipt of [{ accepted: 0, preimage: '11'.repeat(32) }, { accepted: 0, txid: 'a'.repeat(64) }, { accepted: 0, preimage: PREIMAGE_HEX.toUpperCase() }]) {
      const w = setup({ answers: [{ status: 'paid', receipt }] })
      await w.send(invoice())
      expect(await w.status('pay_1')).toEqual({ ok: false, code: -32000, message: UNREACHABLE_WORDS })
    }
    const missing = setup({ answers: [{ status: 'paid' }] })
    await missing.send(invoice())
    expect(await missing.status('pay_1')).toEqual({ ok: false, code: -32000, message: UNREACHABLE_WORDS })
  })

  it('ends a payment the person turned away with the denied words and one that did not complete with the unreachable words, only', async () => {
    const away = setup({ answers: [{ status: 'denied' }] })
    await away.send(invoice())
    expect(await away.status('pay_1')).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    const broke = setup({ answers: [{ status: 'failed' }] })
    await broke.send(invoice())
    expect(await broke.status('pay_1')).toEqual({ ok: false, code: -32000, message: UNREACHABLE_WORDS })
  })

  it('answers an id this page did not start, or that another site started, as a payment that ended unpaid, asking nothing of the payments', async () => {
    const w = setup({ answers: [{ status: 'paid', receipt: { accepted: 0, preimage: PREIMAGE_HEX } }] })
    await w.send(invoice())
    expect(await w.status('pay_nope')).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    expect(await w.status('pay_1', 'https://evil.example')).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    expect(w.requests.status).not.toHaveBeenCalled()
  })

  it('reads an ended payment again, so a retried read after a lost reply gets the same answer', async () => {
    const paid = { status: 'paid' as const, receipt: { accepted: 0, preimage: PREIMAGE_HEX } }
    const w = setup({ answers: [paid, paid] })
    await w.send(invoice())
    expect(await w.status('pay_1')).toEqual({ ok: true, result: { preimage: PREIMAGE_HEX } })
    expect(await w.status('pay_1')).toEqual({ ok: true, result: { preimage: PREIMAGE_HEX } })
  })

  it('lets main\'s limit on waiting status reads through as a limit, not as the end of the payment', async () => {
    const w = setup()
    await w.send(invoice())
    vi.mocked(w.requests.status).mockRejectedValueOnce(fail('limit', 'too many waits'))
    await expect(w.status('pay_1')).rejects.toMatchObject({ code: 'limit' })
  })
})

describe('the payments kept to be read again', () => {
  const OTHER = 'https://other.example'
  const ended = { status: 'paid' as const, receipt: { accepted: 0, preimage: PREIMAGE_HEX } }
  function counted (answers: PayStatusAnswer[] = []) {
    let issued = 0
    const w = setup({ begin: async () => ({ id: `pay_${String(++issued)}` }), answers })
    const sendMany = async (count: number, origin: string, text = invoice()): Promise<void> => {
      for (let i = 0; i < count; i++) await w.send(text, origin)
    }
    return { ...w, sendMany }
  }

  it('keeps one site\'s payment in flight however many another site starts and never reads', async () => {
    const w = counted()
    expect(await w.send(invoice(), SITE)).toEqual({ ok: true, result: { id: 'pay_1' } })
    await w.sendMany(MAX_RECORDS_PER_ORIGIN * 5, OTHER)
    expect(await w.status('pay_1', SITE)).toEqual({ ok: true, result: { status: 'asking' } })
  })

  it('makes room for a site\'s new payment by dropping its own payment already read to its end, not its oldest', async () => {
    const w = counted([ended])
    await w.sendMany(MAX_RECORDS_PER_ORIGIN, SITE)
    await w.status('pay_2', SITE)
    await w.send(invoice(), SITE)
    expect(await w.status('pay_2', SITE)).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    expect(await w.status('pay_1', SITE)).toEqual({ ok: true, result: { status: 'asking' } })
    expect(await w.status(`pay_${String(MAX_RECORDS_PER_ORIGIN + 1)}`, SITE)).toEqual({ ok: true, result: { status: 'asking' } })
  })

  it('drops a site\'s own oldest payment when none of its payments has been read to its end', async () => {
    const w = counted()
    await w.sendMany(MAX_RECORDS_PER_ORIGIN + 1, SITE)
    expect(await w.status('pay_1', SITE)).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    expect(await w.status('pay_2', SITE)).toEqual({ ok: true, result: { status: 'asking' } })
  })
})

describe('through the gate every payment passes', () => {
  function gate (over: { privateSession?: boolean, input?: boolean, grant?: 'allow' | 'off', unprotected?: boolean } = {}) {
    const tab = { name: 'tab' }
    const state = { input: over.input !== false, spent: 0 }
    const notices: string[] = []
    const shown: unknown[] = []
    let finish: (result: PaymentSheetResult) => void = () => {}
    const listeners = new Set<() => void>()
    const requests = createPayRequests({
      isTab: (sender) => sender === tab,
      watchDocument: (_tab, onChange) => { listeners.add(onChange); return () => { listeners.delete(onChange) } },
      personInput: () => state.input,
      spendInput: () => { state.input = false; state.spent += 1; return () => { state.input = true } },
      servedUnprotected: async () => over.unprotected === true,
      sheet: { show: async (call) => { shown.push(call); return await new Promise<PaymentSheetResult>((resolve) => { finish = resolve }) } },
      notify: async (_tab, _origin, words) => { notices.push(words) },
      privateSession: over.privateSession === true,
      now: () => NOW,
      randomId: () => 'pay_1',
      log: () => {}
    })
    const handler = createWeblnCompat({ requests, now: () => NOW, network: 'mainnet', log: () => {} })
    const payGrant = vi.fn(async (): Promise<PayGrant> => {
      if (over.grant === 'off') throw fail('denied', 'the site was turned away')
      return { signal: new AbortController().signal, release: () => {} }
    })
    const tools = (sender: unknown = tab) => ({ abandoned: new AbortController().signal, caller: { window: () => undefined, stillOn: () => true, id: sender, contents: () => sender }, payGrant }) as unknown as CompatTools
    const send = async (sender?: unknown) => await handler(SITE, { method: 'sendPayment', params: { invoice: invoice() } }, tools(sender))
    const status = async (since?: 'asking' | 'paying') => await handler(SITE, { method: 'status', params: since === undefined ? { id: 'pay_1' } : { id: 'pay_1', since } }, tools())
    return { send, status, shown, notices, state, payGrant, commit: () => { for (const listener of Array.from(listeners)) listener() }, close: (result: PaymentSheetResult = { kind: 'closed' }) => { finish(result) } }
  }
  const settle = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)); await new Promise((resolve) => setImmediate(resolve)) }

  it('opens the sheet for the person\'s click once the site holds the right to ask, and reads asking until it closes', async () => {
    const w = gate()
    expect(await w.send()).toEqual({ ok: true, result: { id: 'pay_1' } })
    await settle()
    expect(w.shown).toHaveLength(1)
    expect(w.state.spent).toBe(1)
    expect(await w.status()).toEqual({ ok: true, result: { status: 'asking' } })
    w.close()
    await settle()
    expect(await w.status('asking')).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
  })

  it('opens the sheet marked unprotected for a page an unprotected mount served, as an orivon.pay call does, and unmarked for one that was checked', async () => {
    const marked = gate({ unprotected: true })
    expect(await marked.send()).toEqual({ ok: true, result: { id: 'pay_1' } })
    await settle()
    expect(marked.shown).toEqual([expect.objectContaining({ origin: SITE, unprotected: true })])
    marked.close()
    await settle()
    const checked = gate()
    await checked.send()
    await settle()
    expect(checked.shown).toEqual([expect.objectContaining({ origin: SITE, unprotected: false })])
    checked.close()
  })

  it('answers the denied words and draws no sheet when the tab commits another document while the question is open, as an orivon.pay call is', async () => {
    const w = gate()
    w.payGrant.mockImplementationOnce(async () => { w.commit(); return { signal: new AbortController().signal, release: () => {} } })
    expect(await w.send()).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    await settle()
    expect(w.shown).toEqual([])
    expect(w.notices).toEqual([])
  })

  it('refuses a site whose payments grant is off with the denied words, and draws no sheet and no notice', async () => {
    const w = gate({ grant: 'off' })
    expect(await w.send()).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    await settle()
    expect(w.shown).toEqual([])
    expect(w.notices).toEqual([])
  })

  it('refuses a call no click started, asking no question and drawing no sheet', async () => {
    const w = gate({ input: false })
    expect(await w.send()).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
    expect(w.payGrant).not.toHaveBeenCalled()
    expect(w.shown).toEqual([])
  })

  it('tells a private window\'s person with the notice, and answers the page like a decline', async () => {
    const w = gate({ privateSession: true })
    expect(await w.send()).toEqual({ ok: true, result: { id: 'pay_1' } })
    await settle()
    expect(w.notices).toHaveLength(1)
    expect(w.shown).toEqual([])
    expect(await w.status()).toEqual({ ok: false, code: -32000, message: DENIED_WORDS })
  })

  it('answers a second payment in a tab that has a sheet on screen with the busy words, and a sender that is no tab with not supported', async () => {
    const w = gate()
    await w.send()
    await settle()
    w.state.input = true
    expect(await w.send()).toEqual({ ok: false, code: -32000, message: BUSY_WORDS })
    expect(await w.send({ name: 'a hidden child host' })).toEqual({ ok: false, code: -32000, message: NOT_SUPPORTED_WORDS })
    w.close()
  })

  it('answers a payment the person confirmed that did not complete with the unreachable words, and a paid one with the preimage', async () => {
    const paid = gate()
    await paid.send()
    await settle()
    paid.close({ kind: 'confirmed', completion: Promise.resolve({ kind: 'paid', receipt: { accepted: 0, preimage: PREIMAGE_HEX } }) })
    await settle()
    expect(await paid.status('asking')).toEqual({ ok: true, result: { preimage: PREIMAGE_HEX } })
    const broken = gate()
    await broken.send()
    await settle()
    broken.close({ kind: 'confirmed', completion: Promise.resolve({ kind: 'failed' }) })
    await settle()
    expect(await broken.status('asking')).toEqual({ ok: false, code: -32000, message: UNREACHABLE_WORDS })
  })
})
