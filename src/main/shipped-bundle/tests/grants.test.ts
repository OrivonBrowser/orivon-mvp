// test:changed reads src/main/integrations/ src/packages/
import { describe, expect, it } from 'vitest'
import { BITCOIN_DECLARATION, ETHEREUM_CODE, NODES_ORIGIN, PRICES_DECLARATION } from '../../../packages/nodes/integration/declaration.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { capabilityGrantId } from '../../integrations/planned-grants.js'
import { standardsWith } from '../../integrations/tests/plan-support.js'
import type { ShippedIntegration } from '../shipped.js'
import { seedShippedGrant, seedShippedGrants } from '../grants.js'
import type { ShippedGrantDeps } from '../grants.js'

const standards = standardsWith()
/** Two shipped integrations of one origin, one that declares servers as patterns of a capability kind and uses no code and one that declares none and uses a code: the declarations of the nodes package stand in for what a package ships. */
const shipped = (declaration: ShippedIntegration['declaration'], rowId: string): ShippedIntegration =>
  ({ name: `fixture-${declaration.id}`, rowId, origin: NODES_ORIGIN, declaration, principal: integrationPrincipal(NODES_ORIGIN, declaration.id) as Principal, spec: () => null })
const BITCOIN = shipped(BITCOIN_DECLARATION, 'builtin:fixture-bitcoin')
const PRICES = shipped(PRICES_DECLARATION, 'builtin:fixture-prices')
const SHIPPED = [BITCOIN, PRICES]
/** The one kind the Bitcoin node's servers are patterns of: the row of `capabilities.net.https.connect`. */
const KINDS = [capabilityGrantId('https.connect')]

function setup (over: { readonly put?: (record: IntegrationGrant) => void, readonly standards?: ShippedGrantDeps['standards'] } = {}) {
  const held = new Map<string, IntegrationGrant>()
  const granted: Array<{ principal: Principal, answer: { groups: Array<{ code: string, groups: string[] }> } }> = []
  const forgotten: Principal[] = []
  const logged: string[] = []
  const deps: ShippedGrantDeps = {
    integrations: { grants: { get: (principal: string) => held.get(principal), put: over.put ?? ((record: IntegrationGrant) => { held.set(record.principal, record) }) } } as unknown as ShippedGrantDeps['integrations'],
    use: { grantPrincipal: (principal, _plan, answer) => { granted.push({ principal, answer: answer as never }) }, forgetPrincipal: (principal) => { forgotten.push(principal) } },
    standards: over.standards ?? standards,
    now: () => 99,
    log: (message) => { logged.push(message) }
  }
  return { held, granted, forgotten, logged, deps }
}

describe('what a shipped integration that declares the servers it reaches and uses no code holds from the first start', () => {
  it('records the grant of its type and the row of each capability kind its servers are patterns of as on, as an install accepted as drawn would, and uses no code', () => {
    const { deps, held, granted } = setup()
    expect(seedShippedGrant(BITCOIN, deps)).toBe('seeded')
    const record = held.get(BITCOIN.principal)
    expect(record).toMatchObject({ principal: BITCOIN.principal, origin: NODES_ORIGIN, declarationId: BITCOIN_DECLARATION.id, type: 'network-node', scope: 'browser', declarationHash: declarationHashOf(BITCOIN_DECLARATION), grantedAt: 99, providerOverrides: {} })
    expect(record?.grants.map((grant) => grant.id)).toEqual(['network-node', ...KINDS])
    expect(record?.grants.every((grant) => grant.on && !grant.optional)).toBe(true)
    expect(record?.uses).toEqual([])
    expect(granted).toHaveLength(1)
    expect(granted[0]?.principal).toBe(BITCOIN.principal)
  })

  it('holds a record that matches today\'s declaration as it is, so a kind the person turned off stays off', () => {
    const { deps, held, granted } = setup()
    seedShippedGrant(BITCOIN, deps)
    const first = held.get(BITCOIN.principal) as IntegrationGrant
    held.set(BITCOIN.principal, { ...first, grants: first.grants.map((grant) => grant.id === KINDS[0] ? { ...grant, on: false } : grant) })
    expect(seedShippedGrant(BITCOIN, deps)).toBe('held')
    expect(held.get(BITCOIN.principal)?.grants.find((grant) => grant.id === KINDS[0])?.on).toBe(false)
    expect(granted).toHaveLength(1)
  })

  it('brings a record of another declaration up to date as an accepted update would: a kind it newly names arrives on, one it no longer names goes', () => {
    const { deps, held, forgotten } = setup()
    seedShippedGrant(BITCOIN, deps)
    const first = held.get(BITCOIN.principal) as IntegrationGrant
    held.set(BITCOIN.principal, { ...first, declarationHash: 'f'.repeat(64), grants: [...first.grants.filter((grant) => grant.id !== KINDS[0]), { id: 'capability:tcp.connect', risk: 5, optional: false, on: true }] })
    expect(seedShippedGrant(BITCOIN, deps)).toBe('updated')
    const record = held.get(BITCOIN.principal)
    expect(record?.grants.map((grant) => grant.id)).toEqual(['network-node', ...KINDS])
    expect(record?.grants.find((grant) => grant.id === KINDS[0])?.on).toBe(true)
    expect(record?.declarationHash).toBe(declarationHashOf(BITCOIN_DECLARATION))
    expect(forgotten).toEqual([BITCOIN.principal])
  })
})

describe('what a shipped integration that declares no server and uses a code holds from the first start', () => {
  it('records the grant of its type and every group of the code it uses, and no server', () => {
    const { deps, held, granted } = setup()
    expect(seedShippedGrant(PRICES, deps)).toBe('seeded')
    const record = held.get(PRICES.principal)
    expect(record).toMatchObject({ principal: PRICES.principal, origin: NODES_ORIGIN, declarationId: PRICES_DECLARATION.id, type: 'network-node', declarationHash: declarationHashOf(PRICES_DECLARATION) })
    expect(record?.grants.map((grant) => grant.id)).toEqual(['network-node'])
    expect(record?.uses.map((use) => use.code)).toEqual([ETHEREUM_CODE])
    expect(record?.uses[0]?.groups.length).toBeGreaterThan(0)
    expect(granted[0]?.answer.groups).toEqual(record?.uses.map((use) => ({ code: use.code, groups: use.groups })))
  })

  it('keeps a group the person turned off, and records nothing while the browser describes none of the codes it uses', () => {
    const { deps, held } = setup()
    seedShippedGrant(PRICES, deps)
    const first = held.get(PRICES.principal) as IntegrationGrant
    const use = first.uses[0] as IntegrationGrant['uses'][number]
    held.set(PRICES.principal, { ...first, declarationHash: 'f'.repeat(64), uses: [{ code: use.code, groups: [] }] })
    expect(seedShippedGrant(PRICES, deps)).toBe('updated')
    expect(held.get(PRICES.principal)?.uses).toEqual([{ code: use.code, groups: [] }])

    const empty = { view: { describe: () => undefined, lookup: () => null, groupsFor: () => [], functionsFor: () => [], isBrowserOnly: () => false } } as unknown as ShippedGrantDeps['standards']
    const bare = setup({ standards: empty })
    expect(seedShippedGrant(PRICES, bare.deps)).toBe('failed')
    expect(bare.held.size).toBe(0)
    expect(bare.logged.join('\n')).toContain('describes none of the codes it uses')
  })
})

describe('the grant of every shipped integration of a list', () => {
  it('is seeded for each, with the grant ledger told once for each principal', () => {
    const { deps, held, granted } = setup()
    expect(seedShippedGrants(SHIPPED, deps)).toEqual(['seeded', 'seeded'])
    expect([...held.keys()].sort()).toEqual([BITCOIN.principal, PRICES.principal].sort())
    expect(granted.map((each) => each.principal).sort()).toEqual([BITCOIN.principal, PRICES.principal].sort())
    expect(seedShippedGrants(SHIPPED, deps)).toEqual(['held', 'held'])
  })

  it('leaves nothing half-written when the record cannot be kept', () => {
    const { deps, granted, forgotten, logged } = setup({ put: () => { throw new Error('disk full') } })
    expect(seedShippedGrant(BITCOIN, deps)).toBe('failed')
    expect(granted).toHaveLength(1)
    expect(forgotten).toEqual([BITCOIN.principal])
    expect(logged.join('\n')).toContain('disk full')
  })
})
