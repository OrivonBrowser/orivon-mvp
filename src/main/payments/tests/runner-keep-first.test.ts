// What a person needs to get coins back is on disk before anything is signed: the facilitator's note and the key's index.
import { describe, expect, it } from 'vitest'
import { fakeExecutor, legOf, planOf } from './payments-fixture.js'
import { rig, TWO } from './runner-rig.js'
import { disk, KEEP, legKeyOf } from './step-rig.js'

const legsIn = (file: string): Array<{ prepared?: { keep?: string, key?: unknown } }> => (JSON.parse(file) as { payments: Array<{ legs: Array<{ prepared?: { keep?: string, key?: unknown } }> }> }).payments[0]?.legs ?? []

const noted = (at: number): Parameters<typeof planOf>[1] => {
  const leg = TWO[at] as ReturnType<typeof legOf>
  return { first: { input: leg.input, output: leg.output, fee: leg.fee, target: 'bc1qlock', keep: KEEP, key: legKeyOf } }
}

describe('what a later step needs, before the first signature', () => {
  it('is in the file when the first leg is started', async () => {
    const seen: unknown[] = []
    let file = (): string => ''
    const executor = fakeExecutor('fake', { start: () => { seen.push(legsIn(file())[0]?.prepared) } })
    const run = rig({ executors: [executor] })
    file = run.file
    run.runner.begin(planOf([legOf(true)], noted(1)))
    await run.runner.settled()
    expect(seen).toEqual([expect.objectContaining({ keep: KEEP, key: legKeyOf })])
  })

  it('is in the file when a later leg is started', async () => {
    const seen: unknown[] = []
    let file = (): string => ''
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2) seen.push(legsIn(file())[1]?.prepared) } })
    const run = rig({ executors: [executor] })
    file = run.file
    Object.assign(run.facilitator, { prepare: async (leg: ReturnType<typeof legOf>) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: 'bc1qlock', keep: KEEP, key: legKeyOf }) })
    run.runner.begin(planOf(TWO))
    await run.runner.settled()
    expect(seen).toEqual([expect.objectContaining({ keep: KEEP, key: legKeyOf })])
  })

  it('signs nothing for a first leg the disk refuses to record', () => {
    const executor = fakeExecutor()
    const run = rig({ executors: [executor] })
    disk.refuse(run.dir)
    try {
      expect(run.runner.begin(planOf([legOf(true)], noted(1)))).toEqual({ ok: false, reason: 'unwritable' })
    } finally { disk.allow(run.dir) }
    expect(executor.started).toEqual([])
  })

  it('signs nothing for a later leg the disk refuses to record', async () => {
    let dir = ''
    const executor = fakeExecutor()
    const run = rig({ executors: [executor] })
    dir = run.dir
    Object.assign(run.facilitator, {
      prepare: async (leg: ReturnType<typeof legOf>) => {
        disk.refuse(dir)
        return { input: leg.input, output: leg.output, fee: leg.fee, target: 'bc1qlock', keep: KEEP, key: legKeyOf }
      }
    })
    run.runner.begin(planOf(TWO))
    try { await run.runner.settled() } finally { disk.allow(dir) }
    expect(executor.started).toHaveLength(1)
  })
})
