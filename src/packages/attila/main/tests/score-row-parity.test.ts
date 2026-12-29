// test:changed reads src/integrations/ src/main/integrations/ src/trust/ src/main/browsing/ src/main/preinstalled/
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
import { SCORE_KEY, scoreSourcesOf } from '../../../../main/integrations/builtins/scores.js'
import { ATTILA_DECLARATION } from '../../integration/declaration.js'
import { ATTILA_PACKET } from '../index.js'

const COPY_ORIGIN = 'https://copy.example'
const PACKET_ORIGIN = `https://${ATTILA_PACKET.address}`
const DECLARATION_HASH = declarationHashOf(ATTILA_DECLARATION)

/** The row the first start adds from the package's site, and a copy of the same declaration that another site offered and the person installed: both rows of one registry, which the build's list tells apart only by the origin. */
const shippedRow = (): IntegrationEntry => seeded(installed(ATTILA_DECLARATION, SCORE_KEY, { origin: PACKET_ORIGIN, declarationHash: DECLARATION_HASH }))[0] as IntegrationEntry
const copyRow = (): IntegrationEntry => seeded(installed(ATTILA_DECLARATION, SCORE_KEY, { origin: COPY_ORIGIN, declarationHash: DECLARATION_HASH }))[0] as IntegrationEntry
const nobody = (): IntegrationGrant | undefined => undefined

const without = <T extends object>(value: T, fields: readonly string[]): Partial<T> => Object.fromEntries(Object.entries(value).filter(([key]) => !fields.includes(key))) as Partial<T>

/** What a person reads of a row that differs between the package's row and a copy only because of where each came from: its id, its site and what the install recorded of it. */
const ONLY_PRE_INSTALLED = ['id', 'origin', 'site', 'update', 'verification', 'chips'] as const

const FACTS: DetailFacts = {
  titleOf: () => undefined,
  healthOf: (entry) => entry.state === 'off' ? { status: 'off' } : { status: 'working' },
  connectionOf: async () => 'not rated',
  siteGrants: () => [],
  restarts: new Map()
}

describe('the Web3 Score provider the package adds and an installed copy of its declaration', () => {
  it('are one row of the registry but for who serves it', () => {
    const own = shippedRow()
    const copy = copyRow()
    expect(own.origin).toBe(PACKET_ORIGIN)
    expect(own.builtIn).toBe(false)
    expect(own.principal).toBe(integrationPrincipal(PACKET_ORIGIN, ATTILA_DECLARATION.id))
    expect(own.declaration).toEqual(copy.declaration)
    expect(own.declarationHash).toBe(copy.declarationHash)
    expect(entryProvides(own)).toEqual(entryProvides(copy))
    expect(entryProvides(own)).toEqual(['WEB3_SCORE_0_1'])
  })

  it('give the same source to ask, but for the build\'s list pairing one of them with a package', () => {
    const listed = (origin: string): boolean => origin === PACKET_ORIGIN
    const [fromShipped] = scoreSourcesOf([shippedRow()], listed)
    const [fromCopy] = scoreSourcesOf([copyRow()], listed)
    expect(fromShipped).toEqual({ id: `${PACKET_ORIGIN}#${ATTILA_DECLARATION.id}`, name: ATTILA_DECLARATION.name, address: ATTILA_DECLARATION.address, listed: true })
    expect(fromCopy).toEqual({ id: `${COPY_ORIGIN}#${ATTILA_DECLARATION.id}`, name: ATTILA_DECLARATION.name, address: ATTILA_DECLARATION.address })
    expect(without(fromShipped ?? {}, ['id', 'listed'])).toEqual(without(fromCopy ?? {}, ['id']))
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

  it('are turned off by the revocation list as one: when it names the declaration, and when it names the origin each is served from', () => {
    const listing = (value: string, kind: 'hash' | 'origin') => indexRevocations({ issued: 1, entries: [{ kind, value, reason: 'Judges nobody honestly.' }] })
    expect(revocationReasonOf(listing(DECLARATION_HASH, 'hash'), shippedRow())).toBe('Judges nobody honestly.')
    expect(revocationReasonOf(listing(DECLARATION_HASH, 'hash'), copyRow())).toBe('Judges nobody honestly.')
    expect(revocationReasonOf(listing(PACKET_ORIGIN, 'origin'), shippedRow())).toBe('Judges nobody honestly.')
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
