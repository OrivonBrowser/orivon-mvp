import { describe, expect, it, vi } from 'vitest'
import { countNameJudgement, nameJudgementReading, resetNameCalls } from '../../diagnostics/name-change-hook.js'
import { REGISTRY } from '../../integrations/tests/name-call-world.js'
import { nameChangeForgetter } from '../name-change-forget.js'
import type { NameLandingRead } from '../name-change-forget.js'
import { claimData, setTextData, worldOf } from './name-call-sheet-support.js'
import { SITE } from './wallet-fixture.js'

interface Timer { readonly run: () => void, readonly ms: number }

/** A signed call to the registry through the real sign flow, whose names are told to the real forgetter over a clock the test turns. */
async function signed (data: Uint8Array, over: { text?: string, silent?: boolean, deadlineMs?: number } = {}) {
  const node = { ...over }
  const { fixture, node: asked } = await worldOf(node)
  const forgotten: string[] = []
  const ended: boolean[] = []
  const timers: Timer[] = []
  const landings: (NameLandingRead | undefined)[] = []
  const told = nameChangeForgetter({ forget: (name) => { forgotten.push(name) }, later: (run, ms) => { timers.push({ run, ms }) }, ended: (seen) => { ended.push(seen); countNameJudgement('landed', seen ? 'seen' : 'not-seen-yet') } })
  ;(fixture.flow as { nameChanged?: unknown }).nameChanged = (names: readonly string[], landing: NameLandingRead | undefined) => { landings.push(landing); told(names, landing) }
  fixture.auto.answer = 'confirm'
  await fixture.call('ETH_0_1', 'signTransaction', [{ to: REGISTRY, data }], { tab: fixture.newTab(1), names: ['alice.demo'] })
  /** Runs the next timer and waits until the drop that follows the read has been made. */
  const tick = async (): Promise<void> => {
    const before = forgotten.length
    timers.shift()?.run()
    await vi.waitFor(() => { expect(forgotten.length).toBeGreaterThan(before) })
  }
  return { node, asked, forgotten, ended, timers, landings, tick }
}

describe('a signed call that sets a record is followed until the node answers the new record', () => {
  it('keeps dropping the names while the node answers the old record, and stops on the first read that answers the new one', async () => {
    resetNameCalls()
    const run = await signed(setTextData('alice', 'url', 'https://new.example'), { text: 'https://old.example' })
    // The name is dropped when the call is signed, and a first read is waiting.
    expect(run.landings).toHaveLength(1)
    expect(run.landings[0]).toBeTypeOf('function')
    const dropped = run.forgotten.length
    expect(dropped).toBeGreaterThan(0)
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
    run.node.text = 'https://new.example'
    await run.tick()
    expect(run.ended).toEqual([true])
    expect(run.timers).toHaveLength(0)
    expect(nameJudgementReading().landed).toEqual({ seen: 1, 'not-seen-yet': 0 })
    // Each read asked the registry's declared view of the key, for the site the call was made for.
    const reads = run.asked.asked.filter((read) => read.fn === 'call').slice(-2)
    expect(reads).toHaveLength(2)
    expect(reads.every((read) => read.to.toLowerCase() === REGISTRY && read.options.onBehalfOf === SITE)).toBe(true)
  })

  it('does not take the old record the person had set to be the new one, nor the empty record', async () => {
    const run = await signed(setTextData('alice', 'url', 'https://new.example'), { text: '' })
    await run.tick()
    run.node.text = 'https://old.example'
    await run.tick()
    expect(run.ended).toEqual([])
  })

  it('goes on while the node is silent, and drops the names each time all the same', async () => {
    const run = await signed(setTextData('alice', 'url', 'https://new.example'), { silent: true, deadlineMs: 20 })
    const before = run.forgotten.length
    await run.tick()
    await run.tick()
    expect(run.forgotten.length).toBe(before + 2)
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
  })

  it('is given no read for a call whose result the browser cannot spell, and the names are dropped on the same back-off', async () => {
    const run = await signed(claimData('alice'))
    expect(run.landings).toEqual([undefined])
    expect(run.timers).toHaveLength(1)
    await run.tick()
    expect(run.ended).toEqual([])
    expect(run.timers).toHaveLength(1)
  })
})
