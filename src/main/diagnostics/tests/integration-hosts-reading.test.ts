import { describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { FACTS } from './report-fixtures.js'

describe('the hosts integrations run in, in a report', () => {
  const diagnostics = buildDiagnostics(FACTS)

  it('states each host by its kind, whether it runs in the background, its source and its state, and the last host the machine\'s memory put to sleep with the free memory and the line it saw', () => {
    expect(diagnostics.integrationHosts).toEqual(FACTS.integrationHosts)
    expect(Object.keys(diagnostics.integrationHosts)).toEqual(['hosts', 'lastSlept', 'owes'])
    expect(Object.keys(diagnostics.integrationHosts.hosts[0] ?? {})).toEqual(['kind', 'background', 'source', 'state', 'route'])
    expect(Object.keys(diagnostics.integrationHosts.lastSlept ?? {})).toEqual(['kind', 'freeMb', 'lineMb'])
    const none = buildDiagnostics({ ...FACTS, integrationHosts: { hosts: FACTS.integrationHosts.hosts, owes: { hosts: 0, spaces: 0 } } }).integrationHosts
    expect(Object.keys(none)).toEqual(['hosts', 'owes'])
  })

  it('copies only those fields of a host and of a sleep decision, so a reader that knows more cannot put a principal, a site or a name in a report', () => {
    const host = { kind: 'page', background: false, source: 'installed', state: 'live', route: 'own', principal: 'integration:https://private.example#node', origin: 'https://private.example', name: 'My node' }
    const slept = { kind: 'page', freeMb: 410, lineMb: 1638, principal: 'integration:https://private.example#node' }
    const stated = buildDiagnostics({ ...FACTS, integrationHosts: { hosts: [host], lastSlept: slept, owes: { hosts: 0, spaces: 0 } } }).integrationHosts
    expect(stated.hosts).toEqual([{ kind: 'page', background: false, source: 'installed', state: 'live', route: 'own' }])
    expect(stated.lastSlept).toEqual({ kind: 'page', freeMb: 410, lineMb: 1638 })
  })

  it('states what the browser still owes the hosts as two whole counts, and nothing a reader that knows more could add: a host, a stamp, a site or a time', () => {
    expect(diagnostics.integrationHosts.owes).toEqual({ hosts: 2, spaces: 5 })
    const wider = { hosts: 3, spaces: 7, host: 'integration:https://private.example#node', stamp: 'AbCdEfGh', site: 'https://private.example', since: '2026-12-11T10:00:00Z' }
    const stated = buildDiagnostics({ ...FACTS, integrationHosts: { hosts: [], owes: wider } }).integrationHosts.owes
    expect(stated).toEqual({ hosts: 3, spaces: 7 })
    expect(Object.keys(stated)).toEqual(['hosts', 'spaces'])
    expect(JSON.stringify(stated)).not.toMatch(/private|AbCdEfGh|2026/)
    // A count that is not a whole number above zero is stated as none.
    expect(buildDiagnostics({ ...FACTS, integrationHosts: { hosts: [], owes: { hosts: -1, spaces: 1.5 } } }).integrationHosts.owes).toEqual({ hosts: 0, spaces: 0 })
  })
})
