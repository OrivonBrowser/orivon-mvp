// The question the fronts put to the verifier host: refused until the host's answer is registered, and never answered with content
// or the engine by default.

import { afterEach, describe, expect, it } from 'vitest'
import { askNameOutcome, setNameOutcomeAsker } from '../name-outcome-asker.js'

afterEach(() => { setNameOutcomeAsker(undefined) })

describe('the name outcome asker', () => {
  it('rejects while no answer is registered, so no front sends a name anywhere it was not judged for', async () => {
    await expect(askNameOutcome('shop.orv')).rejects.toThrow()
  })

  it('gives the registered answer for the host asked about', async () => {
    const asked: string[] = []
    setNameOutcomeAsker(async (host) => { asked.push(host); return { kind: 'engine' } })
    expect(await askNameOutcome('shop.orv')).toEqual({ kind: 'engine' })
    expect(asked).toEqual(['shop.orv'])
  })

  it('rejects again once the answer is taken away', async () => {
    setNameOutcomeAsker(async () => ({ kind: 'content' }))
    setNameOutcomeAsker(undefined)
    await expect(askNameOutcome('shop.orv')).rejects.toThrow()
  })
})
