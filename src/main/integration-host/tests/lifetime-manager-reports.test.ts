// What a page-hosted integration says of how it stands (`orivonIntegration.condition`), counted or standing, as the lifetime manager keeps and shows it.
import { describe, expect, it } from 'vitest'
import { testPrincipal } from '../../../broker/policy/principal.js'
import { STRIKE_WINDOW_MS } from '../../../integrations/strikes.js'
import { createLifetimeManager } from '../lifetime-manager.js'
import type { LifetimeManager } from '../lifetime-manager.js'
import { ORIGIN, principalOf, rig, settle } from './lifetime-rig.js'
import type { Rig } from './lifetime-rig.js'

describe('what an integration says of how it stands', () => {
  const say = (manager: LifetimeManager, id: string, matter: string, words?: string): void => { manager.report(principalOf(id), matter, words) }

  it('makes the integration read as failing in its own words on the third report inside ten minutes, and not before', async () => {
    const { manager, time } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    say(manager, 'a', 'vaults', 'the operators disagree')
    time.at += 1_000
    say(manager, 'a', 'vaults', 'the operators disagree')
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    time.at += 1_000
    say(manager, 'a', 'vaults', 'the operators disagree')
    expect(manager.conditionOf(principalOf('a'))).toEqual({ status: 'failing', reason: 'Feed node says the operators disagree, 3 times', since: 100_000 + 2_000, strikes: 3 })
  })

  it('keeps the integration where the router has it: the host\'s own strikes decide that, and a report is none of them', async () => {
    const { manager } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    for (let times = 0; times < 5; times++) say(manager, 'a', 'vaults', 'the operators disagree')
    expect(manager.conditionOf(principalOf('a'))?.status).toBe('failing')
    expect(manager.skipped(principalOf('a'))).toBe(false)
    expect(manager.failing(principalOf('a'))).toBeUndefined()
    expect(manager.stateOf(principalOf('a'))).toBe('running')
    expect(manager.outcomes.asked(principalOf('a'))).toBe(true)
  })

  it('clears an id at once when it is reported with no words, whatever came before', async () => {
    const { manager, changes } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    for (let times = 0; times < 3; times++) say(manager, 'a', 'vaults', 'the operators disagree')
    expect(manager.conditionOf(principalOf('a'))?.status).toBe('failing')
    changes.length = 0
    say(manager, 'a', 'vaults')
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    expect(changes).toContain(principalOf('a'))
    // Reports that had not made it failing are forgotten too: the next two do not make a third.
    say(manager, 'a', 'vaults', 'a'); say(manager, 'a', 'vaults', 'b')
    say(manager, 'a', 'vaults')
    say(manager, 'a', 'vaults', 'c')
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
  })

  it('counts each id apart, so two matters reported twice make neither failing, and shows the one that has been failing longest', async () => {
    const { manager, time } = rig({ installed: ['a'] })
    say(manager, 'a', 'vaults', 'one'); say(manager, 'a', 'vaults', 'one')
    say(manager, 'a', 'quotes', 'two'); say(manager, 'a', 'quotes', 'two')
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    time.at += 1_000
    say(manager, 'a', 'quotes', 'two')
    time.at += 1_000
    say(manager, 'a', 'vaults', 'one')
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'failing', reason: 'Feed node says two, 3 times' })
  })

  it('forgets a report older than ten minutes, and tells the listeners when the failing ends with nobody reading', async () => {
    const { manager, time, timers, fire, changes } = rig({ installed: ['a'] })
    for (let times = 0; times < 3; times++) say(manager, 'a', 'vaults', 'down')
    expect(manager.conditionOf(principalOf('a'))?.status).toBe('failing')
    changes.length = 0
    time.at += STRIKE_WINDOW_MS + 10
    expect(timers.some((timer) => !timer.cancelled)).toBe(true)
    fire()
    expect(changes).toContain(principalOf('a'))
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
  })

  it('leaves the host\'s own failure to speak when both are failing', async () => {
    const { manager } = rig({ installed: ['a'] })
    for (let times = 0; times < 3; times++) say(manager, 'a', 'vaults', 'down')
    for (let times = 0; times < 3; times++) manager.strike(principalOf('a'), 'deadline', 'a test')
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'failing', reason: 'did not answer 3 times' })
  })

  it('drops a report that breaks a rule and says so in the log, never as a strike: a bad id, words that are no text, and a fifth id', async () => {
    const { manager, logs } = rig({ installed: ['a'] })
    say(manager, 'a', 'Bad Id', 'words')
    say(manager, 'a', '', 'words')
    say(manager, 'a', 'x'.repeat(33), 'words')
    say(manager, 'a', 'one', '')
    for (const matter of ['m1', 'm2', 'm3', 'm4']) say(manager, 'a', matter, 'down')
    say(manager, 'a', 'm5', 'down')
    const dropped = logs.filter((line) => line.includes('a condition was dropped'))
    expect(dropped).toHaveLength(5)
    expect(dropped[0]).toContain('its id is a lower-case letter')
    expect(dropped[3]).toContain('its words are plain text')
    expect(dropped[4]).toContain('4 ids hold reports already')
    expect(manager.failing(principalOf('a'))).toBeUndefined()
    // Clearing one makes room for the fifth.
    say(manager, 'a', 'm1')
    say(manager, 'a', 'm5', 'down')
    expect(logs.filter((line) => line.includes('a condition was dropped'))).toHaveLength(5)
  })

  it('cuts words to eighty characters, shown with an ellipsis, and cleans them as any text a person is shown', async () => {
    const { manager } = rig({ installed: ['a'] })
    for (let times = 0; times < 3; times++) say(manager, 'a', 'vaults', `  ${'w'.repeat(200)}\u202e\n`)
    const reason = (manager.conditionOf(principalOf('a')) as { reason: string }).reason
    expect(reason).toBe(`Feed node says ${'w'.repeat(79)}\u2026, 3 times`)
  })

  it('names an integration it knows no name for as this integration, and takes nothing for a principal that is no integration', async () => {
    const { manager } = rig({ installed: ['z'] })
    for (let times = 0; times < 3; times++) say(manager, 'z', 'vaults', 'down')
    expect(manager.conditionOf(principalOf('z'))).toMatchObject({ reason: 'This integration says down, 3 times' })
    for (let times = 0; times < 3; times++) manager.report('site:https://x.example', 'vaults', 'down')
    expect(manager.conditionOf('site:https://x.example' as never)).toBeUndefined()
  })

  it('forgets everything an integration said when it is removed', async () => {
    const { manager } = rig({ installed: ['a'] })
    for (let times = 0; times < 3; times++) say(manager, 'a', 'vaults', 'down')
    manager.forget(principalOf('a'))
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
  })
})

describe('what an integration says is wrong now', () => {
  const say = (manager: LifetimeManager, id: string, matter: string, words?: string): void => { manager.report(principalOf(id), matter, words, true) }
  const crash = (send: Rig['send'], id: string): void => { send(id, { kind: 'exit' }); send(id, { kind: 'down', reason: 'the renderer died', restarting: true }) }

  it('makes the integration read as failing at once, with its words and no count, and the moment it began', async () => {
    const { manager, time, changes } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    changes.length = 0
    say(manager, 'a', 'client', 'it could not start: no server answered')
    expect(manager.conditionOf(principalOf('a'))).toEqual({ status: 'failing', reason: 'Feed node says it could not start: no server answered', since: time.at, strikes: 1 })
    expect(changes).toContain(principalOf('a'))
  })

  it('keeps the moment the failing began when the same matter is said again in other words, and tells the listeners of the change only', async () => {
    const { manager, time, changes } = rig({ installed: ['a'] })
    say(manager, 'a', 'client', 'first')
    const began = time.at
    time.at += 5_000
    changes.length = 0
    say(manager, 'a', 'client', 'first')
    expect(changes).toEqual([])
    say(manager, 'a', 'client', 'second')
    expect(manager.conditionOf(principalOf('a'))).toEqual({ status: 'failing', reason: 'Feed node says second', since: began, strikes: 1 })
    expect(changes).toEqual([principalOf('a')])
  })

  it('stays failing past the ten minutes the counted reports last, and ends at once when the matter is cleared', async () => {
    const { manager, time, changes } = rig({ installed: ['a'] })
    say(manager, 'a', 'client', 'down')
    time.at += STRIKE_WINDOW_MS * 3
    expect(manager.conditionOf(principalOf('a'))?.status).toBe('failing')
    changes.length = 0
    manager.report(principalOf('a'), 'client', undefined)
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    expect(changes).toEqual([principalOf('a')])
  })

  it('lets a report of either kind replace what its id held, so counted reports begin again after a standing one and the other way round', async () => {
    const { manager } = rig({ installed: ['a'] })
    say(manager, 'a', 'client', 'down')
    manager.report(principalOf('a'), 'client', 'counted')
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    manager.report(principalOf('a'), 'client', 'counted')
    say(manager, 'a', 'client', 'down')
    manager.report(principalOf('a'), 'client', 'counted')
    manager.report(principalOf('a'), 'client', 'counted')
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    manager.report(principalOf('a'), 'client', 'counted')
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'failing', strikes: 3 })
  })

  it('counts among the four ids an integration may report under, and shows the matter that has been failing longest', async () => {
    const { manager, logs, time } = rig({ installed: ['a'] })
    say(manager, 'a', 'm1', 'one')
    time.at += 1_000
    for (const matter of ['m2', 'm3', 'm4']) say(manager, 'a', matter, 'down')
    say(manager, 'a', 'm5', 'down')
    expect(logs.filter((line) => line.includes('4 ids hold reports already'))).toHaveLength(1)
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ reason: 'Feed node says one' })
  })

  it('keeps the integration where the router has it, as every report does', async () => {
    const { manager } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    say(manager, 'a', 'client', 'down')
    expect(manager.skipped(principalOf('a'))).toBe(false)
    expect(manager.failing(principalOf('a'))).toBeUndefined()
    expect(manager.stateOf(principalOf('a'))).toBe('running')
    expect(manager.outcomes.asked(principalOf('a'))).toBe(true)
  })

  it('is kept while the browser starts a host again after a crash, and forgotten once the new document is up', async () => {
    const { manager, send, changes } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    send('a', { kind: 'up' })
    say(manager, 'a', 'client', 'it could not start')
    crash(send, 'a')
    expect(manager.stateOf(principalOf('a'))).toBe('starting')
    expect(manager.conditionOf(principalOf('a'))).toMatchObject({ status: 'failing', reason: 'Feed node says it could not start' })
    changes.length = 0
    send('a', { kind: 'up' })
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    expect(changes).toContain(principalOf('a'))
  })

  it('is forgotten when the host is put to sleep, or ended for good, since the document that said it is gone', async () => {
    const { manager, send } = rig({ installed: ['a', 'b'] })
    for (const id of ['a', 'b']) {
      await manager.start(principalOf(id))
      send(id, { kind: 'up' })
      say(manager, id, 'client', 'down')
    }
    // `a` is put to sleep: the pool says that the host exited as it had been told to, and the supervisor says no more.
    send('a', { kind: 'exit', planned: true })
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
    // `b` is stopped: the supervisor says it went down and will not start it again.
    send('b', { kind: 'exit' })
    send('b', { kind: 'down', reason: 'stopped', restarting: false })
    expect(manager.conditionOf(principalOf('b'))).toBeUndefined()
  })

  it('is forgotten when the integration is removed', async () => {
    const { manager } = rig({ installed: ['a'] })
    say(manager, 'a', 'client', 'down')
    manager.forget(principalOf('a'))
    expect(manager.conditionOf(principalOf('a'))).toBeUndefined()
  })

  it('leaves a host that says nothing to the strikes of its own: one crash reads as starting, not failing', async () => {
    const { manager, send } = rig({ installed: ['a'] })
    await manager.start(principalOf('a'))
    crash(send, 'a')
    expect(manager.conditionOf(principalOf('a'))).toEqual({ status: 'starting' })
  })
})

describe('the host that tests an update', () => {
  const tested = testPrincipal(ORIGIN, 'a') ?? ''

  it('is written about as an integration\'s host is, so a developer reads why a check refused: a break of the protocol, a function the page lacks, a condition it reports', () => {
    const { manager, logs } = rig({ installed: ['a'] })
    expect(tested).not.toBe('')
    manager.noteLack(tested, 'BTC_NET_0_1', ['getOutspend'])
    manager.strike(tested, 'malformed', 'getBalance answered something else')
    manager.report(tested, 'client', 'it could not start: no server answered', true)
    expect(logs).toContain(`[integration-host] ${tested}: its implementation of BTC_NET_0_1 lacks getOutspend, so BTC_NET_0_1 is not routed to it`)
    expect(logs).toContain(`[integration-host] ${tested}: getBalance answered something else`)
    expect(manager.lacksOf(tested)).toEqual([{ code: 'BTC_NET_0_1', missing: ['getOutspend'] }])
    expect(manager.conditionOf(tested)).toMatchObject({ status: 'failing', reason: expect.stringContaining('it could not start: no server answered') })
  })

  it('is stopped by no strike for a break of the protocol, is still put to sleep by its third crash, and is forgotten when its test ends', async () => {
    const { manager, pool, logs } = rig({ installed: ['a'] })
    for (let bad = 0; bad < 5; bad++) manager.strike(tested, 'malformed', 'getBalance answered something else')
    await settle()
    expect(manager.failing(tested)).toMatchObject({ kind: 'malformed' })
    expect(logs.some((line) => line.includes(`${tested} is failing`))).toBe(true)
    expect(pool.slept).toEqual([])
    manager.forget(tested)
    expect(manager.failing(tested)).toBeUndefined()
    expect(manager.lacksOf(tested)).toEqual([])
    const crashing = rig({ installed: ['a'] })
    for (let crashes = 1; crashes <= 3; crashes++) {
      crashing.manager.onEvent(tested, { kind: 'exit' })
      crashing.manager.onEvent(tested, { kind: 'down', reason: 'the renderer died', restarting: true })
      await settle()
      expect(crashing.pool.slept, `after crash ${String(crashes)}`).toEqual(crashes < 3 ? [] : [tested])
    }
  })

  it('writes nothing for a principal that is no integration\'s, installed or under test', () => {
    const { manager, logs } = rig({ installed: ['a'] })
    for (const other of ['https://offer.example', 'internal:browser', `integration:${ORIGIN}#a~test~test`, `integration:${ORIGIN}#Bad~test`]) {
      manager.noteLack(other, 'BTC_NET_0_1', ['getOutspend'])
      manager.strike(other, 'malformed', 'a test')
      manager.backgroundEnded(other, undefined)
    }
    expect(logs).toEqual([])
  })
})

describe('what an integration says of itself in a bug report', () => {
  it('is held to numbers and switches for the integration the registry says is an AI agent, and for no other', () => {
    const pool = { acquire: async () => { throw new Error('none') }, sleep: async () => {} }
    const manager = createLifetimeManager({ pool, specOf: () => null, installed: () => [], setTimer: () => () => {}, isAgent: (principal) => principal === principalOf('agent'), log: () => {} })
    for (const id of ['agent', 'node']) manager.reportFacts(principalOf(id), { site: 'mail.my-bank.example' }, undefined)
    expect(manager.statements().map(({ principal, facts }) => [principal, facts])).toEqual([[principalOf('node'), { site: 'mail.my-bank.example' }]])
    manager.reportFacts(principalOf('agent'), { 'calls.ok': 2 }, undefined)
    expect(manager.statements().find(({ principal }) => principal === principalOf('agent'))?.facts).toEqual({ 'calls.ok': 2 })
  })
})
