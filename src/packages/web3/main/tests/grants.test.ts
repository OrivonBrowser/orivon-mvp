import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../../broker/policy/principal.js'
import { WEB3_DECLARATION, WEB3_ORIGIN } from '../../integration/declaration.js'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import { declarationHashOf } from '../../../../loader/manifest/integrations.js'
import { plannedUses } from '../../../../main/integrations/planned-uses.js'
import { standardsWith } from '../../../../main/integrations/tests/plan-support.js'
import { withUseGroups } from '../../../../main/integrations/use-groups.js'
import { WEB3_PRINCIPAL } from '../host-spec.js'
import { acceptedAll, seedWeb3Grant } from '../grants.js'
import type { Web3GrantDeps } from '../grants.js'

const standards = standardsWith()
const ETHSTORAGE_GRANT = 'net:rpc.mainnet.ethstorage.io:9545'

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
    expect(record?.grants).toEqual([{ id: 'protocol', risk: 6, optional: false, on: true }, { id: ETHSTORAGE_GRANT, risk: 5, optional: true, on: false }])
    expect(record?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY', 'NAMES_0_2_READONLY'])
    expect(record?.uses[0]?.groups.length).toBeGreaterThan(0)
    expect(record?.uses[1]?.groups).toEqual(['resolve'])
    expect(granted).toHaveLength(1)
    expect(granted[0]?.principal).toBe(WEB3_PRINCIPAL)
    expect(granted[0]?.context).toEqual({ askedAtInstall: true })
    expect(granted[0]?.answer.groups).toEqual(record?.uses.map((use) => ({ code: use.code, groups: use.groups })))
  })

  it('records nothing again once a record is held that matches the declaration, so what the person turned off stays off', () => {
    const { deps, held, granted } = setup()
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    held.set(WEB3_PRINCIPAL, { ...first, uses: [{ ...(first.uses[0] as IntegrationGrant['uses'][number]), groups: [] }] })
    expect(seedWeb3Grant(deps)).toBe('held')
    expect(held.get(WEB3_PRINCIPAL)?.uses[0]?.groups).toEqual([])
    expect(granted).toHaveLength(1)
  })

  it('brings a record from an earlier release up to what the browser describes now: a code it newly uses is granted whole, as an install of today\'s declaration would', () => {
    const { deps, held, granted, forgotten } = setup()
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    const earlier: IntegrationGrant = { ...first, declarationHash: 'f'.repeat(64), uses: first.uses.filter((use) => use.code === 'ETH_NET_0_1_READONLY'), grantedAt: 5 }
    held.set(WEB3_PRINCIPAL, earlier)
    expect(seedWeb3Grant(deps)).toBe('updated')
    const record = held.get(WEB3_PRINCIPAL)
    expect(record?.declarationHash).toBe(declarationHashOf(WEB3_DECLARATION))
    expect(record?.uses.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY', 'NAMES_0_2_READONLY'])
    expect(record?.uses[1]?.groups).toEqual(['resolve'])
    expect(record?.uses[0]).toEqual(earlier.uses[0])
    expect(record?.grantedAt).toBe(5)
    expect(forgotten).toEqual([WEB3_PRINCIPAL])
    expect(granted).toHaveLength(2)
    expect(granted[1]?.answer.groups).toEqual(record?.uses.map((use) => ({ code: use.code, groups: use.groups })))
  })

  it('keeps a group the person turned off, and drops a code the declaration no longer uses and a group the code no longer has', () => {
    const { deps, held } = setup()
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    const ethereum = first.uses[0] as IntegrationGrant['uses'][number]
    const [kept] = ethereum.groups
    held.set(WEB3_PRINCIPAL, { ...first, declarationHash: 'f'.repeat(64), uses: [{ code: ethereum.code, groups: [kept as string, 'a-group-retired'] }, { code: 'ETH_NET_0_1_SIGNING', groups: ['sign'] }, ...first.uses.slice(1)] })
    expect(seedWeb3Grant(deps)).toBe('updated')
    expect(held.get(WEB3_PRINCIPAL)?.uses).toEqual([{ code: ethereum.code, groups: [kept] }, ...first.uses.slice(1)])
  })

  it('holds the server of an optional need off, as the install question does until the person turns it on', () => {
    const { deps, held } = setup()
    seedWeb3Grant(deps)
    expect(held.get(WEB3_PRINCIPAL)?.grants.find((grant) => grant.id === ETHSTORAGE_GRANT)).toEqual({ id: ETHSTORAGE_GRANT, risk: 5, optional: true, on: false })
  })

  it('brings a record that holds no such need up to the declaration with the need off, and keeps the switch the person turned on', () => {
    const { deps, held } = setup()
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    held.set(WEB3_PRINCIPAL, { ...first, declarationHash: 'f'.repeat(64), grants: first.grants.filter((grant) => grant.id === 'protocol') })
    expect(seedWeb3Grant(deps)).toBe('updated')
    expect(held.get(WEB3_PRINCIPAL)?.grants.find((grant) => grant.id === ETHSTORAGE_GRANT)?.on).toBe(false)

    held.set(WEB3_PRINCIPAL, { ...first, declarationHash: 'e'.repeat(64), grants: first.grants.map((grant) => grant.id === ETHSTORAGE_GRANT ? { ...grant, on: true } : grant) })
    expect(seedWeb3Grant(deps)).toBe('updated')
    expect(held.get(WEB3_PRINCIPAL)?.grants.find((grant) => grant.id === ETHSTORAGE_GRANT)?.on).toBe(true)
  })

  it('keeps a code the person switched fully off in Settings off when the declaration changes, so only a code the declaration newly uses arrives on', () => {
    const { deps, held, granted } = setup()
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    const ethereum = plannedUses(WEB3_DECLARATION, standards).find((use) => use.code === 'ETH_NET_0_1_READONLY') as ReturnType<typeof plannedUses>[number]
    // What Settings records as the person turns each group of the code off in turn.
    let switchedOff = first.uses
    let remaining = [...(first.uses.find((use) => use.code === ethereum.code)?.groups ?? [])]
    for (const group of [...remaining]) {
      remaining = remaining.filter((each) => each !== group)
      switchedOff = withUseGroups(switchedOff, ethereum, remaining)
    }
    expect(switchedOff.find((use) => use.code === ethereum.code)?.groups).toEqual([])
    const earlier: IntegrationGrant = { ...first, declarationHash: 'f'.repeat(64), uses: switchedOff.filter((use) => use.code === ethereum.code) }
    held.set(WEB3_PRINCIPAL, earlier)
    expect(seedWeb3Grant(deps)).toBe('updated')
    const record = held.get(WEB3_PRINCIPAL)
    expect(record?.uses.find((use) => use.code === ethereum.code)?.groups, 'the code the person turned off stays off').toEqual([])
    expect(record?.uses.find((use) => use.code === 'NAMES_0_2_READONLY')?.groups, 'the code the declaration newly uses arrives on').toEqual(['resolve'])
    expect(granted.at(-1)?.answer.groups.find((use) => use.code === ethereum.code)?.groups).toEqual([])
  })

  it('keeps a switch of the type\'s grant the person turned off', () => {
    const { deps, held } = setup()
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    held.set(WEB3_PRINCIPAL, { ...first, declarationHash: 'f'.repeat(64), grants: first.grants.map((grant) => ({ ...grant, on: false })) })
    expect(seedWeb3Grant(deps)).toBe('updated')
    expect(held.get(WEB3_PRINCIPAL)?.grants).toEqual(first.grants.map((grant) => ({ ...grant, on: false })))
  })

  it('writes nothing when the record already holds what today\'s declaration asks', () => {
    const { deps, granted, forgotten } = setup()
    seedWeb3Grant(deps)
    expect(seedWeb3Grant(deps)).toBe('held')
    expect(granted).toHaveLength(1)
    expect(forgotten).toEqual([])
  })

  it('puts the ledger back to the earlier record when the refreshed one cannot be kept', () => {
    let failing = false
    const { deps, held, granted, forgotten } = setup({ put: (record) => { if (failing) throw new Error('disk full'); held.set(record.principal, record) } })
    seedWeb3Grant(deps)
    const first = held.get(WEB3_PRINCIPAL) as IntegrationGrant
    const earlier: IntegrationGrant = { ...first, declarationHash: 'f'.repeat(64), uses: first.uses.slice(0, 1) }
    held.set(WEB3_PRINCIPAL, earlier)
    failing = true
    expect(seedWeb3Grant(deps)).toBe('failed')
    expect(held.get(WEB3_PRINCIPAL)).toEqual(earlier)
    expect(forgotten).toEqual([WEB3_PRINCIPAL, WEB3_PRINCIPAL])
    expect(granted.at(-1)?.answer.groups).toEqual(earlier.uses.map((use) => ({ code: use.code, groups: use.groups })))
  })

  it('leaves a record as it is while the browser describes none of the codes it uses', () => {
    const { deps, held, granted } = setup()
    seedWeb3Grant(deps)
    const empty = { view: { describe: () => undefined, lookup: () => null, groupsFor: () => [], functionsFor: () => [] } } as unknown as Web3GrantDeps['standards']
    held.set(WEB3_PRINCIPAL, { ...(held.get(WEB3_PRINCIPAL) as IntegrationGrant), declarationHash: 'f'.repeat(64) })
    expect(seedWeb3Grant({ ...deps, standards: empty })).toBe('held')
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
    expect(given.grants.map((grant) => [grant.id, grant.on])).toEqual([['protocol', true], [ETHSTORAGE_GRANT, false]])
  })
})
