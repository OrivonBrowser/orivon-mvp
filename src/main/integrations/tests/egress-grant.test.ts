import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { holdsEgress } from '../egress-grant.js'
import { REACH_CLASS_BY_TYPE } from '../reach-tables.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, grantFor, installed, nodeDeclaration, seeded } from './support.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'

const node = nodeDeclaration('node', ['BTC_NET_0_1'])
const principalOf = (id: string, origin = ORIGIN): string => integrationPrincipal(origin, id) ?? ''

function serviceOf (entries: readonly IntegrationEntry[], ...records: IntegrationGrant[]): Parameters<typeof holdsEgress>[0] {
  return { entries: () => entries, grants: { get: (principal: string) => records.find((record) => record.principal === principal) } as never }
}

describe('whether an installed integration may reach the network now', () => {
  it('does, for a Network node whose row is on and whose record holds the grant of its type', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1'))

    expect(holdsEgress(serviceOf(entries, grantFor(node)), principalOf('node'))).toBe(true)
  })

  it('does not, without a record', () => {
    expect(holdsEgress(serviceOf(seeded(installed(node, 'BTC_NET_0_1'))), principalOf('node'))).toBe(false)
  })

  it('does not, when the person switched its grant off', () => {
    const off = grantFor(node, ORIGIN, { grants: [{ id: 'network-node', risk: 8, optional: false, on: false }] })

    expect(holdsEgress(serviceOf(seeded(installed(node, 'BTC_NET_0_1')), off), principalOf('node'))).toBe(false)
  })

  it('does not, when every row of it is off', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1')).map((entry) => ({ ...entry, state: 'off' as const }))

    expect(holdsEgress(serviceOf(entries, grantFor(node)), principalOf('node'))).toBe(false)
  })

  it('does not, when the record is of another type than the row', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1'))
    const stale = grantFor(node, ORIGIN, { type: 'crypto' })

    expect(holdsEgress(serviceOf(entries, stale), principalOf('node'))).toBe(false)
  })

  it('does not, for a type that never reaches the network, whatever its record says', () => {
    const logic = cryptoDeclaration('monero')

    expect(holdsEgress(serviceOf(seeded(installed(logic, 'XMR_0_1')), grantFor(logic)), principalOf('monero'))).toBe(false)
  })

  it('does not, for a built-in or a principal nobody installed', () => {
    const entries = seeded(installed(node, 'BTC_NET_0_1'))
    const service = serviceOf(entries, grantFor(node), grantFor(node, OTHER_ORIGIN))

    expect(holdsEgress(service, principalOf('node', OTHER_ORIGIN))).toBe(false)
    expect(holdsEgress(service, 'https://site.example')).toBe(false)
  })
})

describe('the seal of an AI agent', () => {
  const agent = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' } as const

  it('is a type of the logic class, which has no network of its own', () => {
    expect(REACH_CLASS_BY_TYPE['ai-agent']).toBe('logic')
  })

  it('never holds the network, whichever grant its record carries or switches on', () => {
    const entries = seeded(installed(agent, 'ai-agent'))
    const everything = grantFor(agent, ORIGIN, { grants: ['ai-agent', 'network-node', 'data-gathering', 'tunnel'].map((id) => ({ id, risk: 9, optional: false, on: true })) })

    expect(holdsEgress(serviceOf(entries, everything), principalOf('helper'))).toBe(false)
  })
})
