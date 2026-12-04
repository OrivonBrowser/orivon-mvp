// The reach of a network node, a tunnel and data gathering follows their `net` as a protocol's does: no list is the reach of the type, a list is the
// servers it names that the person holds on, and an empty list is none. One read for every type that opens connections.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { egressReach, egressReachKey, holdsEgress, hostEgress } from '../egress-grant.js'
import { ORIGIN, grantFor, installed, seeded } from './support.js'

const A = 'api.a.example:443'
const B = 'api.b.example:443'
const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
const need = (server: string, optional = false): { server: string, optional?: boolean, why: string } => ({ server, ...(optional ? { optional: true } : {}), why: `Reaches ${server}.` })

const TYPES: ReadonlyArray<readonly [string, (net?: readonly { server: string, optional?: boolean, why: string }[]) => Integration, string]> = [
  ['network-node', (net) => ({ type: 'network-node', id: 'thing', name: 'Thing', codes: ['BTC_NET_0_1'], ...(net === undefined ? {} : { net }) }), 'BTC_NET_0_1'],
  ['tunnel', (net) => ({ type: 'tunnel', id: 'thing', name: 'Thing', kinds: ['tcp'], ...(net === undefined ? {} : { net }) }), 'browser'],
  ['data-gathering', (net) => ({ type: 'data-gathering', id: 'thing', name: 'Thing', records: ['arw'], entry: 'index.html', ...(net === undefined ? {} : { net }) }), 'arw']
]

function held (declaration: Integration, key: string, ...on: readonly string[]): Parameters<typeof holdsEgress>[0] {
  const entries: readonly IntegrationEntry[] = seeded(installed(declaration, key))
  const needs = 'net' in declaration ? declaration.net ?? [] : []
  const record: IntegrationGrant = grantFor(declaration, ORIGIN, { grants: [{ id: declaration.type, risk: 5, optional: false, on: true }, ...needs.map((each) => ({ id: `net:${each.server}`, risk: 5, optional: each.optional === true, on: on.includes(each.server) }))] })
  return { entries: () => entries, grants: { get: (principal: string) => principal === record.principal ? record : undefined } as never }
}

describe.each(TYPES)('the reach of %s', (_type, declare, key) => {
  it('is the reach of its type while it lists no server', () => {
    const service = held(declare(), key)
    expect(egressReach(service, principalOf('thing'))).toEqual({})
    expect(egressReachKey(service, principalOf('thing'))).toBe('type')
    expect(hostEgress(service, principalOf('thing'))).toEqual({ egress: true, reach: 'type' })
  })

  it('is none for an empty list, whatever the type holds', () => {
    const service = held(declare([]), key)
    expect(egressReach(service, principalOf('thing'))).toBeUndefined()
    expect(holdsEgress(service, principalOf('thing'))).toBe(false)
    expect(egressReachKey(service, principalOf('thing'))).toBe('none')
  })

  it('is the servers of the needs held, in the order the declaration lists them, and no more', () => {
    const declaration = declare([need(A), need(B, true)])
    expect(egressReach(held(declaration, key, B, A), principalOf('thing'))).toEqual({ servers: [A, B] })
    expect(egressReach(held(declaration, key, A), principalOf('thing'))).toEqual({ servers: [A] })
    expect(hostEgress(held(declaration, key, A), principalOf('thing'))).toEqual({ egress: true, reach: `servers:${A}`, servers: [A] })
  })

  it('is none while no need is held, however the type is switched', () => {
    const service = held(declare([need(A, true)]), key)
    expect(holdsEgress(service, principalOf('thing'))).toBe(false)
  })

  it('is none when the declaration of the row cannot be read: it says nothing about its servers', () => {
    const entries = seeded(installed(declare(), key)).map(({ declaration: _declaration, ...entry }) => entry)
    const record = grantFor(declare(), ORIGIN)
    expect(egressReach({ entries: () => entries, grants: { get: () => record } as never }, principalOf('thing'))).toBeUndefined()
  })
})
