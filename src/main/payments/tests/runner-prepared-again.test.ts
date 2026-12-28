// A later leg that waited for its signature, over a closed sheet or a relaunch, is asked only for what still stands: one whose quote ended, or whose steps the
// facilitator held in memory and lost, is prepared again first, and one paid by a deposit is asked as it was prepared while that deposit may be sent.
import { describe, expect, it } from 'vitest'
import { closes, fakeExecutor, fakeFacilitator, legOf, NOW, PAYEE, planOf } from './payments-fixture.js'
import { rig } from './runner-rig.js'

/** A facilitator that holds what it prepared in memory alone, as an installed one does: a new one, as after a relaunch, holds nothing. */
function forgetful (deposit?: { readonly to: string, readonly sendBy: number }): ReturnType<typeof fakeFacilitator> {
  const facilitator = fakeFacilitator({ mechanisms: ['transfer', 'swap', 'lightning'] })
  const prepare = facilitator.prepare
  let holds = false
  return Object.assign(facilitator, {
    prepare: async (...args: Parameters<typeof prepare>) => { holds = true; return { ...await prepare(...args), ...(deposit === undefined ? {} : { deposit }) } },
    holds: () => holds
  })
}

describe('a later leg that is asked again', () => {
  it('prepares a parked Lightning leg again when its quote ended, as any other', async () => {
    const executor = fakeExecutor('fake', { start: (_input, call) => { if (call === 2 || call === 3) closes() } })
    const ctx = rig({ executors: [executor], facilitator: fakeFacilitator({ mechanisms: ['transfer', 'swap', 'lightning'] }) })
    ctx.runner.begin(planOf([legOf(false), legOf(true, 'fake', { mechanism: 'lightning' })]))
    await ctx.runner.settled()
    expect(ctx.facilitator.prepared).toHaveLength(1)
    executor.script = {}
    ctx.clock.at = NOW + 7_200_000
    const quote = ctx.facilitator.quote
    ctx.facilitator.quote = async (request) => (await quote(request)).map((leg) => ({ ...leg, mechanism: 'lightning', expiresAt: ctx.clock.at + 600_000 }))
    expect(ctx.runner.askAgain(ctx.runner.view().items[0]?.id as string)).toBe(true)
    await ctx.runner.settled()
    expect(ctx.facilitator.prepared).toHaveLength(2)
    expect(executor.started).toHaveLength(4)
  })

  it.each(['transfer', 'lightning'] as const)('prepares a later %s leg again at a relaunch inside its quote, since its steps are gone, and asks it once', async (mechanism) => {
    const first = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call > 1) closes() } })], facilitator: forgetful() })
    first.runner.begin(planOf([legOf(false), legOf(true, 'fake', { mechanism })]))
    await first.runner.settled()
    expect(first.facilitator.prepared).toHaveLength(1)
    first.runner.stop()
    const executor = fakeExecutor()
    const second = rig({ dir: first.dir, executors: [executor], facilitator: forgetful() })
    second.clock.at = NOW + 60_000
    second.runner.resume()
    await second.runner.settled()
    expect(second.facilitator.prepared).toHaveLength(1)
    expect(executor.started).toHaveLength(1)
    expect(second.runner.view().items).toEqual([])
  })

  it('asks a later leg paid by a deposit as it was prepared while that deposit may still be sent, and prepares it again after', async () => {
    for (const [after, prepared] of [[60_000, 0], [3_600_000, 0], [7_200_000, 1]] as const) {
      const given = { to: PAYEE, sendBy: NOW + 7_000_000 }
      const first = rig({ executors: [fakeExecutor('fake', { start: (_input, call) => { if (call > 1) closes() } })], facilitator: forgetful(given) })
      first.runner.begin(planOf([legOf(false), legOf(true, 'fake', { mechanism: 'lightning' })]))
      await first.runner.settled()
      first.runner.stop()
      const executor = fakeExecutor()
      const facilitator = forgetful(given)
      const second = rig({ dir: first.dir, executors: [executor], facilitator })
      second.clock.at = NOW + after
      const quote = facilitator.quote
      facilitator.quote = async (request) => (await quote(request)).map((leg) => ({ ...leg, mechanism: 'lightning', expiresAt: NOW + after + 600_000 }))
      second.runner.resume()
      await second.runner.settled()
      expect(facilitator.prepared, String(after)).toHaveLength(prepared)
      expect(executor.started.map((input) => input.prepared.deposit)).toEqual([given])
    }
  })
})
