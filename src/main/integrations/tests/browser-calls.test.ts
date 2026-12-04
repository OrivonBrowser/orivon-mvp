// A network node may answer the browser's own calls: the codes only the browser calls (Boltz, THORChain) are provided by an installed
// node as they are by the one Orivon ships, and the node is asked for one grant that says so. Nothing in these tests names a package.
import { describe, expect, it } from 'vitest'
import type { Integration, NetworkNodeIntegration } from '../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { BROWSER_CALLS_GRANT_ID, BROWSER_CALLS_WORDS, integrationGrantRisk } from '../../../standards/risk-table.js'
import { browserCallsGrew, browserCallsOf } from '../browser-calls.js'
import { governanceRefusals } from '../code-governance.js'
import { grantsOf } from '../planned-grants.js'
import { standardsWith } from './plan-support.js'
import { ORIGIN, nodeDeclaration } from './support.js'

const standards = standardsWith()
const view = standards.view
const codesOf = (declaration: Integration): string[] => governanceRefusals(declaration, ORIGIN, view).map((refusal) => refusal.code)
const moduleOf = (code: string): StandardModule => OFFICIAL_MODULES.find((module) => module.code === code) as StandardModule

/** A copy of the node declaration of the official modules that a package ships: a page node that names the one server it reaches. */
const installedCopy = (code: string, server: string): NetworkNodeIntegration => ({ type: 'network-node', id: 'copy', name: 'COPY', codes: [code], entry: 'node.html', net: [{ server, why: 'Answers the browser\'s own payments.' }] })
const BROWSER_ONLY_NODE_CODES = ['BOLTZ_NET_0_1', 'THORNODE_NET_0_1'] as const

describe('an installed copy of a node the browser ships, for a code only the browser calls', () => {
  it.each(BROWSER_ONLY_NODE_CODES)('passes the checks on who may provide %s', (code) => {
    expect(view.isBrowserOnly(code)).toBe(true)
    expect(codesOf(installedCopy(code, 'node.example:443'))).toEqual([])
  })

  it.each(BROWSER_ONLY_NODE_CODES)('is asked for the grant to answer the browser\'s own calls, with what %s says the node learns', (code) => {
    const grants = grantsOf(installedCopy(code, 'node.example:443'), standards)
    expect(grants.map((grant) => grant.id)).toEqual(['network-node', 'net:node.example:443', BROWSER_CALLS_GRANT_ID])
    const asked = grants.find((grant) => grant.id === BROWSER_CALLS_GRANT_ID)
    const groups = view.describe(code)?.groups ?? []
    expect(asked).toMatchObject({ words: BROWSER_CALLS_WORDS, optional: false, own: true, covers: [code] })
    expect(asked?.risk).toBe(Math.max(integrationGrantRisk('payment'), ...groups.map((group) => group.risk)))
    expect(asked?.risk).toBeGreaterThanOrEqual(6)
    expect(asked?.detail?.split('\n')).toEqual(groups.map((group) => `It learns ${group.learns}.`))
  })

  it('has the shipped modules\' own words under the grant, whatever the code', () => {
    const boltz = browserCallsOf(nodeDeclaration('n', ['BOLTZ_NET_0_1']), view)
    expect(boltz?.detail).toContain('It learns the invoice, so who is paid and how much')
    expect(browserCallsOf(nodeDeclaration('n', ['THORNODE_NET_0_1']), view)?.detail).toContain('It learns that the browser follows a deposit, and its transaction id')
  })

  it('is one grant for a node that provides both, listing both codes and each line once', () => {
    const both = browserCallsOf(nodeDeclaration('n', ['BOLTZ_NET_0_1', 'THORNODE_NET_0_1', 'BTC_NET_0_1']), view)
    expect(both?.codes).toEqual(['BOLTZ_NET_0_1', 'THORNODE_NET_0_1'])
    const lines = both?.detail.split('\n') ?? []
    expect(new Set(lines).size).toBe(lines.length)
    expect(lines.length).toBe((view.describe('BOLTZ_NET_0_1')?.groups.length ?? 0) + (view.describe('THORNODE_NET_0_1')?.groups.length ?? 0))
    expect(grantsOf(nodeDeclaration('n', ['BOLTZ_NET_0_1', 'THORNODE_NET_0_1']), standards).filter((grant) => grant.id === BROWSER_CALLS_GRANT_ID)).toHaveLength(1)
  })

  it('is raised to the highest group of the codes it covers', () => {
    const boltz = moduleOf('BOLTZ_NET_0_1')
    const swap = boltz.groups.swap as StandardModule['groups'][string]
    const high = { ...boltz, code: 'HIGH_NET_0_1@bisq.eth', groups: { ...boltz.groups, swap: { ...swap, risk: 9 } } } as unknown as StandardModule
    const raised = standardsWith([high])
    expect(codesOf(nodeDeclaration('n', ['HIGH_NET_0_1@bisq.eth']))).toEqual([])
    expect(grantsOf(nodeDeclaration('n', ['HIGH_NET_0_1@bisq.eth']), raised).find((grant) => grant.id === BROWSER_CALLS_GRANT_ID)?.risk).toBe(9)
  })
})

describe('what else is browser-only stays the browser\'s alone', () => {
  it('refuses a network node that provides a browser-only code of another kind, as before', () => {
    expect(view.isBrowserOnly('PASSWORD_0_1')).toBe(true)
    expect(codesOf(nodeDeclaration('n', ['PASSWORD_0_1']))).toEqual(['core-answered'])
    expect(codesOf(nodeDeclaration('n', ['ACCOUNT_0_1']))).toEqual(['wrong-kind'])
    expect(codesOf(nodeDeclaration('n', ['FACILITATOR_0_1']))).toEqual(['wrong-kind'])
    expect(codesOf(nodeDeclaration('n', ['PROTOCOL_0_1']))).toEqual(['wrong-kind'])
  })

  it('refuses an integration of another type that provides the code of a node, and draws it no grant', () => {
    for (const type of ['crypto', 'name-resolution', 'data-gathering'] as const) {
      const declaration = { ...nodeDeclaration('n', ['BOLTZ_NET_0_1']), type, ...(type === 'name-resolution' ? { namespaces: ['.x'] } : type === 'data-gathering' ? { records: ['arw'] } : {}) } as unknown as Integration
      expect(browserCallsOf(declaration, view), type).toBeUndefined()
    }
    expect(codesOf({ type: 'crypto', id: 'c', name: 'C', codes: ['BOLTZ_NET_0_1'], entry: 'crypto.html' })).toEqual(['wrong-kind'])
  })

  it('draws no grant for a node whose codes the browser does not call alone', () => {
    expect(browserCallsOf(nodeDeclaration('n', ['BTC_NET_0_1', 'ETH_PRICE_0_1']), view)).toBeUndefined()
    expect(grantsOf(nodeDeclaration('n', ['BTC_NET_0_1']), standards).map((grant) => grant.id)).toEqual(['network-node'])
  })

})

describe('asking again at an update', () => {
  const installed = nodeDeclaration('n', ['BTC_NET_0_1'])

  it('is asked when the offered node covers a code the accepted one did not list', () => {
    expect(browserCallsGrew(installed, ['BOLTZ_NET_0_1'])).toBe(true)
    expect(browserCallsGrew(nodeDeclaration('n', ['BOLTZ_NET_0_1']), ['BOLTZ_NET_0_1', 'THORNODE_NET_0_1'])).toBe(true)
  })

  it('is not asked when every code it covers was accepted, or none is covered', () => {
    expect(browserCallsGrew(nodeDeclaration('n', ['BOLTZ_NET_0_1', 'BTC_NET_0_1']), ['BOLTZ_NET_0_1'])).toBe(false)
    expect(browserCallsGrew(installed, undefined)).toBe(false)
    expect(browserCallsGrew(installed, [])).toBe(false)
  })

  it('reads a declaration that was not a network node as holding none', () => {
    expect(browserCallsGrew({ type: 'search', id: 's', name: 'S', url: 'https://s.example/?q=%s' }, ['BOLTZ_NET_0_1'])).toBe(true)
  })
})

describe('the registry the checks read', () => {
  it('holds the two modules as browser-only, kind network-node', () => {
    const only = createStandardRegistry(OFFICIAL_MODULES).list().filter((module) => module.browserOnly === true && module.kind === 'network-node').map((module) => module.code)
    expect(only).toEqual(expect.arrayContaining([...BROWSER_ONLY_NODE_CODES]))
  })
})
