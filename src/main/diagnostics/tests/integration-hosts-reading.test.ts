import { describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { FACTS } from './report-fixtures.js'

describe('the hosts integrations run in, in a report', () => {
  const diagnostics = buildDiagnostics(FACTS)

  it('states each host by its kind, whether it runs in the background, its source and its state, and the last host the machine\'s memory put to sleep with the free memory and the line it saw', () => {
    expect(diagnostics.integrationHosts).toEqual(FACTS.integrationHosts)
    expect(Object.keys(diagnostics.integrationHosts)).toEqual(['hosts', 'lastSlept'])
    expect(Object.keys(diagnostics.integrationHosts.hosts[0] ?? {})).toEqual(['kind', 'background', 'source', 'state', 'route'])
    expect(Object.keys(diagnostics.integrationHosts.lastSlept ?? {})).toEqual(['kind', 'freeMb', 'lineMb'])
    const none = buildDiagnostics({ ...FACTS, integrationHosts: { hosts: FACTS.integrationHosts.hosts } }).integrationHosts
    expect(Object.keys(none)).toEqual(['hosts'])
  })

  it('copies only those fields of a host and of a sleep decision, so a reader that knows more cannot put a principal, a site or a name in a report', () => {
    const host = { kind: 'page', background: false, source: 'installed', state: 'live', route: 'own', principal: 'integration:https://private.example#node', origin: 'https://private.example', name: 'My node' }
    const slept = { kind: 'page', freeMb: 410, lineMb: 1638, principal: 'integration:https://private.example#node' }
    const stated = buildDiagnostics({ ...FACTS, integrationHosts: { hosts: [host], lastSlept: slept } }).integrationHosts
    expect(stated.hosts).toEqual([{ kind: 'page', background: false, source: 'installed', state: 'live', route: 'own' }])
    expect(stated.lastSlept).toEqual({ kind: 'page', freeMb: 410, lineMb: 1638 })
  })
})
