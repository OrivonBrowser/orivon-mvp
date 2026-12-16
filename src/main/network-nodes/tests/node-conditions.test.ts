import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { createOwnConditions } from '../../integrations/own-conditions.js'
import { builtIn, seeded } from '../../integrations/tests/support.js'
import { networkNodeRows, registerNodeConditions } from '../builtins.js'
import { createNodeConditions } from '../node-conditions.js'

describe('how the nodes of the main process are doing', () => {
  it('fails a node after three failures, tells the listener, and clears it with one answer', () => {
    let now = 1000
    const conditions = createNodeConditions(() => now)
    const changes: number[] = []
    conditions.onChange(() => { changes.push(now) })
    const node = conditions.reporter('builtin:node-a')
    node.failed()
    node.failed()
    expect(conditions.failingOf('builtin:node-a')).toBeUndefined()
    now = 2000
    node.failed()
    expect(conditions.failingOf('builtin:node-a')).toMatchObject({ since: 2000, strikes: 3, reason: 'did not answer 3 times' })
    expect(conditions.failingOf('another')).toBeUndefined()
    node.answered()
    expect(conditions.failingOf('builtin:node-a')).toBeUndefined()
    expect(changes).toEqual([2000, 2000])
  })
})

describe('the condition of the rows of the nodes of the main process', () => {
  const rows = (): readonly IntegrationEntry[] => seeded(...networkNodeRows(), builtIn('other', 'network-node', 'BTC_NET_0_1'))
  const row = (entries: readonly IntegrationEntry[], id: string): IntegrationEntry => entries.find((entry) => entry.id === id) as IntegrationEntry

  it('lists no row: every node is an integration run in an integration host', () => {
    expect(networkNodeRows()).toEqual([])
  })

  it('has no word about a row that is not a node of the main process', () => {
    const conditions = createOwnConditions()
    registerNodeConditions(conditions, createNodeConditions())
    expect(conditions.read(row(rows(), 'builtin:other'))).toBeUndefined()
  })

  it('tells the registry when a node fails', () => {
    const record = createNodeConditions()
    const conditions = createOwnConditions()
    registerNodeConditions(conditions, record)
    let told = 0
    conditions.onChange(() => { told += 1 })
    const node = record.reporter('builtin:node-a')
    node.failed()
    node.failed()
    node.failed()
    expect(told).toBe(1)
  })
})
