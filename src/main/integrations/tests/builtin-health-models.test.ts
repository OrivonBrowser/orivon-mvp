import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { rowOf } from '../../standards/model-providers/model-service.js'
import type { RowCondition } from '../../standards/model-providers/model-service.js'
import { createBuiltinHealth, nounFor } from '../builtin-health.js'
import { builtIn, seeded } from './support.js'

const ID = 'model-0123456789ab'
const ROW = rowOf({ id: ID, kind: 'openai-compatible', name: 'My service', baseUrl: 'https://api.example.test/v1', billing: 'per-request', models: [], addedAt: 5, refreshedAt: 5 })

function healthOf (condition: () => RowCondition | undefined, entries: readonly IntegrationEntry[] = seeded(ROW)) {
  const health = createBuiltinHealth({
    settings: { get: () => undefined },
    lightClient: { view: () => ({ state: 'synced', summary: '' }), forcedOff: () => false },
    ipfs: { state: () => ({ state: 'ready', peers: 1 }) },
    swarm: { state: () => ({ state: 'ready', peers: 1 }) },
    nym: { state: () => ({ state: 'idle' }) },
    entries: () => entries,
    revocationOf: () => undefined,
    hasProvider: () => true,
    modelCondition: (rowId) => rowId === ROW.id ? condition() : undefined,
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

  it('is named a language model in the words of a row that uses LLM_0_1 and finds none', () => {
    expect(nounFor('LLM_0_1')).toBe('language model')
  })
})
