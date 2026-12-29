import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createBuiltinHealth } from '../builtin-health.js'
import type { SubsystemContext } from '../../registry.js'
import { createOwnConditions, failing, needsSetup, ownConditionsOf, STARTING, WORKING } from '../own-conditions.js'
import type { OwnCondition } from '../own-conditions.js'
import { builtIn, seeded } from './support.js'

const [ALPHA, BETA] = seeded(builtIn('alpha', 'network-node', 'BTC_NET_0_1'), builtIn('beta', 'network-node', 'ETH_NET_0_1')) as [IntegrationEntry, IntegrationEntry]

/** A fixture service that runs the row it is made for, with the word it says of it. */
function service (entry: IntegrationEntry, word: () => ReturnType<OwnCondition['read']>, extra: Partial<OwnCondition> = {}): OwnCondition {
  return { matches: (each) => each.id === entry.id, read: word, ...extra }
}

describe('the conditions a service registers for the rows it runs', () => {
  it('answers a row from the registration that matches it, and has no word about a row none matches', () => {
    const conditions = createOwnConditions()
    conditions.register(service(ALPHA, () => STARTING))
    expect(conditions.read(ALPHA)).toEqual({ status: 'starting' })
    expect(conditions.read(BETA)).toBeUndefined()
  })

  it('reads the registration each time it is asked, so a change of what the service knows is seen at once', () => {
    const conditions = createOwnConditions()
    let word = failing('it stopped', 5, 3)
    conditions.register(service(ALPHA, () => word))
    expect(conditions.read(ALPHA)).toEqual({ status: 'failing', reason: 'it stopped', since: 5, strikes: 3 })
    word = needsSetup('no address')
    expect(conditions.read(ALPHA)).toEqual({ status: 'needs-setup', reason: 'no address' })
  })

  it('goes to the next registration that matches when the first has no word', () => {
    const conditions = createOwnConditions()
    conditions.register(service(ALPHA, () => undefined))
    conditions.register(service(ALPHA, () => WORKING))
    expect(conditions.read(ALPHA)).toEqual({ status: 'working' })
    conditions.register(service(ALPHA, () => STARTING))
    expect(conditions.read(ALPHA)).toEqual({ status: 'working' })
  })

  it('stops answering once the registration is removed, and tells the listeners', () => {
    const conditions = createOwnConditions()
    let told = 0
    conditions.onChange(() => { told += 1 })
    const remove = conditions.register(service(ALPHA, () => STARTING))
    expect(told).toBe(1)
    remove()
    expect(told).toBe(2)
    expect(conditions.read(ALPHA)).toBeUndefined()
    remove()
    expect(told).toBe(2)
  })

  it('tells the listeners each time a registered service says its word may have changed, and no more once the registration is removed', () => {
    const conditions = createOwnConditions()
    const heard = new Set<() => void>()
    const remove = conditions.register(service(ALPHA, () => WORKING, { onChange: (listener) => { heard.add(listener); return () => { heard.delete(listener) } } }))
    let told = 0
    conditions.onChange(() => { told += 1 })
    for (const listener of [...heard]) listener()
    expect(told).toBe(1)
    remove()
    expect(heard.size).toBe(0)
  })

  it('keeps hearing a registration that stays when another one leaves, though both are given the same source of changes', () => {
    const conditions = createOwnConditions()
    const heard = new Set<() => void>()
    const source = (listener: () => void): (() => void) => { heard.add(listener); return () => { heard.delete(listener) } }
    conditions.register(service(ALPHA, () => WORKING, { onChange: source }))
    const remove = conditions.register(service(BETA, () => WORKING, { onChange: source }))
    let told = 0
    conditions.onChange(() => { told += 1 })
    remove()
    told = 0
    for (const listener of [...heard]) listener()
    expect(told).toBe(1)
  })

  it('leaves out of the listed view a registration marked not to be told to sites', () => {
    const conditions = createOwnConditions()
    conditions.register(service(ALPHA, () => failing('a payment is stuck', 1, 1), { listed: false }))
    conditions.register(service(BETA, () => STARTING))
    expect(conditions.read(ALPHA)).toMatchObject({ status: 'failing' })
    expect(conditions.listed.read(ALPHA)).toBeUndefined()
    expect(conditions.listed.read(BETA)).toEqual({ status: 'starting' })
  })

  it('is what a row\'s health starts from, and a registration made after the first read changes the health and announces it', () => {
    const conditions = createOwnConditions()
    const entries = seeded(builtIn('alpha', 'network-node', 'BTC_NET_0_1'))
    const health = createBuiltinHealth({ ownConditions: conditions, waitWordsOf: () => undefined, entries: () => entries, revocationOf: () => undefined, hasProvider: () => true, onChange: () => () => {}, now: () => 10 })
    let told = 0
    health.onChange(() => { told += 1 })
    const row = entries[0] as IntegrationEntry
    expect(health.healthOf(row)).toEqual({ status: 'working' })
    conditions.register({ matches: () => true, read: () => needsSetup('no address in Settings') })
    expect(told).toBe(1)
    expect(health.healthOf(row)).toEqual({ status: 'needs-setup', reason: 'no address in Settings' })
    expect(health.serves(row)).toBe(false)
  })
})

describe('the registry of a process', () => {
  it('is made the first time anything asks and is the same for everything that asks after, whichever started first', () => {
    const ctx = {} as SubsystemContext
    const first = ownConditionsOf(ctx)
    expect(ownConditionsOf(ctx)).toBe(first)
    expect(ownConditionsOf({} as SubsystemContext)).not.toBe(first)
  })
})
