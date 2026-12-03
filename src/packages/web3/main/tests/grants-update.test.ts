import { describe, expect, it, vi } from 'vitest'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import { egressReach } from '../../../../main/integrations/egress-grant.js'
import { standardsWith } from '../../../../main/integrations/tests/plan-support.js'
import { netGrantsAfter } from '../../../../main/integrations/update-apply.js'
import { WEB3_PRINCIPAL } from '../host-spec.js'
import { seedWeb3Grant } from '../grants.js'
import type { Web3GrantDeps } from '../grants.js'

const WAS_OPTIONAL = 'net:rpc.mainnet.ethstorage.io:9545'
const NEW_REQUIRED = 'net:new.example.org:443'
const NEW_OPTIONAL = 'net:later.example.org:443'
const DROPPED = 'net:gone.example.org:443'

// A later build of the declaration: the server that was optional is required, one required server and one optional one are new.
vi.mock('../../integration/declaration.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../integration/declaration.js')>()
  return {
    ...actual,
    WEB3_DECLARATION: {
      ...actual.WEB3_DECLARATION,
      net: [
        { server: 'rpc.mainnet.ethstorage.io:9545', why: 'Now required.' },
        { server: 'new.example.org:443', why: 'New and required.' },
        { server: 'later.example.org:443', optional: true, why: 'New and optional.' }
      ]
    }
  }
})

const before = (grants: IntegrationGrant['grants']): IntegrationGrant => ({
  principal: WEB3_PRINCIPAL,
  origin: 'https://web3.example',
  declarationId: 'web3',
  type: 'protocol',
  scope: 'browser',
  grants,
  uses: [],
  providerOverrides: {},
  declarationHash: 'an-older-release',
  grantedAt: 1
} as unknown as IntegrationGrant)

function started (record: IntegrationGrant) {
  const held = new Map<string, IntegrationGrant>([[WEB3_PRINCIPAL, record]])
  const deps: Web3GrantDeps = {
    integrations: { grants: { get: (principal: string) => held.get(principal), put: (next: IntegrationGrant) => { held.set(next.principal, next) } } } as unknown as Web3GrantDeps['integrations'],
    use: { grantPrincipal: () => {}, forgetPrincipal: () => {} },
    standards: standardsWith(),
    now: () => 2,
    log: () => {}
  }
  return { held, result: seedWeb3Grant(deps) }
}

const netOf = (grants: IntegrationGrant['grants'] | undefined) => (grants ?? []).filter((grant) => grant.id.startsWith('net:'))

describe('the shipped row, brought to a newer build, takes the merge an accepted update gives an installed copy', () => {
  const held: IntegrationGrant['grants'] = [
    { id: 'protocol', risk: 6, optional: false, on: true },
    { id: WAS_OPTIONAL, risk: 5, optional: true, on: false },
    { id: DROPPED, risk: 5, optional: true, on: true }
  ]

  it('turns on a server that became required, even one the person had left off, and one that is new and required', async () => {
    const { WEB3_DECLARATION } = await import('../../integration/declaration.js')
    const { held: after, result } = started(before(held))
    expect(result).toBe('updated')
    const shipped = netOf(after.get(WEB3_PRINCIPAL)?.grants)
    expect(shipped).toContainEqual({ id: WAS_OPTIONAL, risk: 5, optional: false, on: true })
    expect(shipped).toContainEqual(expect.objectContaining({ id: NEW_REQUIRED, optional: false, on: true }))
    expect(shipped.map((grant) => grant.id)).not.toContain(DROPPED)
    // What an accepted update of an installed copy does with the same held grants.
    for (const grant of netGrantsAfter(held, WEB3_DECLARATION).filter((one) => one.id === WAS_OPTIONAL)) expect(shipped).toContainEqual(grant)
  })

  it('brings a new optional server in off', () => {
    const { held: after } = started(before(held))
    expect(netOf(after.get(WEB3_PRINCIPAL)?.grants)).toContainEqual(expect.objectContaining({ id: NEW_OPTIONAL, optional: true, on: false }))
  })

  it('keeps an optional server the person turned on on, and the host reaches the servers that are on', async () => {
    const { WEB3_DECLARATION } = await import('../../integration/declaration.js')
    const { held: after } = started(before([{ id: 'protocol', risk: 6, optional: false, on: true }, { id: NEW_OPTIONAL, risk: 5, optional: true, on: true }]))
    expect(netOf(after.get(WEB3_PRINCIPAL)?.grants)).toContainEqual({ id: NEW_OPTIONAL, risk: 5, optional: true, on: true })
    const entries = [{ id: 'builtin:web3', builtIn: true, principal: WEB3_PRINCIPAL, type: 'protocol', state: 'on', declaration: WEB3_DECLARATION }]
    const reach = egressReach({ entries: () => entries as never, grants: { get: (principal: string) => after.get(principal) } as never }, WEB3_PRINCIPAL)
    expect([...(reach?.servers ?? [])].sort()).toEqual(['later.example.org:443', 'new.example.org:443', 'rpc.mainnet.ethstorage.io:9545'])
  })
})
