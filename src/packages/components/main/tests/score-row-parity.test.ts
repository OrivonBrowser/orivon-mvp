// test:changed reads src/integrations/ src/main/integrations/ src/trust/ src/main/browsing/
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { entryProvides } from '../../../../integrations/dependency-graph.js'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { indexRevocations } from '../../../../integrations/revocations.js'
import { revocationReasonOf, turnOffRevoked } from '../../../../integrations/revoked-rows.js'
import { installed, seeded } from '../../../../integrations/tests/fixtures.js'
import { declarationHashOf } from '../../../../loader/manifest/integrations.js'
import { integrationIdOf } from '../../../../trust/integration-subject.js'
import { entryDetail } from '../../../../main/integrations/entry-detail.js'
import type { DetailFacts } from '../../../../main/integrations/entry-detail.js'
import { identityOfEntry } from '../../../../main/integrations/integration-verdicts.js'
import { pageList } from '../../../../main/integrations/page-rows.js'
import { SCORE_KEY, scoreSourcesOf, scoresSource } from '../../../../main/integrations/builtins/scores.js'
import { ATTILA_DECLARATION, ATTILA_ROW_ID, COMPONENTS_ORIGIN } from '../../integration/declaration.js'

const COPY_ORIGIN = 'https://copy.example'
const DECLARATION_HASH = declarationHashOf(ATTILA_DECLARATION)

/** The row the browser ships for the provider, and a copy of the same declaration that a site offered and the person installed. */
const shippedRow = (): IntegrationEntry => seeded(...scoresSource())[0] as IntegrationEntry
const copyRow = (): IntegrationEntry => seeded(installed(ATTILA_DECLARATION, SCORE_KEY, { origin: COPY_ORIGIN, declarationHash: DECLARATION_HASH }))[0] as IntegrationEntry
const nobody = (): IntegrationGrant | undefined => undefined

const without = <T extends object>(value: T, fields: readonly string[]): Partial<T> => Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key))) as Partial<T>

/** What a person reads of a row that differs between a shipped row and a copy only because one is pre-installed: who it is, where it came from, that it cannot be removed, the install's own record, and the private-window default every shipped row has. */
const ONLY_PRE_INSTALLED = ['id', 'name', 'builtIn', 'origin', 'site', 'removable', 'removeWarning', 'update', 'verification', 'chips', 'privateWindows'] as const

const FACTS: DetailFacts = {
  titleOf: () => undefined,
  healthOf: (entry) => entry.state === 'off' ? { status: 'off' } : { status: 'working' },
  connectionOf: async () => 'not rated',
  siteGrants: () => [],
  restarts: new Map()
}

describe('the shipped Web3 Score provider and an installed copy of its declaration', () => {
  it('are one row of the registry but for who serves it: a name the browser reserves, and none a site can hold', () => {
    const own = shippedRow()
    const copy = copyRow()
    expect(own.origin).toBe(COMPONENTS_ORIGIN)
    expect(own.principal).toBe(integrationPrincipal(COMPONENTS_ORIGIN, ATTILA_DECLARATION.id))
    expect(own.declaration).toEqual(copy.declaration)
    expect(own.declarationHash).toBe(copy.declarationHash)
    expect(entryProvides(own)).toEqual(entryProvides(copy))
    expect(entryProvides(own)).toEqual(['WEB3_SCORE_0_1'])
  })

  it('give the same source to ask, but for being the browser\'s own', () => {
    const [fromShipped] = scoreSourcesOf([shippedRow()])
    const [fromCopy] = scoreSourcesOf([copyRow()])
    expect(fromShipped).toEqual({ id: ATTILA_ROW_ID, name: ATTILA_DECLARATION.name, address: ATTILA_DECLARATION.address, own: true })
    expect(fromCopy).toEqual({ id: `${COPY_ORIGIN}#${ATTILA_DECLARATION.id}`, name: ATTILA_DECLARATION.name, address: ATTILA_DECLARATION.address })
    expect(without(fromShipped ?? {}, ['id', 'own'])).toEqual(without(fromCopy ?? {}, ['id']))
  })

  it('ask no more of a shipped row that is off or that asks than of a copy', () => {
    for (const state of ['off', 'ask'] as const) {
      expect(scoreSourcesOf([{ ...shippedRow(), state }])).toEqual([])
      expect(scoreSourcesOf([{ ...copyRow(), state }])).toEqual([])
    }
  })

  it('are judged under one identity, their declaration, with no grant and no bundle to name it', () => {
    const shipped = identityOfEntry(shippedRow(), nobody)
    expect(shipped).toEqual({ kind: 'declaration', hash: DECLARATION_HASH })
    expect(identityOfEntry(copyRow(), nobody)).toEqual(shipped)
    expect(shipped === undefined ? undefined : integrationIdOf(shipped)).toBe(`integration:decl:${DECLARATION_HASH}`)
  })

  it('are turned off by the revocation list as one: when it names the declaration, and when it names the origin each is served as', () => {
    const listing = (value: string, kind: 'hash' | 'origin') => indexRevocations({ issued: 1, entries: [{ kind, value, reason: 'Judges nobody honestly.' }] })
    expect(revocationReasonOf(listing(DECLARATION_HASH, 'hash'), shippedRow())).toBe('Judges nobody honestly.')
    expect(revocationReasonOf(listing(DECLARATION_HASH, 'hash'), copyRow())).toBe('Judges nobody honestly.')
    expect(revocationReasonOf(listing(COMPONENTS_ORIGIN, 'origin'), shippedRow())).toBe('Judges nobody honestly.')
    expect(revocationReasonOf(listing(COPY_ORIGIN, 'origin'), copyRow())).toBe('Judges nobody honestly.')
    expect(turnOffRevoked([shippedRow()], listing(DECLARATION_HASH, 'hash')).map((entry) => entry.state)).toEqual(['off'])
    expect(turnOffRevoked([copyRow()], listing(DECLARATION_HASH, 'hash')).map((entry) => entry.state)).toEqual(['off'])
  })

  it('draw the same row on the list and the same detail page, except for where they came from and the record of an install', () => {
    const rowOf = (entry: IntegrationEntry) => pageList([entry], []).rows.find((row) => row.key === SCORE_KEY)
    const detailOf = (entry: IntegrationEntry) => entryDetail({ all: [entry], id: entry.id, grant: undefined, facts: FACTS, resolved: { connection: 'not rated', score: undefined } })
    const [listed, detailed] = [rowOf(shippedRow()), detailOf(shippedRow())]
    expect(listed).toBeDefined()
    expect(detailed).toBeDefined()
    expect(without(listed ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(rowOf(copyRow()) ?? {}, ONLY_PRE_INSTALLED))
    expect(without(detailed ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(detailOf(copyRow()) ?? {}, ONLY_PRE_INSTALLED))
  })
})
