// A later leg may come up hours after its sheet, or after a relaunch, when no price is kept: a limit on fees is judged by prices read again.
import { describe, expect, it } from 'vitest'
import { NO_RULES } from '../../../payments/rules.js'
import { planOf } from './payments-fixture.js'
import { rig, TWO } from './runner-rig.js'

describe('a later leg of a payment under a limit on fees', () => {
  it('reads the prices again before a later leg is judged by a limit on fees, and stops only when they stay unread', async () => {
    const run = async (answersAt: number): Promise<{ outcome: unknown, reads: number }> => {
      let reads = 0
      const ctx = rig({
        rules: { ...NO_RULES, ethereum: [{ kind: 'max-fee', limit: '1000' }] },
        ruleContext: (unit) => ({ unit, priceFee: () => reads >= answersAt ? 1n : undefined }),
        readPrices: async () => { reads += 1; if (reads < answersAt) throw new Error('no node answers') }
      })
      const begun = ctx.runner.begin(planOf(TWO))
      await ctx.runner.settled()
      return { outcome: begun.ok && await begun.outcome, reads }
    }
    expect(await run(1)).toEqual({ outcome: 'paid', reads: 1 })
    expect(await run(3)).toEqual({ outcome: 'paid', reads: 3 })
    const never = await run(Number.MAX_SAFE_INTEGER)
    expect(never.outcome).toBe('failed')
    expect(never.reads).toBeLessThan(10)
  })
})
