import { describe, expect, it, vi } from 'vitest'
import { ADDRESSES_NOT_REACHABLE, ADDRESSES_REFUSED, ADDRESSES_UNKNOWN, addressesQuestion, addressesStep } from '../address-steps.js'
import type { AddressOutcome } from '../address-steps.js'
import type { DeleteStep } from '../delete-site-data.js'
import { Told } from '../delete-site-data.js'

// The question's entry for a site's lasting IPFS addresses, as the Delete acts on it: ticked deletes, unticked keeps and counts, and a Delete that may have
// left a key says so.

/** What the step threw, or undefined when it did not. */
const failureOf = async (step: DeleteStep, origin: string): Promise<unknown> => await Promise.resolve(step.run(origin)).then(() => undefined, (error: unknown) => error)

const SITE = 'https://garden.example'
const INTEGRATION = 'integration:https://garden.example#feed'

function rig (options: { chosen: boolean, principals?: readonly string[], outcomes?: Record<string, AddressOutcome>, blocked?: boolean }) {
  const forget = vi.fn(async (principal: string): Promise<AddressOutcome> => options.outcomes?.[principal] ?? 'gone')
  const kept = vi.fn()
  const principalsOf = vi.fn(() => options.principals ?? [SITE])
  const step = addressesStep({ chosen: options.chosen, blocked: () => options.blocked ?? false, principalsOf, forget, kept })
  return { step, forget, kept, principalsOf }
}

describe('the step for the lasting IPFS addresses of a site', () => {
  it('is named for what it forgets', () => {
    expect(rig({ chosen: true }).step.name).toBe('lasting IPFS addresses')
  })

  it('deletes the keys of every principal of the site when ticked, and counts nothing as kept', async () => {
    const { step, forget, kept, principalsOf } = rig({ chosen: true, principals: [SITE, INTEGRATION] })
    await expect(step.run(SITE)).resolves.toBeUndefined()
    expect(principalsOf).toHaveBeenCalledWith(SITE)
    expect(forget.mock.calls.map(([principal]) => principal)).toEqual([SITE, INTEGRATION])
    expect(kept).not.toHaveBeenCalled()
  })

  it('deletes nothing when unticked, and counts how many principals kept theirs', async () => {
    const { step, forget, kept } = rig({ chosen: false, principals: [SITE, INTEGRATION] })
    await step.run(SITE)
    expect(forget).not.toHaveBeenCalled()
    expect(kept).toHaveBeenCalledExactlyOnceWith(2)
  })

  it('does nothing for a site with no lasting address, ticked or not', async () => {
    for (const chosen of [true, false]) {
      const { step, forget, kept } = rig({ chosen, principals: [] })
      await step.run(SITE)
      expect(forget).not.toHaveBeenCalled()
      expect(kept).not.toHaveBeenCalled()
    }
  })

  it('tells that the keys stay and are deleted by Orivon later when the node could not be asked, after trying every principal', async () => {
    const { step, forget } = rig({ chosen: true, principals: [SITE, INTEGRATION], outcomes: { [SITE]: 'not-reachable' } })
    const failure = await failureOf(step, SITE)
    expect(failure).toBeInstanceOf(Told)
    expect((failure as Told).sentence).toBe(ADDRESSES_NOT_REACHABLE)
    expect(forget).toHaveBeenCalledTimes(2)
  })

  it('tells that deleting again tries once more when the node refused, and says both when both happened', async () => {
    const refused = await failureOf(rig({ chosen: true, outcomes: { [SITE]: 'failed' } }).step, SITE)
    expect((refused as Told).sentence).toBe(ADDRESSES_REFUSED)
    const both = await failureOf(rig({ chosen: true, principals: [SITE, INTEGRATION], outcomes: { [SITE]: 'failed', [INTEGRATION]: 'not-reachable' } }).step, SITE)
    expect((both as Told).sentence).toBe(`${ADDRESSES_NOT_REACHABLE} ${ADDRESSES_REFUSED}`)
  })

  it('fails with a sentence, ticked or not, and asks nothing, while the record of who made an address cannot be used', async () => {
    for (const chosen of [true, false]) {
      const { step, forget, principalsOf } = rig({ chosen, blocked: true })
      const failure = await failureOf(step, SITE)
      expect((failure as Told).sentence).toBe(ADDRESSES_UNKNOWN)
      expect(forget).not.toHaveBeenCalled()
      expect(principalsOf).not.toHaveBeenCalled()
    }
  })
})

describe('what the question says of the lasting IPFS addresses of a site', () => {
  const ask = async (options: { isPrivate?: boolean, principals?: readonly string[], count?: number | undefined }) => {
    const count = vi.fn(async () => options.count)
    const principalsOf = vi.fn(() => options.principals ?? [SITE])
    return { answer: await addressesQuestion({ isPrivate: options.isPrivate ?? false, principalsOf, count }, SITE), count, principalsOf }
  }

  it('lists them with how many when the node could say', async () => {
    const { answer, count } = await ask({ principals: [SITE, INTEGRATION], count: 3 })
    expect(answer).toEqual({ count: 3 })
    expect(count).toHaveBeenCalledWith([SITE, INTEGRATION])
  })

  it('lists them without a count when the node could not say, rather than saying none', async () => {
    expect((await ask({ count: undefined })).answer).toEqual({})
  })

  it('says nothing for a site that made none, and does not ask the node', async () => {
    const { answer, count } = await ask({ principals: [], count: 5 })
    expect(answer).toBeUndefined()
    expect(count).not.toHaveBeenCalled()
  })

  it('says nothing when the node says there are none, since there is nothing to decide', async () => {
    expect((await ask({ count: 0 })).answer).toBeUndefined()
  })

  it('says nothing in a private window, and asks nothing', async () => {
    const { answer, count, principalsOf } = await ask({ isPrivate: true, count: 4 })
    expect(answer).toBeUndefined()
    expect(count).not.toHaveBeenCalled()
    expect(principalsOf).not.toHaveBeenCalled()
  })
})
