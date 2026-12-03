// test:changed reads src/integrations/ src/main/integrations/ src/main/verifier/ src/main/builtin-agent/ src/trust/
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { AGENT_DECLARATION } from '../../../../builtin-agent/declaration.js'
import { WEB3_DECLARATION, WEB3_ORIGIN } from '../../integration/declaration.js'
import { claimedSchemes } from '../../../../integrations/claimed-schemes.js'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import type { NewBuiltIn } from '../../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { indexRevocations } from '../../../../integrations/revocations.js'
import { revocationReasonOf, turnOffRevoked } from '../../../../integrations/revoked-rows.js'
import { installed, seeded } from '../../../../integrations/tests/fixtures.js'
import { declarationHashOf } from '../../../../loader/manifest/integrations.js'
import { integrationIdOf } from '../../../../trust/integration-subject.js'
import { aiAgentSource } from '../../../../main/integrations/builtins/ai-agent.js'
import { protocolsSource } from '../../../../main/integrations/builtins/protocols.js'
import { createBuiltinHealth } from '../../../../main/integrations/builtin-health.js'
import type { HealthSources } from '../../../../main/integrations/builtin-health.js'
import { entryDetail } from '../../../../main/integrations/entry-detail.js'
import type { DetailFacts } from '../../../../main/integrations/entry-detail.js'
import { identityOfEntry } from '../../../../main/integrations/integration-verdicts.js'
import { pageList } from '../../../../main/integrations/page-rows.js'

const COPY_ORIGIN = 'https://copy.example'
const DECLARATION_HASH = declarationHashOf(WEB3_DECLARATION)
const BUNDLE_A = `sha256:${'a'.repeat(64)}`
const BUNDLE_B = `sha256:${'b'.repeat(64)}`

/** The row the browser ships for web3://, as a build that embedded `bundleHash` describes it. */
function shipped (bundleHash?: string): NewBuiltIn {
  const [row] = protocolsSource() as [NewBuiltIn]
  const { hosted } = row as { hosted: NonNullable<NewBuiltIn['hosted']> }
  const { bundleHash: _unembedded, ...rest } = hosted
  return { ...row, hosted: { ...rest, ...(bundleHash === undefined ? {} : { bundleHash }) } }
}

const shippedRow = (bundleHash?: string): IntegrationEntry => seeded(shipped(bundleHash))[0] as IntegrationEntry
const copyRow = (): IntegrationEntry => seeded(installed(WEB3_DECLARATION, 'web3', { origin: COPY_ORIGIN, declarationHash: DECLARATION_HASH }))[0] as IntegrationEntry
const nobody = (): IntegrationGrant | undefined => undefined
/** What an install of a site's copy recorded: the bundle its site's files were pinned as. */
const installedGrant = (bundleHash: string) => (principal: string): IntegrationGrant | undefined =>
  principal === integrationPrincipal(COPY_ORIGIN, WEB3_DECLARATION.id) ? ({ principal, declarationId: 'web3', declarationHash: DECLARATION_HASH, bundleHash, type: 'protocol' } as unknown as IntegrationGrant) : undefined

function idOf (entry: IntegrationEntry, grantOf: (principal: string) => IntegrationGrant | undefined): string | undefined {
  const identity = identityOfEntry(entry, grantOf as never)
  return identity === undefined ? undefined : integrationIdOf(identity)
}

describe('the integration a provider is asked about when a shipped page integration serves', () => {
  it('is the one an installed copy of the same bundle is: filed under its code, so one bundle has one verdict however it came', () => {
    expect(idOf(shippedRow(BUNDLE_A), nobody)).toBe(`integration:${'a'.repeat(64)}#web3`)
    expect(idOf(shippedRow(BUNDLE_A), nobody)).toBe(idOf(copyRow(), installedGrant(BUNDLE_A)))
    expect(idOf(shippedRow(BUNDLE_B), nobody)).toBe(idOf(copyRow(), installedGrant(BUNDLE_B)))
  })

  it('changes with the shipped code, so a verdict on one bundle does not cover the next release', () => {
    expect(idOf(shippedRow(BUNDLE_B), nobody)).not.toBe(idOf(shippedRow(BUNDLE_A), nobody))
  })

  it('is no verdict a record of the profile can move: what the browser carries names it, not what was once granted', () => {
    const stale = (principal: string): IntegrationGrant | undefined => ({ principal, declarationId: 'web3', declarationHash: DECLARATION_HASH, bundleHash: BUNDLE_A, type: 'protocol' }) as unknown as IntegrationGrant
    expect(idOf(shippedRow(BUNDLE_B), stale)).toBe(`integration:${'b'.repeat(64)}#web3`)
  })

  it('names the shipped AI agent by its code the same way', () => {
    const [row] = aiAgentSource() as [NewBuiltIn]
    const agent = seeded({ ...row, hosted: { ...(row.hosted as NonNullable<NewBuiltIn['hosted']>), bundleHash: BUNDLE_A } })[0] as IntegrationEntry
    expect(idOf(agent, nobody)).toBe(`integration:${'a'.repeat(64)}#${AGENT_DECLARATION.id}`)
  })

  it('is no identity for a shipped page integration whose files this build did not embed, and keeps the row id of code that has no bundle', () => {
    expect(idOf(shippedRow(), nobody)).toBeUndefined()
    const compiledIn = seeded({ builtIn: true, id: 'builtin:helios', type: 'network-node', key: 'ETH_NET_0_1', name: 'Helios', installedAt: 1 })[0] as IntegrationEntry
    expect(idOf(compiledIn, nobody)).toBe('integration:builtin:helios')
  })
})

describe('what the revocation list does to a shipped page integration', () => {
  const list = (value: string, kind: 'hash' | 'origin' = 'hash') => indexRevocations({ issued: 1, entries: [{ kind, value, reason: 'Serves pages it was not asked for.' }] })

  it('turns it off when the list names its declaration, as it turns off a copy the list names the same way', () => {
    const index = list(DECLARATION_HASH)
    expect(revocationReasonOf(index, shippedRow(BUNDLE_A))).toBe('Serves pages it was not asked for.')
    expect(revocationReasonOf(index, copyRow())).toBe(revocationReasonOf(index, shippedRow(BUNDLE_A)))
  })

  it('turns it off when the list names the origin it is served as, as it does for the site a copy came from', () => {
    expect(revocationReasonOf(list(WEB3_ORIGIN, 'origin'), shippedRow(BUNDLE_A))).toBe('Serves pages it was not asked for.')
    expect(revocationReasonOf(list(COPY_ORIGIN, 'origin'), copyRow())).toBe('Serves pages it was not asked for.')
  })

  it('leaves web3:// claimed by nobody while the list names the row, and by the row once it does not', () => {
    const index = list(DECLARATION_HASH)
    const rows = [shippedRow(BUNDLE_A)]
    expect(claimedSchemes(rows, (entry) => revocationReasonOf(index, entry))).toEqual([])
    expect(claimedSchemes(rows, () => undefined).map((claim) => claim.scheme)).toEqual(['web3'])
    expect(claimedSchemes([copyRow()], (entry) => revocationReasonOf(index, entry))).toEqual([])
  })

  it('switches the row off and keeps it off, as it does a copy', () => {
    const index = list(DECLARATION_HASH)
    expect(turnOffRevoked([shippedRow(BUNDLE_A)], index).map((entry) => entry.state)).toEqual(['off'])
    expect(turnOffRevoked([copyRow()], index).map((entry) => entry.state)).toEqual(['off'])
  })

  it('names no row that is compiled into the browser: it has no declaration for a list to name', () => {
    const compiledIn = seeded({ builtIn: true, id: 'builtin:helios', type: 'network-node', key: 'ETH_NET_0_1', name: 'Helios', installedAt: 1 })[0] as IntegrationEntry
    expect(revocationReasonOf(list(DECLARATION_HASH), compiledIn)).toBeUndefined()
  })
})

/**
 * What a person reads of a row that differs between a shipped row and a copy only because one is pre-installed: who it is, where it came from, that
 * it cannot be removed, the install's own record, and the private-window default every shipped row has (`allowedInPrivateWindows`).
 */
const ONLY_PRE_INSTALLED = ['id', 'name', 'builtIn', 'origin', 'site', 'removable', 'removeWarning', 'update', 'verification', 'chips', 'privateWindows'] as const

const without = <T extends object>(value: T, fields: readonly string[]): Partial<T> => Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key))) as Partial<T>

const FACTS: DetailFacts = {
  titleOf: () => undefined,
  healthOf: (entry) => entry.state === 'off' ? { status: 'off' } : { status: 'working' },
  connectionOf: async () => 'not rated',
  siteGrants: () => [],
  restarts: new Map()
}

describe('what the pages of Settings say of a shipped page integration and of a copy of it', () => {
  const grantFor = (entry: IntegrationEntry): IntegrationGrant => ({ principal: entry.principal, origin: entry.origin, declarationId: 'web3', type: 'protocol', scope: 'browser', grants: [{ id: 'protocol', risk: 6, optional: false, on: true }], uses: [{ code: 'ETH_NET_0_1_READONLY', groups: ['read'] }], providerOverrides: {}, declarationHash: DECLARATION_HASH, grantedAt: 3 }) as unknown as IntegrationGrant

  it('draw the same row, except for where it came from', () => {
    const rowOf = (entry: IntegrationEntry) => pageList([entry], [], undefined, undefined, { grantOf: (row) => grantFor(row) }).rows.find((row) => row.key === 'web3')
    const fromShipped = rowOf(shippedRow(BUNDLE_A))
    const fromCopy = rowOf(copyRow())
    expect(fromShipped).toBeDefined()
    expect(without(fromShipped ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(fromCopy ?? {}, ONLY_PRE_INSTALLED))
  })

  it('draw the same detail page, except for where it came from and the record of an install', () => {
    const detailOf = (entry: IntegrationEntry) => entryDetail({ all: [entry], id: entry.id, grant: grantFor(entry), facts: FACTS, resolved: { connection: 'not rated', score: undefined } })
    const fromShipped = detailOf(shippedRow(BUNDLE_A))
    const fromCopy = detailOf(copyRow())
    expect(fromShipped).toBeDefined()
    expect(without(fromShipped ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(fromCopy ?? {}, ONLY_PRE_INSTALLED))
  })

  it('report the same health, and the same words while the list has turned the row off', () => {
    const healthOf = (entry: IntegrationEntry, reason: string | undefined, condition: 'failing' | undefined) => {
      const sources = {
        settings: { get: () => undefined }, lightClient: { view: () => ({ state: 'synced', summary: '' }), forcedOff: () => false }, ipfs: { state: () => ({ state: 'ready', peers: 1 }) },
        swarm: { state: () => ({ state: 'ready', peers: 1 }) }, nym: { state: () => ({ state: 'idle' }) }, entries: () => [entry], revocationOf: () => reason, hasProvider: () => true,
        hosted: () => condition === undefined ? undefined : { status: 'failing', reason: 'did not answer 3 times', since: 4, strikes: 3 }, onChange: () => () => {}, now: () => 1000
      } as unknown as HealthSources
      return createBuiltinHealth(sources).healthOf(entry)
    }
    for (const [reason, condition] of [[undefined, undefined], ['It leaks.', undefined], [undefined, 'failing']] as const) {
      expect(healthOf(shippedRow(BUNDLE_A), reason, condition)).toEqual(healthOf(copyRow(), reason, condition))
    }
  })
})

describe('what Settings draws of a site\'s protocol that carries the name of the shipped one', () => {
  const shippedRows = (): IntegrationEntry[] => [shippedRow(BUNDLE_A), copyRow()]
  const grantOfRow = (entry: IntegrationEntry): IntegrationGrant => ({ principal: entry.principal, origin: entry.origin, declarationId: 'web3', type: 'protocol', scope: 'browser', grants: [], uses: [], providerOverrides: {}, declarationHash: DECLARATION_HASH, grantedAt: 3 }) as unknown as IntegrationGrant

  it('lists the two rows under names that differ, the site\'s with the site that offered it', () => {
    const names = pageList(shippedRows(), [], undefined, undefined, { grantOf: grantOfRow }).rows.filter((row) => row.key === 'web3').map((row) => row.name)
    expect(names).toHaveLength(2)
    expect(new Set(names).size).toBe(2)
    expect(names).toContain(`${WEB3_DECLARATION.name} (copy.example)`)
    expect(names).toContain(WEB3_DECLARATION.name)
  })

  it('names the site on the detail page of its row and the browser\'s own row by its name alone', () => {
    const [own, copy] = shippedRows() as [IntegrationEntry, IntegrationEntry]
    const detailOf = (entry: IntegrationEntry) => entryDetail({ all: shippedRows(), id: entry.id, grant: grantOfRow(entry), facts: FACTS, resolved: { connection: 'not rated', score: undefined } })
    expect(detailOf(own)?.name).toBe(WEB3_DECLARATION.name)
    expect(detailOf(copy)?.name).toBe(`${WEB3_DECLARATION.name} (copy.example)`)
  })

  it('leaves a name no other row has as it is', () => {
    const rows = pageList([copyRow()], [], undefined, undefined, { grantOf: grantOfRow }).rows.filter((row) => row.key === 'web3')
    expect(rows.map((row) => row.name)).toEqual([WEB3_DECLARATION.name])
  })
})
