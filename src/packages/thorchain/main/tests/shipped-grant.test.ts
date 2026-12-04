// test:changed reads src/main/integrations/ src/standards/
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import { grantsOf } from '../../../../main/integrations/planned-grants.js'
import { standardsWith } from '../../../../main/integrations/tests/plan-support.js'
import { seedShippedGrant } from '../../../../main/shipped-bundle/grants.js'
import type { ShippedGrantDeps } from '../../../../main/shipped-bundle/grants.js'
import { BROWSER_CALLS_GRANT_ID } from '../../../../standards/risk-table.js'
import { THORCHAIN_ORIGIN, THORNODE_DECLARATION } from '../../integration/declaration.js'
import { THORCHAIN_SHIPPED } from '../host-spec.js'

const standards = standardsWith()
const [THORNODE] = THORCHAIN_SHIPPED as readonly [(typeof THORCHAIN_SHIPPED)[number]]
const SERVERS = (THORNODE_DECLARATION.capabilities?.net?.https?.connect ?? []).map((server) => `net:${server}`)

function setup () {
  const held = new Map<string, IntegrationGrant>()
  const granted: Principal[] = []
  const deps: ShippedGrantDeps = {
    integrations: { grants: { get: (principal: string) => held.get(principal), put: (record: IntegrationGrant) => { held.set(record.principal, record) } } } as unknown as ShippedGrantDeps['integrations'],
    use: { grantPrincipal: (principal) => { granted.push(principal) }, forgetPrincipal: () => {} },
    standards,
    now: () => 99,
    log: () => {}
  }
  return { held, granted, deps }
}

describe('what the built-in THORChain node holds from the first start', () => {
  it('records the grant of its type, each operator it declares and the grant to answer the browser\'s own calls, all on, and uses no code', () => {
    const { deps, held, granted } = setup()
    expect(seedShippedGrant(THORNODE, deps)).toBe('seeded')
    const record = held.get(THORNODE.principal)
    expect(record).toMatchObject({ principal: THORNODE.principal, origin: THORCHAIN_ORIGIN, declarationId: THORNODE_DECLARATION.id, type: 'network-node', scope: 'browser', grantedAt: 99, providerOverrides: {} })
    expect(record?.grants.map((grant) => grant.id)).toEqual(['network-node', ...SERVERS, BROWSER_CALLS_GRANT_ID])
    expect(record?.grants.every((grant) => grant.on && !grant.optional)).toBe(true)
    expect(record?.uses).toEqual([])
    expect(granted).toEqual([THORNODE.principal])
  })

  it('holds the grants an install of the same declaration is asked for, as it answers them drawn', () => {
    const { deps, held } = setup()
    seedShippedGrant(THORNODE, deps)
    const asked = grantsOf({ ...THORNODE_DECLARATION, id: 'copy' }, standards)
    expect(held.get(THORNODE.principal)?.grants.map(({ id, risk, optional }) => ({ id, risk, optional }))).toEqual(asked.map(({ id, risk, optional }) => ({ id, risk, optional })))
  })

  it('holds a record that matches today\'s declaration as it is, so an operator the person turned off stays off', () => {
    const { deps, held, granted } = setup()
    seedShippedGrant(THORNODE, deps)
    const first = held.get(THORNODE.principal) as IntegrationGrant
    held.set(THORNODE.principal, { ...first, grants: first.grants.map((grant) => grant.id === SERVERS[1] ? { ...grant, on: false } : grant) })
    expect(seedShippedGrant(THORNODE, deps)).toBe('held')
    expect(held.get(THORNODE.principal)?.grants.find((grant) => grant.id === SERVERS[1])?.on).toBe(false)
    expect(granted).toHaveLength(1)
  })
})
