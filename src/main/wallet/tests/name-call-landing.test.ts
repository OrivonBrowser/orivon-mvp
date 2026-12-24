// The names a signed call changes, as the installed Crypto read them, told to the real forgetter over a clock the test turns: only once the person confirmed and the Account
// signed, with the Crypto asked whether the chain shows the change yet.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nameJudgementReading, countNameJudgement, resetDeclaredCalls } from '../../diagnostics/declared-call-hook.js'
import type { SignResult } from '../../../wallet/account.js'
import { claimData, REGISTRY, setTextData } from '../../../packages/wallet/eth/told/tests/world.js'
import { nameChangeForgetter } from '../name-change-forget.js'
import type { NameLandingRead } from '../name-change-forget.js'
import { sendSeries, seriesOf, transfer } from './series-support.js'
import { toldWorld } from './told-world-support.js'
import type { ToldWorldOptions } from './told-world-support.js'
import { codeOf, nextSheet } from './wallet-fixture.js'

interface Timer { readonly run: () => void, readonly ms: number }
interface Told { readonly names: readonly string[], readonly landing: NameLandingRead | undefined }

/** A wallet of a person with a name system installed, whose sign flow tells the names a signed call changes to the real forgetter over a clock the test turns. */
async function rigOf (over: ToldWorldOptions = {}) {
  const { fixture, node, crypto } = await toldWorld(over)
  const forgotten: string[] = []
  const ended: boolean[] = []
  const timers: Timer[] = []
  const told: Told[] = []
  const forget = nameChangeForgetter({ forget: (name) => { forgotten.push(name) }, later: (run, ms) => { timers.push({ run, ms }) }, ended: (seen) => { ended.push(seen); countNameJudgement('landed', seen ? 'seen' : 'not-seen-yet') } })
  ;(fixture.flow as { nameChanged?: unknown }).nameChanged = (names: readonly string[], landing: NameLandingRead | undefined) => { told.push({ names, landing }); forget(names, landing) }
  fixture.auto.answer = 'confirm'
  /** Runs the next timer and waits until the drop that follows the read has been made. */
  const tick = async (): Promise<void> => {
    const before = forgotten.length
    timers.shift()?.run()
    await vi.waitFor(() => { expect(forgotten.length).toBeGreaterThan(before) })
  }
  const sign = async (data: Uint8Array, names: readonly string[] = ['alice.demo']): Promise<unknown> =>
    await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data }], { tab: fixture.newTab(1), names })
  const asksOfLanding = (): number => crypto.asked.filter((each) => each.fn === 'landed').length
  return { fixture, node, forgotten, ended, timers, told, tick, sign, asksOfLanding }
}

const NEW = 'https://new.example'
const setText = (label: string, value = NEW): Record<string, unknown> => ({ to: REGISTRY, data: setTextData(label, 'url', value), gas: 100_000 })

beforeEach(resetDeclaredCalls)

describe('a signed call that sets a record is followed until the node answers the new record', () => {
  it('keeps dropping the names while the Crypto finds the old record, and stops once it finds the new one', async () => {
    const run = await rigOf({ text: 'https://old.example' })
    await run.sign(setTextData('alice', 'url', NEW))
    expect(run.told).toHaveLength(1)
    expect(run.forgotten.length).toBeGreaterThan(0)
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
    run.node.text = NEW
    await run.tick()
    expect(run.ended).toEqual([true])
    // One drop more waits a step after the read that showed the change; after it nothing is dropped.
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.timers).toHaveLength(0)
    expect(run.asksOfLanding()).toBe(2)
    expect(nameJudgementReading().landed).toEqual({ seen: 1, 'not-seen-yet': 0 })
  })

  it('drops on the same back-off a call that writes no record the Crypto can spell', async () => {
    const run = await rigOf()
    await run.sign(claimData('alice'))
    await run.tick()
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
  })

  it('drops the name the call spells when the chain that asked carries none, and first when it carries as many as are kept', async () => {
    const none = await rigOf()
    await none.sign(setTextData('alice', 'url', NEW), [])
    expect(none.told.map((one) => one.names)).toEqual([['alice.demo']])
    expect(none.forgotten).toEqual(['alice.demo'])
    const many = await rigOf()
    await many.sign(setTextData('alice', 'url', NEW), Array.from({ length: 8 }, (_, at) => `chain${String(at)}.demo`))
    expect(many.forgotten).toHaveLength(8)
    expect(many.forgotten[0]).toBe('alice.demo')
  })
})

describe('a series of declared calls signed at once', () => {
  it('tells the names of each declared step once the person confirmed the series, and follows the record the step leaves', async () => {
    const run = await rigOf({ text: 'https://old.example' })
    await sendSeries(run.fixture, seriesOf([transfer(), setText('alice')]))
    expect(run.told.map((one) => one.names)).toEqual([['alice.demo']])
    expect(run.forgotten).toEqual(['alice.demo'])
    await run.tick()
    expect(run.ended).toEqual([])
    run.node.text = NEW
    await run.tick()
    expect(run.ended).toEqual([true])
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.timers).toHaveLength(0)
  })

  it('tells each declared step, and no step that is no declared call', async () => {
    const run = await rigOf()
    await sendSeries(run.fixture, seriesOf([setText('alice'), transfer(), setText('bob', 'https://bob.example')]))
    expect(run.told.map((one) => one.names)).toEqual([['alice.demo'], ['bob.demo']])
  })

  it('tells nothing for a series the person rejected', async () => {
    const run = await rigOf()
    run.fixture.auto.answer = 'reject'
    await sendSeries(run.fixture, seriesOf([setText('alice')])).catch(() => undefined)
    expect(run.fixture.sheets).toHaveLength(1)
    expect(run.told).toEqual([])
    expect(run.forgotten).toEqual([])
  })

  it('tells nothing for a series whose second signature the Account refused', async () => {
    const run = await rigOf()
    const { account, operate } = run.fixture
    operate.mockRestore()
    const signing = account.accountOperate.bind(account)
    let signed = 0
    vi.spyOn(account, 'accountOperate').mockImplementation(async (...args) => {
      signed += 1
      return signed === 2 ? { ok: false, reason: 'rejected' } : await signing(...args)
    })
    await sendSeries(run.fixture, seriesOf([setText('alice'), setText('bob')])).catch(() => undefined)
    expect(signed).toBe(2)
    expect(run.told).toEqual([])
    expect(run.forgotten).toEqual([])
  })
})

describe('a call that is refused is never told as a change', () => {
  it('is not told when the person declines', async () => {
    const run = await rigOf()
    run.fixture.auto.answer = 'reject'
    expect(await codeOf(run.sign(setTextData('alice', 'url', NEW)))).toBe('denied')
    expect(run.told).toEqual([])
  })

  it('is not told when the Account refuses to sign what the person confirmed', async () => {
    const run = await rigOf()
    run.fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'rejected' })
    expect(await codeOf(run.sign(setTextData('alice', 'url', NEW)))).toBe('denied')
    run.fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    expect(await codeOf(run.sign(setTextData('alice', 'url', NEW)))).toBe('unavailable')
    expect(run.told).toEqual([])
    expect(run.forgotten).toEqual([])
  })

  it('is not told when the person cancels while the Account signs, whatever the Account answers after', async () => {
    const run = await rigOf()
    let answer: (result: SignResult) => void = () => {}
    let asked = false
    run.fixture.operate.mockImplementationOnce(async () => {
      asked = true
      return await new Promise<SignResult>((resolve) => { answer = resolve })
    })
    run.fixture.auto.answer = undefined
    const pending = run.sign(setTextData('alice', 'url', NEW))
    const sheet = await nextSheet(run.fixture)
    sheet.answer('confirm')
    await vi.waitFor(() => { expect(asked).toBe(true) })
    sheet.interrupt('cancel')
    expect(await codeOf(pending)).toBe('denied')
    answer({ ok: true, signature: new Uint8Array(65).fill(7) })
    await new Promise((resolve) => { setTimeout(resolve, 20) })
    expect(run.told).toEqual([])
    expect(run.forgotten).toEqual([])
  })
})
