import { describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { FACTS } from './report-fixtures.js'

describe('the hosts integrations run in, in a report', () => {
  const diagnostics = buildDiagnostics(FACTS)

  it('states the hosts integrations run in by kind, pool and cost against each pool\'s budget, with the last refusal and the last host put to sleep for room', () => {
    expect(diagnostics.integrationHosts).toEqual(FACTS.integrationHosts)
    expect(Object.keys(diagnostics.integrationHosts.pools)).toEqual(['background', 'on-demand'])
    expect(Object.keys(diagnostics.integrationHosts.pools.background.hosts[0] ?? {})).toEqual(['kind', 'costMb', 'source', 'state'])
    expect(Object.keys(diagnostics.integrationHosts.lastSlept ?? {})).toEqual(['pool', 'kind', 'costMb', 'usedMb', 'budgetMb', 'forKind', 'forCostMb'])
    const none = buildDiagnostics({ ...FACTS, integrationHosts: { pools: FACTS.integrationHosts.pools } }).integrationHosts
    expect(Object.keys(none)).toEqual(['pools'])
  })

  it('copies only those fields of a host and of a room decision, so a reader that knows more cannot put a principal, a site or a name in a report', () => {
    const host = { kind: 'page', costMb: 24, source: 'installed', state: 'live', principal: 'integration:https://private.example#node', origin: 'https://private.example', name: 'My node' }
    const room = { pool: 'on-demand', kind: 'page', costMb: 24, usedMb: 160, budgetMb: 160, principal: 'integration:https://private.example#node' }
    const stated = buildDiagnostics({ ...FACTS, integrationHosts: { pools: { background: { budgetMb: 256, usedMb: 0, hosts: [] }, 'on-demand': { budgetMb: 160, usedMb: 24, hosts: [host] } }, lastRefused: room, lastSlept: room } }).integrationHosts
    expect(stated.pools['on-demand'].hosts).toEqual([{ kind: 'page', costMb: 24, source: 'installed', state: 'live' }])
    expect(stated.lastRefused).toEqual({ pool: 'on-demand', kind: 'page', costMb: 24, usedMb: 160, budgetMb: 160 })
    expect(stated.lastSlept).toEqual(stated.lastRefused)
  })
})
