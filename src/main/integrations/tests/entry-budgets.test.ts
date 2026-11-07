// An integration's page changes the daily budget of a metered group the integration holds: the integration is the one the page names by
// id (never a principal), the request is checked, and the broker is asked only for that integration's own principal.
import { describe, expect, it, vi } from 'vitest'
import { MAX_DAILY_BUDGET } from '../../../broker/grants/code-grant-storage.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { BudgetSettings } from '../../standards/budget-rows.js'
import { entryCommands } from '../entry-commands.js'
import type { DetailFacts } from '../entry-detail.js'
import type { IntegrationsService } from '../integrations-service.js'

const PRINCIPAL = integrationPrincipal('https://model.example', 'one') ?? ''
const service = { entries: () => [{ id: 'https://model.example#one', principal: PRINCIPAL, type: 'network-node' }, { id: 'builtin', type: 'network-node' }], grants: { get: () => undefined } } as unknown as IntegrationsService
const request = { code: 'LLM_0_1', group: 'respond', dailyBudget: 40_000 }

function commands (held = true) {
  const set = vi.fn(() => held)
  const budgets: BudgetSettings = { rowsFor: () => [], set }
  return { commands: entryCommands(service, { budgets } as unknown as DetailFacts, () => {}), set }
}

describe('EntryCommands.setBudget', () => {
  it('changes the budget of the integration\'s own principal', () => {
    const { commands: wired, set } = commands()
    expect(wired.setBudget('https://model.example#one', request)).toEqual({ ok: true })
    expect(set).toHaveBeenCalledWith(PRINCIPAL, request)
  })

  it('refuses an integration the registry does not hold, one with no principal, and a grant it does not hold', () => {
    const { commands: wired, set } = commands()
    expect(wired.setBudget('https://nobody.example#x', request)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(wired.setBudget('builtin', request)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(set).not.toHaveBeenCalled()
    expect(commands(false).commands.setBudget('https://model.example#one', request)).toEqual({ ok: false, reason: 'invalid-request' })
  })

  it.each([
    ['a budget of zero', { dailyBudget: 0 }],
    ['a fraction', { dailyBudget: 2.5 }],
    ['a budget over the ceiling', { dailyBudget: MAX_DAILY_BUDGET + 1 }],
    ['a budget as text', { dailyBudget: '40000' }],
    ['a code that is not a standard code', { code: 'x y' }],
    ['a group that is not a name', { group: '' }]
  ])('refuses %s without asking the broker', (_name, over) => {
    const { commands: wired, set } = commands()
    expect(wired.setBudget('https://model.example#one', { ...request, ...over })).toEqual({ ok: false, reason: 'invalid-request' })
    expect(set).not.toHaveBeenCalled()
  })

  it('is unavailable without budgets wired, and failed when the broker throws', () => {
    expect(entryCommands(service, {} as DetailFacts, () => {}).setBudget('https://model.example#one', request)).toEqual({ ok: false, reason: 'unavailable' })
    const failing: BudgetSettings = { rowsFor: () => [], set: () => { throw new Error('boom') } }
    expect(entryCommands(service, { budgets: failing } as unknown as DetailFacts, () => {}).setBudget('https://model.example#one', request)).toEqual({ ok: false, reason: 'failed' })
  })
})
