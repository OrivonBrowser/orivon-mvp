// test:changed reads src/integrations/ src/main/integrations/ src/main/verifier/ src/trust/
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { BITCOIN_DECLARATION, BITCOIN_KEY, BITCOIN_ROW_ID, NODES_ORIGIN, PRICES_DECLARATION, PRICES_KEY, PRICES_ROW_ID } from '../../integration/declaration.js'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import type { NewBuiltIn } from '../../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { indexRevocations } from '../../../../integrations/revocations.js'
import { revocationReasonOf, turnOffRevoked } from '../../../../integrations/revoked-rows.js'
import { installed, seeded } from '../../../../integrations/tests/fixtures.js'
import { declarationHashOf } from '../../../../loader/manifest/integrations.js'
import { integrationIdOf } from '../../../../trust/integration-subject.js'
import { createBuiltinHealth } from '../../../../main/integrations/builtin-health.js'
import type { HealthSources } from '../../../../main/integrations/builtin-health.js'
import { nodesSource } from '../../../../main/integrations/builtins/nodes.js'
import { entryDetail } from '../../../../main/integrations/entry-detail.js'
import type { DetailFacts } from '../../../../main/integrations/entry-detail.js'
import { identityOfEntry } from '../../../../main/integrations/integration-verdicts.js'
import { pageList } from '../../../../main/integrations/page-rows.js'

const COPY_ORIGIN = 'https://copy.example'
const BUNDLE_A = `sha256:${'a'.repeat(64)}`
const BUNDLE_B = `sha256:${'b'.repeat(64)}`

/** The two nodes: what each is, and the row the browser ships for it. */
const NODES = [
  { name: 'Bitcoin', declaration: BITCOIN_DECLARATION, rowId: BITCOIN_ROW_ID, key: BITCOIN_KEY },
  { name: 'prices', declaration: PRICES_DECLARATION, rowId: PRICES_ROW_ID, key: PRICES_KEY }
] as const
type Node = (typeof NODES)[number]

/** The row the browser ships for `node`, as a build that embedded `bundleHash` describes it. */
function shipped (node: Node, bundleHash?: string): NewBuiltIn {
  const row = nodesSource().find((each) => each.id === node.rowId) as NewBuiltIn
  const { bundleHash: _unembedded, ...rest } = row.hosted as NonNullable<NewBuiltIn['hosted']>
  return { ...row, hosted: { ...rest, ...(bundleHash === undefined ? {} : { bundleHash }) } }
}

const shippedRow = (node: Node, bundleHash?: string): IntegrationEntry => seeded(shipped(node, bundleHash))[0] as IntegrationEntry
const copyRow = (node: Node): IntegrationEntry => seeded(installed(node.declaration, node.key, { origin: COPY_ORIGIN, declarationHash: declarationHashOf(node.declaration) }))[0] as IntegrationEntry
const nobody = (): IntegrationGrant | undefined => undefined
/** What an install of a site's copy recorded: the bundle its site's files were pinned as. */
const installedGrant = (node: Node, bundleHash: string) => (principal: string): IntegrationGrant | undefined =>
  principal === integrationPrincipal(COPY_ORIGIN, node.declaration.id) ? ({ principal, declarationId: node.declaration.id, declarationHash: declarationHashOf(node.declaration), bundleHash, type: 'network-node' } as unknown as IntegrationGrant) : undefined

function idOf (entry: IntegrationEntry, grantOf: (principal: string) => IntegrationGrant | undefined): string | undefined {
  const identity = identityOfEntry(entry, grantOf as never)
  return identity === undefined ? undefined : integrationIdOf(identity)
}

describe.each(NODES)('the $name node the browser ships, as a row beside an installed copy of the same declaration', (node) => {
  const hash = declarationHashOf(node.declaration)

  describe('the integration a provider is asked about when it answers', () => {
    it('is the one an installed copy of the same bundle is: filed under its code, so one bundle has one verdict however it came', () => {
      expect(idOf(shippedRow(node, BUNDLE_A), nobody)).toBe(`integration:${'a'.repeat(64)}#${node.declaration.id}`)
      expect(idOf(shippedRow(node, BUNDLE_A), nobody)).toBe(idOf(copyRow(node), installedGrant(node, BUNDLE_A)))
      expect(idOf(shippedRow(node, BUNDLE_B), nobody)).toBe(idOf(copyRow(node), installedGrant(node, BUNDLE_B)))
    })

    it('changes with the shipped code, so a verdict on one bundle does not cover the next release', () => {
      expect(idOf(shippedRow(node, BUNDLE_B), nobody)).not.toBe(idOf(shippedRow(node, BUNDLE_A), nobody))
    })

    it('is no verdict a record of the profile can move: what the browser carries names it, not what was once granted', () => {
      const stale = (principal: string): IntegrationGrant | undefined => ({ principal, declarationId: node.declaration.id, declarationHash: hash, bundleHash: BUNDLE_A, type: 'network-node' }) as unknown as IntegrationGrant
      expect(idOf(shippedRow(node, BUNDLE_B), stale)).toBe(`integration:${'b'.repeat(64)}#${node.declaration.id}`)
    })

    it('is no identity for a shipped node whose files this build did not embed', () => {
      expect(idOf(shippedRow(node), nobody)).toBeUndefined()
    })
  })

  describe('what the revocation list does to it', () => {
    const list = (value: string, kind: 'hash' | 'origin' = 'hash') => indexRevocations({ issued: 1, entries: [{ kind, value, reason: 'Answers what it was not asked.' }] })

    it('turns it off when the list names its declaration, as it turns off a copy the list names the same way', () => {
      const index = list(hash)
      expect(revocationReasonOf(index, shippedRow(node, BUNDLE_A))).toBe('Answers what it was not asked.')
      expect(revocationReasonOf(index, copyRow(node))).toBe(revocationReasonOf(index, shippedRow(node, BUNDLE_A)))
    })

    it('turns it off when the list names the origin it is served as, as it does for the site a copy came from', () => {
      expect(revocationReasonOf(list(NODES_ORIGIN, 'origin'), shippedRow(node, BUNDLE_A))).toBe('Answers what it was not asked.')
      expect(revocationReasonOf(list(COPY_ORIGIN, 'origin'), copyRow(node))).toBe('Answers what it was not asked.')
    })

    it('switches the row off and keeps it off, as it does a copy', () => {
      const index = list(hash)
      expect(turnOffRevoked([shippedRow(node, BUNDLE_A)], index).map((entry) => entry.state)).toEqual(['off'])
      expect(turnOffRevoked([copyRow(node)], index).map((entry) => entry.state)).toEqual(['off'])
    })
  })

  describe('what the pages of Settings say of it', () => {
    /**
     * What a person reads of a row that differs between a shipped row and a copy only because one is pre-installed: who it is, where it came from, that it cannot be
     * removed, the install's own record, and the private-window default every shipped row has (`allowedInPrivateWindows`).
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
    const grantFor = (entry: IntegrationEntry): IntegrationGrant => ({
      principal: entry.principal, origin: entry.origin, declarationId: node.declaration.id, type: 'network-node', scope: 'browser',
      grants: [{ id: 'network-node', risk: 6, optional: false, on: true }], uses: node.declaration.uses?.map((use) => ({ code: use.code, groups: ['read'] })) ?? [], providerOverrides: {}, declarationHash: hash, grantedAt: 3
    }) as unknown as IntegrationGrant

    it('draw the same row, except for where it came from', () => {
      const rowOf = (entry: IntegrationEntry) => pageList([entry], [], undefined, undefined, { grantOf: (row) => grantFor(row) }).rows.find((row) => row.key === node.key)
      const fromShipped = rowOf(shippedRow(node, BUNDLE_A))
      const fromCopy = rowOf(copyRow(node))
      expect(fromShipped).toBeDefined()
      expect(without(fromShipped ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(fromCopy ?? {}, ONLY_PRE_INSTALLED))
    })

    it('draw the same detail page, except for where it came from and the record of an install', () => {
      const detailOf = (entry: IntegrationEntry) => entryDetail({ all: [entry], id: entry.id, grant: grantFor(entry), facts: FACTS, resolved: { connection: 'not rated', score: undefined } })
      const fromShipped = detailOf(shippedRow(node, BUNDLE_A))
      const fromCopy = detailOf(copyRow(node))
      expect(fromShipped).toBeDefined()
      expect(without(fromShipped ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(fromCopy ?? {}, ONLY_PRE_INSTALLED))
    })

    it('report the same health, and the same words while the list has turned the row off or the host reports it failing', () => {
      const healthOf = (entry: IntegrationEntry, reason: string | undefined, failing: boolean) => {
        const sources = {
          settings: { get: () => undefined }, lightClient: { view: () => ({ state: 'synced', summary: '' }), forcedOff: () => false }, ipfs: { state: () => ({ state: 'ready', peers: 1 }) },
          swarm: { state: () => ({ state: 'ready', peers: 1 }) }, nym: { state: () => ({ state: 'idle' }) }, entries: () => [entry], revocationOf: () => reason, hasProvider: () => true,
          hosted: () => failing ? { status: 'failing', reason: 'did not answer 3 times', since: 4, strikes: 3 } : undefined, onChange: () => () => {}, now: () => 1000
        } as unknown as HealthSources
        return createBuiltinHealth(sources).healthOf(entry)
      }
      for (const [reason, failing] of [[undefined, false], ['It leaks.', false], [undefined, true]] as const) {
        expect(healthOf(shippedRow(node, BUNDLE_A), reason, failing)).toEqual(healthOf(copyRow(node), reason, failing))
      }
    })
  })
})
