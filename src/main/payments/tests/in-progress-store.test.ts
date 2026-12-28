import { chmodSync, existsSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { fileText, MAX_FILE_BYTES, MAX_PAYMENTS, readFile, readHeld } from '../in-progress-model.js'
import { IN_PROGRESS_ASIDE_PREFIX, IN_PROGRESS_FILE, openInProgressStore } from '../in-progress-store.js'
import { heldOf, legOf, NOW, PAYEE, paymentOf, storedLeg } from './payments-fixture.js'

const KNOWN = new Set(['fake'])
const dirOf = (): string => mkdtempSync(join(tmpdir(), 'orivon-in-progress-'))
const broadcast = paymentOf({ legs: [storedLeg({ state: 'broadcast', held: heldOf() }), storedLeg({ leg: legOf(true) })] })

describe('the file of payments in progress', () => {
  it('reads back what it wrote, amounts and all', () => {
    const read = readFile(fileText([broadcast]), KNOWN)
    expect(read).toMatchObject({ payments: [broadcast], whole: false })
    expect(read.layout.kept).toEqual([])
  })

  it('keeps what the network charges beside a facilitator\'s own fee, and reads no leg whose record of it is not a fee', () => {
    const cost = { asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 21n * 10n ** 15n }
    const text = fileText([paymentOf({ legs: [storedLeg({ leg: legOf(false, 'fake', { networkFee: cost }) }), storedLeg({ leg: legOf(true) })] })])
    expect(readFile(text, new Set(['fake'])).payments[0]?.legs[0]?.leg.networkFee).toEqual(cost)
    expect(readFile(text.replace('"21000000000000000"', '"a lot"'), new Set(['fake'])).payments).toEqual([])
  })

  it('writes a leg that states a network cost, and reads it back without the statement', () => {
    const priced = legOf(true, 'fake', { network: { kind: 'gas', asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 1_000_000_000n } })
    const stated = paymentOf({ legs: [storedLeg({ leg: priced })] })
    expect(fileText([stated])).not.toContain('network')
    const read = readFile(fileText([stated]), KNOWN)
    expect(read.layout.kept).toEqual([])
    expect(read.payments[0]?.legs[0]?.leg).toEqual(legOf(true))
  })

  it('writes the contracts a quote named and reads them back, and does not read a list that is not a short one of text', () => {
    const named = paymentOf({ legs: [storedLeg({ leg: legOf(true, 'fake', { contracts: ['0x5555555555555555555555555555555555555555'] }) })] })
    const text = fileText([named])
    expect(readFile(text, new Set(['fake'])).payments).toEqual([named])
    for (const wrong of ['"0x5555"', '[5]', JSON.stringify(new Array(9).fill('0x55'))]) expect(readFile(text.replace(/"contracts":\[[^\]]*\]/, `"contracts":${wrong}`), new Set(['fake'])).payments).toEqual([])
  })

  it('reads back the deadline of a payment, and a payment with none', () => {
    const late = paymentOf({ id: '0123456789abcdef', deadlineAt: NOW + 600_000, legs: broadcast.legs })
    expect(readFile(fileText([late, broadcast]), KNOWN).payments).toEqual([late, broadcast])
    expect(readFile(fileText([late]), KNOWN).payments[0]?.deadlineAt).toBe(NOW + 600_000)
    expect(readFile(fileText([broadcast]), KNOWN).payments[0]).not.toHaveProperty('deadlineAt')
  })

  it('reads back the step a leg sent before it ended, and keeps a record whose step is not one this version names as unreadable', () => {
    const sent = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'rejected', sent: 'allowance' }), storedLeg({ leg: legOf(true) })] })
    expect(readFile(fileText([sent]), KNOWN).payments).toEqual([sent])
    const text = JSON.parse(fileText([sent]))
    text.payments[0].legs[0].sent = 'a service said this'
    const read = readFile(JSON.stringify(text), KNOWN)
    expect(read.payments).toEqual([])
    expect(read.layout.kept).toHaveLength(1)
  })

  it('reads back the earlier transaction a leg sent that no block has shown, and keeps a record whose transaction is not one as unreadable', () => {
    const pending = { chainId: 1, from: PAYEE, nonce: 7, txid: `0x${'cd'.repeat(32)}`, sentAt: NOW, signedHex: '02f8aa' }
    const kept = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'network-failed', sent: 'allowance', pending }), storedLeg({ leg: legOf(true) })] })
    expect(readFile(fileText([kept]), KNOWN).payments).toEqual([kept])
    const damaged = (change: (leg: Record<string, any>) => void) => {
      const text = JSON.parse(fileText([kept]))
      change(text.payments[0].legs[0])
      return readFile(JSON.stringify(text), KNOWN)
    }
    expect(damaged((leg) => { delete leg.sent })).toMatchObject({ payments: [], layout: { kept: [expect.anything()] } })
    expect(damaged((leg) => { leg.pending.txid = '0x12' })).toMatchObject({ payments: [], layout: { kept: [expect.anything()] } })
    expect(damaged((leg) => { leg.pending.from = 'a service said this' })).toMatchObject({ payments: [], layout: { kept: [expect.anything()] } })
    expect(damaged((leg) => { leg.pending.nonce = -1 })).toMatchObject({ payments: [], layout: { kept: [expect.anything()] } })
    for (const bytes of ['02F8', 'x', 7]) expect(damaged((leg) => { leg.pending.signedHex = bytes })).toMatchObject({ payments: [], layout: { kept: [expect.anything()] } })
    // A record an earlier version wrote has no bytes, and is read.
    const { signedHex: _signedHex, ...bare } = pending
    expect(damaged((leg) => { delete leg.pending.signedHex }).payments[0]?.legs[0]?.pending).toEqual(bare)
    expect(damaged((leg) => { leg.pending.chainId = 0.5 })).toMatchObject({ payments: [], layout: { kept: [expect.anything()] } })
  })

  it('reads back a leg that stopped for a network fee its address could not cover', () => {
    const stopped = paymentOf({ legs: [storedLeg({ state: 'failed', stop: 'fee-not-covered' }), storedLeg({ leg: legOf(true) })] })
    expect(readFile(fileText([stopped]), KNOWN).payments).toEqual([stopped])
  })

  it('keeps a record it cannot read as text, with the rest of the file intact', () => {
    const text = JSON.parse(fileText([broadcast]))
    text.payments.push({ id: 'not-hex', legs: [] })
    const read = readFile(JSON.stringify(text), KNOWN)
    expect(read.payments).toEqual([broadcast])
    expect(read.layout.kept.map((each) => each.text)).toEqual([JSON.stringify({ id: 'not-hex', legs: [] })])
    expect(JSON.parse(fileText(read.payments, read.layout)).payments).toEqual(text.payments)
  })

  it.each([
    ['text that is not JSON', '{'],
    ['a version this one does not write', JSON.stringify({ version: 2, payments: [] })],
    ['a list instead of an object', '[]'],
    ['payments that are not a list', JSON.stringify({ version: 1, payments: {} })],
    ['a file past the size bound', ' '.repeat(MAX_FILE_BYTES + 1)]
  ])('treats %s as a file that cannot be read as a whole', (_name, text) => {
    expect(readFile(text, KNOWN)).toMatchObject({ payments: [], whole: true })
  })

  it('reads a payment whose rule of unread kind was set aside, which is the one rule a person sets aside to pay while a rule is in doubt', () => {
    const waived = paymentOf({ waived: ['unread', 'never-custodial'], legs: broadcast.legs })
    expect(readFile(fileText([waived]), KNOWN).payments).toEqual([waived])
  })

  it('reads back a payment of the wallet page\'s own send: its payer and its held leg\'s payer are the wallet page\'s origin', () => {
    const file = JSON.parse(fileText([broadcast]))
    file.payments[0].payer = 'orivon://wallet'
    file.payments[0].legs[0].held.payer = 'orivon://wallet'
    const read = readFile(JSON.stringify(file), KNOWN)
    expect(read.payments).toHaveLength(1)
    expect(read.payments[0]?.payer).toBe('orivon://wallet')
  })

  it('reads back a payment of an own send whose payer carries the send\'s token, and refuses a token no send of this wallet writes', () => {
    const file = JSON.parse(fileText([broadcast]))
    file.payments[0].payer = 'orivon://wallet#7f3c9a52-1e0d-4b9e-8c11-5d2e6a7b8c90'
    file.payments[0].legs[0].held.payer = 'orivon://wallet#7f3c9a52-1e0d-4b9e-8c11-5d2e6a7b8c90'
    const read = readFile(JSON.stringify(file), KNOWN)
    expect(read.payments[0]?.payer).toBe('orivon://wallet#7f3c9a52-1e0d-4b9e-8c11-5d2e6a7b8c90')
    for (const payer of ['orivon://wallet#', 'orivon://wallet#a b', 'orivon://wallet#../x', `orivon://wallet#${'a'.repeat(65)}`, 'https://shop.example#token']) {
      file.payments[0].payer = payer
      file.payments[0].legs[0].held.payer = payer
      expect(readFile(JSON.stringify(file), KNOWN).payments, payer).toEqual([])
    }
  })

  it('refuses a leg that names an executor this build does not have', () => {
    const read = readFile(fileText([broadcast]), new Set(['other']))
    expect(read.payments).toEqual([])
    expect(read.layout.kept).toHaveLength(1)
  })

  it.each([
    ['an id that is not 16 hex digits', (p: Record<string, any>) => { p.id = 'A1B2C3D4E5F60718' }],
    ['a payer that is not a site', (p: Record<string, any>) => { p.payer = 'internal:payments' }],
    ['a payer that is a page of the browser other than the wallet\'s', (p: Record<string, any>) => { p.payer = 'orivon://settings' }],
    ['a held leg whose payer is a page of the browser other than the wallet\'s', (p: Record<string, any>) => { p.legs[0].held.payer = 'orivon://settings' }],
    ['an amount with a sign', (p: Record<string, any>) => { p.amount = '-25.00' }],
    ['no legs', (p: Record<string, any>) => { p.legs = [] }],
    ['four legs', (p: Record<string, any>) => { p.legs = [p.legs[0], p.legs[0], p.legs[0], p.legs[0]] }],
    ['a waived rule that does not exist', (p: Record<string, any>) => { p.waived = ['anything-goes'] }],
    ['a leg state that does not exist', (p: Record<string, any>) => { p.legs[0].state = 'signed' }],
    ['a signed leg with no bytes', (p: Record<string, any>) => { delete p.legs[0].held }],
    ['bytes on a leg that was never signed', (p: Record<string, any>) => { p.legs[1].state = 'awaiting-signature'; p.legs[1].held = p.legs[0].held }],
    ['a leg that is asked for its signature without its prepared amounts', (p: Record<string, any>) => { p.legs[1].state = 'awaiting-signature'; delete p.legs[1].prepared }],
    ['bytes that are not hex', (p: Record<string, any>) => { p.legs[0].held.signedHex = 'zz' }],
    ['a transaction id of the wrong length', (p: Record<string, any>) => { p.legs[0].held.txid = '0xab' }],
    ['a stop reason that does not exist', (p: Record<string, any>) => { p.legs[0].stop = 'because' }],
    ['an input that is a number, not decimal text', (p: Record<string, any>) => { p.legs[0].leg.input = 5 }],
    ['an input of zero', (p: Record<string, any>) => { p.legs[0].leg.input = '0' }],
    ['a mechanism that does not exist', (p: Record<string, any>) => { p.legs[0].leg.mechanism = 'teleport' }],
    ['a deadline that is text', (p: Record<string, any>) => { p.deadlineAt = '2026-10-18T20:00Z' }],
    ['a deadline before the epoch', (p: Record<string, any>) => { p.deadlineAt = -1 }],
    ['a deadline that is not a whole number of milliseconds', (p: Record<string, any>) => { p.deadlineAt = 1.5 }],
    ['a deadline that is null', (p: Record<string, any>) => { p.deadlineAt = null }],
    ['a confirmation count that is not a count', (p: Record<string, any>) => { p.legs[0].held.confirmations = { have: -1, need: 3 } }]
  ])('does not read %s', (_name, damage) => {
    const file = JSON.parse(fileText([broadcast]))
    damage(file.payments[0])
    const read = readFile(JSON.stringify(file), KNOWN)
    expect(read.payments).toEqual([])
    expect(read.layout.kept).toHaveLength(1)
  })

  it('reads nothing twice, and never past the bounds on payments and kept text', () => {
    const duplicate = JSON.parse(fileText([broadcast, broadcast]))
    expect(readFile(JSON.stringify(duplicate), KNOWN).payments).toHaveLength(1)
    const many = Array.from({ length: MAX_PAYMENTS + 3 }, (_, at) => paymentOf({ id: at.toString(16).padStart(16, '0') }))
    const read = readFile(fileText(many), KNOWN)
    expect(read.payments).toHaveLength(MAX_PAYMENTS)
    expect(read.layout.kept).toHaveLength(3)
    const junk = JSON.stringify({ version: 1, payments: Array.from({ length: 40 }, () => 5) })
    expect(readFile(junk, KNOWN).layout.kept).toHaveLength(40)
  })

  it('drops a field of the executor state this version does not know', () => {
    const held = readHeld({ ...heldOf(), secret: 'x' }, KNOWN)
    expect(held).toEqual(heldOf())
  })

  it('reads a leg whose destination is a Lightning invoice, and not a text that merely starts like one', () => {
    const invoice = `lnbc1${'q'.repeat(300)}`
    const lightning = paymentOf({ legs: [storedLeg({ destination: invoice })] })
    expect(readFile(fileText([lightning]), KNOWN).payments).toEqual([lightning])
    for (const bad of [`LNBC1${'Q'.repeat(300)}`, `ln${'q'.repeat(4091)}`, 'ln bc1', `lnbc1${'q'.repeat(300)}\n`]) {
      expect(readFile(fileText([paymentOf({ legs: [storedLeg({ destination: bad })] })]), KNOWN).payments).toEqual([])
    }
  })

  it('keeps the preimage of a paid invoice when it is 32 bytes of hex, and reads nothing else in its place', () => {
    const preimage = 'cd'.repeat(32)
    expect(readHeld({ ...heldOf(), preimage }, KNOWN)).toEqual(heldOf({ preimage }))
    for (const bad of ['cd', 'CD'.repeat(32), 5, null]) expect(readHeld({ ...heldOf(), preimage: bad }, KNOWN)).toBeUndefined()
  })

  it('keeps when a send was last tried and when the transaction was last seen, as whole numbers, and reads nothing else in their place', () => {
    expect(readHeld({ ...heldOf(), broadcastAt: 1_700_000_000_000, seenAt: 1_700_000_100_000 }, KNOWN)).toEqual(heldOf({ broadcastAt: 1_700_000_000_000, seenAt: 1_700_000_100_000 }))
    for (const bad of [-1, 1.5, '5', null, Number.NaN]) {
      expect(readHeld({ ...heldOf(), seenAt: bad }, KNOWN)).toBeUndefined()
      expect(readHeld({ ...heldOf(), broadcastAt: bad }, KNOWN)).toBeUndefined()
    }
  })
})

describe('the store', () => {
  it('writes the file atomically with the person\'s permissions only, and a second open reads it', () => {
    const dir = join(dirOf(), 'payments')
    const store = openInProgressStore({ dir, knownExecutors: KNOWN, log: () => {} })
    expect(store.loaded.payments).toEqual([])
    expect(store.write([broadcast])).toBe(true)
    expect(readdirSync(dir)).toEqual([IN_PROGRESS_FILE])
    if (process.platform !== 'win32') {
      expect(statSync(join(dir, IN_PROGRESS_FILE)).mode & 0o777).toBe(0o600)
      expect(statSync(dir).mode & 0o777).toBe(0o700)
    }
    const again = openInProgressStore({ dir, knownExecutors: KNOWN, log: () => {} })
    expect(again.loaded).toEqual({ payments: [broadcast], whole: false })
  })

  it('copies a file that is no JSON, reads the copy back, starts with none, and the next write replaces the file but not the copy', () => {
    const dir = dirOf()
    writeFileSync(join(dir, IN_PROGRESS_FILE), 'not json')
    const logged: string[] = []
    const store = openInProgressStore({ dir, knownExecutors: KNOWN, now: () => NOW, log: (message) => logged.push(message) })
    expect(store.loaded).toEqual({ payments: [], whole: true })
    expect(store.blocked()).toBeUndefined()
    expect(readFileSync(join(dir, `${IN_PROGRESS_ASIDE_PREFIX}${String(NOW)}`), 'utf8')).toBe('not json')
    expect(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')).toBe('not json')
    expect(logged).toHaveLength(1)
    expect(store.write([broadcast])).toBe(true)
    expect(readFileSync(join(dir, `${IN_PROGRESS_ASIDE_PREFIX}${String(NOW)}`), 'utf8')).toBe('not json')
    expect(openInProgressStore({ dir, knownExecutors: KNOWN, log: () => {} }).loaded.payments).toEqual([broadcast])
  })

  it('writes nothing when it was given no folder', () => {
    const store = openInProgressStore({ knownExecutors: KNOWN, log: () => {} })
    expect(store.write([broadcast])).toBe(true)
    expect(store.loaded.payments).toEqual([])
  })

  it('says so when the file could not be written, so the caller does not send what it was about to', () => {
    if (process.platform === 'win32' || process.getuid?.() === 0) return
    const dir = dirOf()
    const store = openInProgressStore({ dir, knownExecutors: KNOWN, log: () => {} })
    chmodSync(dir, 0o500)
    try { expect(store.write([broadcast])).toBe(false) } finally { chmodSync(dir, 0o700) }
  })
})
