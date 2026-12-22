import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { createBuiltinHealth } from '../../../integrations/builtin-health.js'
import { createOwnConditions } from '../../../integrations/own-conditions.js'
import { builtIn, seeded } from '../../../integrations/tests/support.js'
import { registerModelConditions } from '../model-conditions.js'
import type { RowCondition } from '../rows.js'
import type { NewBuiltIn } from '../../../../integrations/registry-edit.js'

const ID = 'model-0123456789ab'
const ROW: NewBuiltIn = { builtIn: true, id: `builtin:${ID}`, type: 'network-node', key: 'LLM_0_1', name: 'My service', provides: ['LLM_0_1'], installedAt: 5 }

/** The health of `entries[0]` once a service of connections registered its condition: `condition` is what the service answers for the row. */
function healthOf (condition: () => RowCondition | undefined, entries: readonly IntegrationEntry[] = seeded(ROW)) {
  const ownConditions = createOwnConditions()
  registerModelConditions(ownConditions, { conditionOf: (rowId) => rowId === ROW.id ? condition() : undefined, onChange: () => () => {} })
  const health = createBuiltinHealth({
    ownConditions,
    waitWordsOf: () => undefined,
    entries: () => entries,
    revocationOf: () => undefined,
    hasProvider: () => true,
    onChange: () => () => {},
    now: () => 1000
  })
  return () => health.healthOf(entries[0] as IntegrationEntry)
}

describe('the health of a model connection', () => {
  it('works until a call fails it, and works again once it answers', () => {
    let condition: RowCondition | undefined
    const of = healthOf(() => condition)
    expect(of()).toEqual({ status: 'working' })
    condition = { state: 'failing', words: 'The service did not answer.', since: 40, strikes: 2 }
    expect(of()).toEqual({ status: 'failing', reason: 'The service did not answer.', since: 40, strikes: 2 })
    condition = undefined
    expect(of()).toEqual({ status: 'working' })
  })

  it('waits for the person when the key is missing or refused, in the words of the failure', () => {
    const of = healthOf(() => ({ state: 'needs-sign-in', words: 'The key was refused.', since: 40, strikes: 1 }))
    expect(of()).toEqual({ status: 'needs-setup', reason: 'The key was refused.' })
  })

  it('reads a spent plan or balance as failing, with the words and the moment it began', () => {
    const of = healthOf(() => ({ state: 'usage-limit', words: 'The plan or the balance is spent.', since: 40, strikes: 1 }))
    expect(of()).toEqual({ status: 'failing', reason: 'The plan or the balance is spent.', since: 40, strikes: 1 })
  })

  it('reads a built-in row that is no connection\'s as any other', () => {
    const other = builtIn('other', 'network-node', 'LLM_0_1', { provides: ['LLM_0_1'] })
    const entries = seeded(other)
    const of = healthOf(() => ({ state: 'failing', words: 'No.', since: 1, strikes: 1 }), entries)
    expect(of()).toEqual({ status: 'working' })
  })

  it('leaves a row to the service that answers for it when another service of connections has no word', () => {
    const ownConditions = createOwnConditions()
    registerModelConditions(ownConditions, { conditionOf: () => undefined, onChange: () => () => {} })
    registerModelConditions(ownConditions, { conditionOf: () => ({ state: 'failing', words: 'Down.', since: 3, strikes: 1 }), onChange: () => () => {} })
    expect(ownConditions.read(seeded(ROW)[0] as IntegrationEntry)).toEqual({ status: 'failing', reason: 'Down.', since: 3, strikes: 1 })
  })
})
