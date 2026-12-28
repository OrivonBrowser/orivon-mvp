import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { endedUnsent } from '../error-marks.js'
import { failedSaying } from '../failure-words.js'
import { addressHeld, createStandardRouter, isAddressHeld, isProviderCrash, isUnreadableAnswer } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const SITE = 'https://bisq.eth'
const never = new AbortController().signal

function routerOf (answer: () => unknown) {
  const provider: CodeProvider = { id: 'p', name: 'p', where: 'here', codes: [NET], call: async () => await Promise.resolve(answer()) }
  return createStandardRouter({
    registry: createStandardRegistry([moduleJson() as StandardModule]).asView(),
    providers: { providersFor: () => [provider], coreFor: () => [] },
    now: Date.now
  })
}

const caught = async (answer: () => unknown): Promise<Error> => await routerOf(answer).call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never).then(() => new Error('resolved'), (error: Error) => error)

describe('an answer the router could not read', () => {
  it('is marked, so a caller that sends something can tell it from a refusal a provider made', async () => {
    const unreadable = await caught(() => 'a string for a height')
    expect((unreadable as { code?: string }).code).toBe('invalid')
    expect(isUnreadableAnswer(unreadable)).toBe(true)
  })

  it('is not the mark of an invalid a provider raised itself', async () => {
    const refused = await caught(() => { throw fail('invalid', 'a refusal') })
    expect((refused as { code?: string }).code).toBe('invalid')
    expect(isUnreadableAnswer(refused)).toBe(false)
  })
})

describe('a provider that crashed', () => {
  it('leaves the `unavailable` the router ends with marked, because what it was asked may have been done', async () => {
    const crashed = await caught(() => { throw new Error('socket hang up') })
    expect((crashed as { code?: string }).code).toBe('unavailable')
    expect(isProviderCrash(crashed)).toBe(true)
  })

  it('is not the mark of an `unavailable` a provider raised itself, which says nothing was done', async () => {
    const declined = await caught(() => { throw fail('unavailable', 'no node here') })
    expect((declined as { code?: string }).code).toBe('unavailable')
    expect(isProviderCrash(declined)).toBe(false)
  })

  it('marks nothing on an answer that was read', async () => {
    expect(isProviderCrash(await caught(() => 'a string for a height'))).toBe(false)
  })
})


describe('a limit that is the end of a wait for an address', () => {
  it('stays marked on the `limit` the router passes on, because the router raises other limits of its own', async () => {
    const held = await caught(() => { throw addressHeld(fail('limit', 'an earlier transaction is in the way')) })
    expect((held as { code?: string }).code).toBe('limit')
    expect(isAddressHeld(held)).toBe(true)
  })

  it('is not the mark of a `limit` a provider raised for another reason', async () => {
    const other = await caught(() => { throw fail('limit', 'too many reads') })
    expect((other as { code?: string }).code).toBe('limit')
    expect(isAddressHeld(other)).toBe(false)
  })
})

describe('an unavailable that ends a write its integration said sent and kept nothing', () => {
  /** Two providers in the person's order: the first fails as `first` says, the second counts the calls it is handed. */
  function twoProviders (first: () => unknown) {
    const handed = { second: 0 }
    const one: CodeProvider = { id: 'one', name: 'one', where: 'here', codes: [NET], call: async () => await Promise.resolve(first()) }
    const two: CodeProvider = { id: 'two', name: 'two', where: 'here', codes: [NET], call: async () => { handed.second += 1; return 7 } }
    const router = createStandardRouter({
      registry: createStandardRegistry([moduleJson() as StandardModule]).asView(),
      providers: { providersFor: () => [one, two], coreFor: () => [] },
      now: Date.now
    })
    const ask = async (): Promise<unknown> => await router.call({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] }, never).catch((error: Error) => error)
    return { handed, ask }
  }

  it('ends the walk there and tells the asker its words, so no provider after it is handed the call', async () => {
    const { handed, ask } = twoProviders(() => { throw endedUnsent(failedSaying('one: the node is down')) })
    expect(await ask()).toMatchObject({ code: 'unavailable', message: 'one: the node is down' })
    expect(handed.second).toBe(0)
  })

  it('is no mark of an unavailable a provider raised with words, which walks on to the next provider', async () => {
    const { handed, ask } = twoProviders(() => { throw failedSaying('one: the node is down') })
    expect(await ask()).toBe(7)
    expect(handed.second).toBe(1)
  })
})
