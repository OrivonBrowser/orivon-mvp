// The payments an earlier version began, carried to the packet that took their service over, on fixture carries over the real store and file.
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LegCarry } from '../carried-legs.js'
import { CHANNEL_EXECUTOR_ID } from '../executors/facilitator-channel.js'
import { ALLOWANCE_SENT_FAILURE } from '../executors/executor.js'
import { fileText, readFile, readHeld } from '../in-progress-model.js'
import type { StoredPayment } from '../in-progress-model.js'
import { IN_PROGRESS_FILE, openInProgressStore } from '../in-progress-store.js'
import { heldOf, legOf, NOW, paymentOf, storedLeg } from './payments-fixture.js'

const EARLIER = 'builtin:swapper'
const NEW_ID = 'https://swapper.orivon.eth#swap'
const KNOWN = new Set(['swapper', CHANNEL_EXECUTOR_ID])
const KEY = { index: 7, publicKey: `02${'11'.repeat(32)}`, account: 'main' }

type Json = Record<string, any>

/** What a package's carry does to a leg: names the new facilitator and the channel, and adds what the table of the design says. */
const moved = (leg: Json, beside: string | undefined): Json | 'wait' => {
  const renamed = { ...leg, leg: { ...leg['leg'], facilitator: NEW_ID, provider: 'https://swapper.orivon.eth' } }
  if (leg['held'] === undefined) return renamed
  if (beside === undefined) return 'wait'
  return { ...renamed, held: { ...leg['held'], executor: CHANNEL_EXECUTOR_ID, keep: `v1 ${beside.trim()}`, key: KEY, sendBy: NOW + 60_000 } }
}
const carryOf = (leg: LegCarry['leg'] = moved): LegCarry => ({ payment: EARLIER, to: NEW_ID, beside: 'payments/swapper.json', leg })

const signed = (id = 'a1b2c3d4e5f60718'): StoredPayment => paymentOf({ id, legs: [storedLeg({ leg: legOf(true, EARLIER), state: 'broadcast', held: heldOf({ executor: 'swapper', phase: 'broadcast' }) })] })
const unsigned = paymentOf({ id: '00000000000000aa', legs: [storedLeg({ leg: legOf(true, EARLIER) })] })

function profile (payments: readonly StoredPayment[], beside: string | null = 'lock'): { dir: string, file: () => string } {
  const userData = mkdtempSync(join(tmpdir(), 'orivon-carried-'))
  const dir = join(userData, 'payments')
  mkdirSync(dir)
  writeFileSync(join(dir, IN_PROGRESS_FILE), fileText(payments))
  if (beside !== null) writeFileSync(join(userData, 'payments', 'swapper.json'), beside)
  return { dir, file: () => readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8') }
}
const open = (dir: string, carry: LegCarry = carryOf(), problems: string[] = []) => openInProgressStore({ dir, knownExecutors: KNOWN, carries: [carry], log: () => {}, noteProblem: (problem) => { problems.push(`${problem.code} ${problem.detail}`) } })

describe('the payments an earlier version began', () => {
  it('are written under the new facilitator and the channel, with what was signed left as it was, and read back the same at the next start', () => {
    const profiled = profile([signed(), unsigned])
    const [first, second] = open(profiled.dir).loaded.payments
    expect(first?.legs[0]).toMatchObject({ leg: { facilitator: NEW_ID }, held: { executor: CHANNEL_EXECUTOR_ID, signedHex: '02f8aa', nonce: 3, keep: 'v1 lock', key: KEY, sendBy: NOW + 60_000 } })
    expect(second?.legs[0]).toMatchObject({ leg: { facilitator: NEW_ID }, state: 'quoted' })
    expect(readFile(profiled.file(), KNOWN).payments).toEqual([first, second])
    expect(open(profiled.dir).loaded.payments).toEqual([first, second])
  })

  it('are written only once every carry has run', () => {
    const before = fileText([signed(), signed('00000000000000bb')])
    const profiled = profile([signed(), signed('00000000000000bb')])
    const seen: string[] = []
    open(profiled.dir, carryOf((leg, beside) => { seen.push(profiled.file()); return moved(leg as Json, beside) }))
    expect(seen).toEqual([before, before])
    expect(profiled.file()).not.toBe(before)
  })

  it('stay as written while the file a carry needs cannot be read, and a report names both files', () => {
    const profiled = profile([signed()], null)
    const before = profiled.file()
    const problems: string[] = []
    const store = open(profiled.dir, carryOf(), problems)
    expect(store.loaded.payments[0]?.legs[0]?.held?.executor).toBe('swapper')
    expect(profiled.file()).toBe(before)
    expect(problems).toEqual([`in-progress-carry-waiting ${IN_PROGRESS_FILE}, payments/swapper.json`])
  })

  it('are kept whole, and counted as unread, once nothing here runs the executor they name', () => {
    const profiled = profile([signed()], null)
    const before = profiled.file()
    const store = openInProgressStore({ dir: profiled.dir, knownExecutors: new Set([CHANNEL_EXECUTOR_ID]), carries: [carryOf()], log: () => {} })
    expect([store.loaded.payments, store.kept()]).toEqual([[], 1])
    store.write([])
    expect(JSON.parse(profiled.file())).toEqual(JSON.parse(before))
  })

  it('carry the others while one waits', () => {
    const profiled = profile([signed(), unsigned], null)
    const [first, second] = open(profiled.dir).loaded.payments
    expect([first?.legs[0]?.leg.facilitator, second?.legs[0]?.leg.facilitator]).toEqual([EARLIER, NEW_ID])
  })

  it.each([
    ['throws', () => { throw new Error('no') }],
    ['changes the signed bytes', (leg: Json) => { const next = moved(leg, 'x') as Json; return { ...next, held: { ...next['held'], signedHex: '02f8bb' } } }],
    ['changes the nonce', (leg: Json) => { const next = moved(leg, 'x') as Json; return { ...next, held: { ...next['held'], nonce: 4 } } }],
    ['drops the signed bytes', (leg: Json) => { const { held: _held, ...rest } = moved(leg, 'x') as Json; return rest }],
    ['moves the destination', (leg: Json) => ({ ...(moved(leg, 'x') as Json), destination: `0x${'3'.repeat(40)}` })],
    ['changes what is paid out', (leg: Json) => { const next = moved(leg, 'x') as Json; return { ...next, leg: { ...next['leg'], output: '1' } } }],
    ['leaves the earlier executor', (leg: Json) => { const next = moved(leg, 'x') as Json; return { ...next, held: leg['held'] } }],
    ['writes a member this build does not know', (leg: Json) => ({ ...(moved(leg, 'x') as Json), extra: true })],
    ['writes a note this build does not read back', (leg: Json) => { const next = moved(leg, 'x') as Json; return { ...next, held: { ...next['held'], keep: 'é' } } }]
  ])('are left as written by a carry that %s', (_what, leg) => {
    const profiled = profile([signed()])
    const before = profiled.file()
    expect(open(profiled.dir, carryOf(leg as LegCarry['leg'])).loaded.payments[0]?.legs[0]?.held?.executor).toBe('swapper')
    expect(profiled.file()).toBe(before)
  })

  it('leave a two-leg payment whole when one of its legs cannot be carried', () => {
    const both = paymentOf({ legs: [storedLeg({ leg: legOf(false, EARLIER) }), storedLeg({ leg: legOf(true, EARLIER), state: 'broadcast', held: heldOf({ executor: 'swapper', phase: 'broadcast' }) })] })
    const profiled = profile([both], null)
    const before = profiled.file()
    expect(open(profiled.dir).loaded.payments[0]?.legs.map((leg) => leg.leg.facilitator)).toEqual([EARLIER, EARLIER])
    expect(profiled.file()).toBe(before)
  })

  it('keep the earlier file when the new one cannot be written, and carry it again', () => {
    const profiled = profile([signed()])
    const before = profiled.file()
    chmodSync(profiled.dir, 0o500)
    try {
      expect(open(profiled.dir).loaded.payments[0]?.legs[0]?.held?.executor).toBe(CHANNEL_EXECUTOR_ID)
      expect(profiled.file()).toBe(before)
    } finally {
      chmodSync(profiled.dir, 0o700)
    }
    open(profiled.dir)
    expect(profiled.file()).not.toBe(before)
  })

  it('hold the address for an allowance signed beside a deposit that is never sent', () => {
    const profiled = profile([signed()])
    const pending = { chainId: 1, from: heldOf().from, nonce: 2, txid: `0x${'cd'.repeat(32)}`, sentAt: NOW }
    open(profiled.dir, carryOf((leg) => {
      const next = moved(leg as Json, 'x') as Json
      return { ...next, state: 'failed', sent: 'allowance', pending, held: { ...next['held'], phase: 'failed', failure: ALLOWANCE_SENT_FAILURE } }
    }))
    expect(open(profiled.dir).loaded.payments[0]?.legs[0]).toMatchObject({ state: 'failed', sent: 'allowance', pending })
  })
})

describe('the members a leg of a facilitator holds', () => {
  const all = {
    executor: CHANNEL_EXECUTOR_ID,
    keep: 'version 1 {"a":1}',
    key: KEY,
    sendBy: NOW,
    depositMined: { block: 0, at: NOW },
    words: 'waiting for the lock',
    payTo: { address: 'bc1qexample', path: "m/84'/0'/0'/0/1" },
    step: { hex: '02aa', txid: 'ab'.repeat(32), ends: 'returned' as const }
  }

  it('are read back as written, with a deposit and a note on the prepared leg', () => {
    const held = heldOf(all)
    const prepared = { input: 25_000_000n, output: 25_000_000n, fee: legOf(true).fee, target: 'x', deposit: { to: 'bc1qexample', memo: 'm', feeRate: 3, sendBy: NOW }, keep: 'note', key: KEY }
    const payment = paymentOf({ legs: [storedLeg({ state: 'broadcast', prepared, held })] })
    expect(readFile(fileText([payment]), KNOWN).payments).toEqual([payment])
  })

  it.each([
    ['a note that is not printable', { keep: 'a\nb' }],
    ['a note past its size', { keep: 'a'.repeat(2049) }],
    ['a key index past 31 bits', { key: { ...KEY, index: 0x80000000 } }],
    ['a public key of another size', { key: { ...KEY, publicKey: '02' } }],
    ['a time that is no number', { sendBy: 'soon' }],
    ['a block that is none', { depositMined: { at: NOW } }],
    ['words past their size', { words: 'a'.repeat(161) }],
    ['a payee that is no address', { payTo: { address: 'a b', path: 'm' } }],
    ['a step that ends another way', { step: { ...all.step, ends: 'lost' } }]
  ])('are not read with %s', (_what, over) => {
    expect(readHeld({ ...heldOf(all), ...over }, KNOWN)).toBeUndefined()
  })
})

describe('where the file of an earlier version is read', () => {
  it('is the profile folder, beside the payments folder', () => {
    const profiled = profile([signed()])
    expect(dirname(profiled.dir)).not.toBe(profiled.dir)
    const read: Array<string | undefined> = []
    open(profiled.dir, carryOf((leg, beside) => { read.push(beside); return moved(leg as Json, beside) }))
    expect(read).toEqual(['lock'])
  })
})
