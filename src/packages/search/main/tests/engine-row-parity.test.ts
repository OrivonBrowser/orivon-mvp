// test:changed reads src/integrations/ src/main/integrations/ src/main/browsing/
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import type { SearchIntegration } from '../../../../contracts/index.js'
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
import { searchFactsOf, searchSource, servedBy, web2EnginesOf, web3EnginesOf } from '../../../../main/integrations/builtins/search.js'
import { SEARCH_ORIGIN, SEARCH_ROWS } from '../index.js'

const COPY_ORIGIN = 'https://copy.example'
const serves = servedBy(new Set())

const shippedRows = (): readonly IntegrationEntry[] => seeded(...searchSource())
/** A copy of a shipped declaration that a site offered and the person installed. */
const copyOf = (declaration: SearchIntegration): IntegrationEntry => seeded(installed(declaration, 'search', { origin: COPY_ORIGIN, declarationHash: declarationHashOf(declaration) }))[0] as IntegrationEntry
const nobody = (): IntegrationGrant | undefined => undefined

const without = <T extends object>(value: T, fields: readonly string[]): Partial<T> => Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key))) as Partial<T>

/** What a person reads of a row that differs between a shipped row and a copy only because one is pre-installed: who it is, where it came from, that it cannot be removed, the install's own record, and its mark. */
const ONLY_PRE_INSTALLED = ['id', 'name', 'builtIn', 'origin', 'site', 'removable', 'removeWarning', 'update', 'verification', 'chips', 'privateWindows', 'search', 'icon', 'order', 'isDefault'] as const

const FACTS: DetailFacts = {
  titleOf: () => undefined,
  healthOf: (entry) => entry.state === 'off' ? { status: 'off' } : { status: 'working' },
  connectionOf: async () => 'not rated',
  siteGrants: () => [],
  restarts: new Map()
}

describe.each(SEARCH_ROWS.map((shipped) => [shipped.declaration.name, shipped] as const))('the shipped %s and an installed copy of its declaration', (_name, shipped) => {
  const own = (): IntegrationEntry => shippedRows().find((row) => row.id === shipped.rowId) as IntegrationEntry
  const copy = (): IntegrationEntry => copyOf(shipped.declaration)
  const engineOf = (entry: IntegrationEntry) => [...web2EnginesOf([entry], serves), ...web3EnginesOf([entry], serves)][0]

  it('are one row of the registry but for who serves it: a name the browser reserves, and none a site can hold', () => {
    expect(own().origin).toBe(SEARCH_ORIGIN)
    expect(own().principal).toBe(integrationPrincipal(SEARCH_ORIGIN, shipped.declaration.id))
    expect(own().declaration).toEqual(copy().declaration)
    expect(own().declarationHash).toBe(copy().declarationHash)
    expect(own().type).toBe(copy().type)
    expect(own().key).toBe(copy().key)
  })

  it('give the same engine to search with, but for its id, the site it came from and its mark', () => {
    const [fromShipped, fromCopy] = [engineOf(own()), engineOf(copy())]
    expect(fromShipped).toBeDefined()
    expect(fromShipped?.id).toBe(shipped.rowId)
    expect(fromShipped?.origin).toBeUndefined()
    expect(fromCopy?.id).toBe(`${COPY_ORIGIN}#${shipped.declaration.id}`)
    expect(fromCopy?.origin).toBe(COPY_ORIGIN)
    expect(without(fromShipped ?? {}, ['id', 'origin', 'icon'])).toEqual(without(fromCopy ?? {}, ['id', 'origin', 'icon']))
  })

  it('tell the page the same mode and address', () => {
    const [fromShipped, fromCopy] = [searchFactsOf(own(), serves), searchFactsOf(copy(), serves)]
    expect(fromShipped?.mode).toBe(shipped.declaration.mode ?? 'web2')
    expect(without(fromShipped ?? {}, ['engine'])).toEqual(without(fromCopy ?? {}, ['engine']))
  })

  it('ask no more of a shipped row that is off than of a copy', () => {
    expect(engineOf({ ...own(), state: 'off' })).toBeUndefined()
    expect(engineOf({ ...copy(), state: 'off' })).toBeUndefined()
  })

  it('are judged under one identity, their declaration, with no grant and no bundle to name it', () => {
    const identity = identityOfEntry(own(), nobody)
    expect(identity).toEqual({ kind: 'declaration', hash: declarationHashOf(shipped.declaration) })
    expect(identityOfEntry(copy(), nobody)).toEqual(identity)
    expect(identity === undefined ? undefined : integrationIdOf(identity)).toBe(`integration:decl:${declarationHashOf(shipped.declaration)}`)
  })

  it('are turned off by the revocation list as one: when it names the declaration, and when it names the origin each is served as', () => {
    const listing = (value: string, kind: 'hash' | 'origin') => indexRevocations({ issued: 1, entries: [{ kind, value, reason: 'Searches nobody honestly.' }] })
    const hash = declarationHashOf(shipped.declaration)
    expect(revocationReasonOf(listing(hash, 'hash'), own())).toBe('Searches nobody honestly.')
    expect(revocationReasonOf(listing(hash, 'hash'), copy())).toBe('Searches nobody honestly.')
    expect(revocationReasonOf(listing(SEARCH_ORIGIN, 'origin'), own())).toBe('Searches nobody honestly.')
    expect(revocationReasonOf(listing(COPY_ORIGIN, 'origin'), copy())).toBe('Searches nobody honestly.')
    expect(turnOffRevoked([own()], listing(hash, 'hash')).map((entry) => entry.state)).toEqual(['off'])
    expect(turnOffRevoked([copy()], listing(hash, 'hash')).map((entry) => entry.state)).toEqual(['off'])
  })

  it('draw the same row on the list and the same detail page, except for where they came from and the record of an install', () => {
    const rowOf = (entry: IntegrationEntry) => pageList([entry], []).rows.find((row) => row.key === 'search')
    const detailOf = (entry: IntegrationEntry) => entryDetail({ all: [entry], id: entry.id, grant: undefined, facts: FACTS, resolved: { connection: 'not rated', score: undefined } })
    const [listed, detailed] = [rowOf(own()), detailOf(own())]
    expect(listed).toBeDefined()
    expect(detailed).toBeDefined()
    expect(without(listed ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(rowOf(copy()) ?? {}, ONLY_PRE_INSTALLED))
    expect(without(detailed ?? {}, ONLY_PRE_INSTALLED)).toEqual(without(detailOf(copy()) ?? {}, ONLY_PRE_INSTALLED))
  })
})
