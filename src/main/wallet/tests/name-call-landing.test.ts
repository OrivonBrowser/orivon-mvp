import { describe, expect, it, vi } from 'vitest'
import { resetNameCalls, nameJudgementReading, countNameJudgement } from '../../diagnostics/name-change-hook.js'
import type { SignResult } from '../../../wallet/account.js'
import { REGISTRY } from '../../integrations/tests/name-call-world.js'
import { nameChangeForgetter } from '../name-change-forget.js'
import type { NameLandingRead } from '../name-change-forget.js'
import { claimData, setTextData, worldOf } from './name-call-sheet-support.js'
import { sendSeries, seriesOf, transfer } from './series-support.js'
import { codeOf, nextSheet, SITE } from './wallet-fixture.js'

interface Timer { readonly run: () => void, readonly ms: number }
interface Told { readonly names: readonly string[], readonly landing: NameLandingRead | undefined }

/** A wallet of a person with a name system installed, whose sign flow tells the names a signed call changes to the real forgetter over a clock the test turns. */
async function rigOf (over: { text?: string, silent?: boolean, deadlineMs?: number } = {}) {
  const node = { ...over }
  const { fixture, node: asked } = await worldOf(node)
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
  return { fixture, node, asked, forgotten, ended, timers, told, tick, sign }
}

const setText = (label: string, value = 'https://new.example'): Record<string, unknown> => ({ to: REGISTRY, data: setTextData(label, 'url', value), gas: 100_000 })

describe('a signed call that sets a record is followed until the node answers the new record', () => {
  it('keeps dropping the names while the node answers the old record, and stops on the first read that answers the new one', async () => {
    resetNameCalls()
    const run = await rigOf({ text: 'https://old.example' })
    await run.sign(setTextData('alice', 'url', 'https://new.example'))
    // The name is dropped when the call is signed, and a first read is waiting.
    expect(run.told).toHaveLength(1)
    expect(run.told[0]?.landing).toBeTypeOf('function')
    expect(run.forgotten.length).toBeGreaterThan(0)
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
    run.node.text = 'https://new.example'
    await run.tick()
    expect(run.ended).toEqual([true])
    // One drop more waits a step after the read that showed the change, for a walk that read through another node; after it nothing is dropped.
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.timers).toHaveLength(0)
    expect(nameJudgementReading().landed).toEqual({ seen: 1, 'not-seen-yet': 0 })
    // Each read asked the registry's declared view of the key, for the site the call was made for.
    const reads = run.asked.asked.filter((read) => read.fn === 'call').slice(-2)
    expect(reads).toHaveLength(2)
    expect(reads.every((read) => read.to.toLowerCase() === REGISTRY && read.options.onBehalfOf === SITE)).toBe(true)
  })

  it('does not take the empty record, nor the old one, for the new one', async () => {
    const run = await rigOf({ text: '' })
    await run.sign(setTextData('alice', 'url', 'https://new.example'))
    await run.tick()
    run.node.text = 'https://old.example'
    await run.tick()
    expect(run.ended).toEqual([])
  })

  it('goes on while the node is silent, and drops the names each time all the same', async () => {
    const run = await rigOf({ silent: true, deadlineMs: 20 })
    await run.sign(setTextData('alice', 'url', 'https://new.example'))
    const before = run.forgotten.length
    await run.tick()
    await run.tick()
    expect(run.forgotten.length).toBe(before + 2)
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
  })

  it('is given no read for a call whose result the browser cannot spell, and the names are dropped on the same back-off', async () => {
    const run = await rigOf()
    await run.sign(claimData('alice'))
    expect(run.told.map((one) => one.landing)).toEqual([undefined])
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
  })

  it('drops the name the call spells even when the chain that asked carries none', async () => {
    const run = await rigOf()
    await run.sign(setTextData('alice', 'url', 'https://new.example'), [])
    expect(run.told.map((one) => one.names)).toEqual([['alice.demo']])
    expect(run.forgotten).toEqual(['alice.demo'])
  })
})

describe('a series of declared calls signed at once', () => {
  it('tells the names of each declared step once the person confirmed the series, and follows the record the step leaves', async () => {
    resetNameCalls()
    const run = await rigOf({ text: 'https://old.example' })
    await sendSeries(run.fixture, seriesOf([transfer(), setText('alice')]))
    expect(run.told).toHaveLength(1)
    expect(run.told[0]?.names).toEqual(['alice.demo'])
    expect(run.told[0]?.landing).toBeTypeOf('function')
    expect(run.forgotten).toEqual(['alice.demo'])
    await run.tick()
    expect(run.ended).toEqual([])
    run.node.text = 'https://new.example'
    await run.tick()
    expect(run.ended).toEqual([true])
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.timers).toHaveLength(0)
  })

  it('tells each declared step, and no step that is no declared call', async () => {
    const run = await rigOf({ text: 'https://old.example' })
    await sendSeries(run.fixture, seriesOf([setText('alice'), transfer(), setText('bob', 'https://bob.example')]))
    expect(run.told.map((one) => one.names)).toEqual([['alice.demo'], ['bob.demo']])
  })

  it('tells nothing for a series the person rejected', async () => {
    const run = await rigOf()
    run.fixture.auto.answer = 'reject'
    await sendSeries(run.fixture, seriesOf([setText('alice')])).catch(() => undefined)
    expect(run.told).toEqual([])
    expect(run.forgotten).toEqual([])
  })
})

describe('a call that is refused is never told as a change', () => {
  it('is not told when the person declines', async () => {
    const run = await rigOf()
    run.fixture.auto.answer = 'reject'
    expect(await codeOf(run.sign(setTextData('alice', 'url', 'https://new.example')))).toBe('denied')
    expect(run.told).toEqual([])
  })

  it('is not told when the Account refuses to sign what the person confirmed', async () => {
    const run = await rigOf()
    run.fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'rejected' })
    expect(await codeOf(run.sign(setTextData('alice', 'url', 'https://new.example')))).toBe('denied')
    run.fixture.operate.mockResolvedValueOnce({ ok: false, reason: 'failed' })
    expect(await codeOf(run.sign(setTextData('alice', 'url', 'https://new.example')))).toBe('unavailable')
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
    const pending = run.sign(setTextData('alice', 'url', 'https://new.example'))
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
