import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../broker/policy/principal.js'
import { WEB3_DECLARATION, WEB3_ORIGIN } from '../../../builtin-web3/declaration.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { standardsWith } from '../../integrations/tests/plan-support.js'
import { WEB3_PRINCIPAL } from '../host-spec.js'
import { acceptedAll, seedWeb3Grant } from '../grants.js'
import type { Web3GrantDeps } from '../grants.js'

const standards = standardsWith()

function setup (over: { readonly put?: (record: IntegrationGrant) => void, readonly standards?: Web3GrantDeps['standards'] } = {}) {
  const held = new Map<string, IntegrationGrant>()
  const granted: Array<{ principal: Principal, context: unknown, answer: { groups: Array<{ code: string, groups: string[] }> } }> = []
  const forgotten: Principal[] = []
  const logged: string[] = []
  const deps: Web3GrantDeps = {
    integrations: { grants: { get: (principal: string) => held.get(principal), put: over.put ?? ((record: IntegrationGrant) => { held.set(record.principal, record) }) } } as unknown as Web3GrantDeps['integrations'],
    use: { grantPrincipal: (principal, _plan, answer, context) => { granted.push({ principal, context, answer: answer as never }) }, forgetPrincipal: (principal) => { forgotten.push(principal) } },
    standards: over.standards ?? standards,
    now: () => 99,
    log: (message) => { logged.push(message) }
  }
  return { held, granted, forgotten, logged, deps }
}

describe('what the built-in web3:// integration holds from the first start', () => {
  it('records the grant of its type, every group of the Ethereum code it reads through and the lookups of the names code, as an install that was accepted as drawn would', () => {
    const { deps, held, granted } = setup()
    expect(seedWeb3Grant(deps)).toBe('seeded')
    const record = held.get(WEB3_PRINCIPAL)
    expect(record).toMatchObject({ principal: WEB3_PRINCIPAL, origin: WEB3_ORIGIN, declarationId: WEB3_DECLARATION.id, type: 'protocol', declarationHash: declarationHashOf(WEB3_DECLARATION), grantedAt: 99 })
    expect(record?.bundleHash).toBeUndefined()
    expect(record?.grants).toEqual([{ id: 'protocol', risk: 6, optional: false, on: true }])
    expect(record?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY', 'NAMES_0_2_READONLY'])
    expect(record?.uses[0]?.groups.length).toBeGreaterThan(0)
    expect(record?.uses[1]?.groups).toEqual(['resolve'])
    expect(granted).toHaveLength(1)
    expect(granted[0]?.principal).toBe(WEB3_PRINCIPAL)
    expect(granted[0]?.context).toEqual({ askedAtInstall: true })
    expect(granted[0]?.answer.groups).toEqual(record?.uses.map((use) => ({ code: use.code, groups: use.groups })))
  })

  it('records nothing again once a record is held, so what the person turned off stays off', () => {
    const { deps, held, granted } = setup()
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    held.set(WEB3_PRINCIPAL, { ...first, uses: [{ ...(first.uses[0] as IntegrationGrant['uses'][number]), groups: [] }] })
    expect(seedWeb3Grant(deps)).toBe('held')
    expect(held.get(WEB3_PRINCIPAL)?.uses[0]?.groups).toEqual([])
    expect(granted).toHaveLength(1)
  })

  it('takes back what it told the ledger when the record cannot be kept', () => {
    const { deps, held, forgotten, logged } = setup({ put: () => { throw new Error('disk full') } })
    expect(seedWeb3Grant(deps)).toBe('failed')
    expect(held.size).toBe(0)
    expect(forgotten).toEqual([WEB3_PRINCIPAL])
    expect(logged.join('\n')).toContain('disk full')
  })

  it('records nothing, and tries again at the next start, while the browser describes none of the codes it uses', () => {
    const empty = { view: { describe: () => undefined, lookup: () => null, groupsFor: () => [], functionsFor: () => [] } } as unknown as Web3GrantDeps['standards']
    const { deps, held, granted, logged } = setup({ standards: empty })
    expect(seedWeb3Grant(deps)).toBe('failed')
    expect(held.size).toBe(0)
    expect(granted).toEqual([])
    expect(logged.join('\n')).toContain('none of the codes')
  })

  it('names what the person would have allowed the same way the install question does', () => {
    const given = acceptedAll(standards)
    expect(given.id).toBe(WEB3_DECLARATION.id)
    expect(given.grants.every((grant) => grant.on)).toBe(true)
  })
})
