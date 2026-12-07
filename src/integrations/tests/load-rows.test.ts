import { describe, expect, it } from 'vitest'
import type { Integration } from '../../contracts/index.js'
import { claimedRows, idleRows } from '../claimed-schemes.js'
import { declarationIdOf, declaredPosition, declaredRowAt, declaredRowsOf, landingIndex, loadFactsOf, loadRowEntryId, placeOf, plainFacts } from '../load-rows.js'
import { add, moveInList, removeIntegration, setState, updateDeclaration } from '../registry-edit.js'
import type { NewInstalled } from '../registry-edit.js'
import { entriesOfType } from '../registry-model.js'
import type { IntegrationEntry } from '../registry-model.js'
import { ORIGIN, accepted, builtIn, installed, seeded } from './fixtures.js'

const none = (): undefined => undefined
const NEXT_HASH = 'b'.repeat(64)

/** A source of the load order, put at the end of the list as the profile seeds it. */
const source = (name: string, type: string, extra: Partial<Parameters<typeof builtIn>[3]> = {}) => builtIn(name, 'data-gathering', type, { position: Number.MAX_SAFE_INTEGER, ...extra })

/** The rows of a profile that starts fresh: the owner, the sources tried first, the one tried after them, the stand-ins, and the site's own server. */
const FRESH = [
  source('owner', 'contenthash'),
  source('ipfs-node', 'ipfs', { place: 'early' }),
  source('swarm-node', 'bzz', { place: 'early' }),
  source('ethfs', 'ethfs', { place: 'early' }),
  source('ipfs-gateways', 'ipfs', { place: 'late' }),
  source('no-source-arw', 'arw', { placeholder: true }),
  source('no-source-magnet', 'magnet', { placeholder: true }),
  source('https', 'https'),
  source('http', 'http')
]
const fresh = (): readonly IntegrationEntry[] => seeded(...FRESH)
const idsOf = (entries: readonly IntegrationEntry[]): string[] => entriesOfType(entries, 'data-gathering').map((entry) => entry.id.replace('builtin:', ''))
const listOf = (entries: readonly IntegrationEntry[]): readonly IntegrationEntry[] => entriesOfType(entries, 'data-gathering')

const READER_ROW = { record: 'web3', place: 'late', mode: 'on', source: 'Sites on Ethereum', note: 'not checked: the integration reads the contract', offer: 'Load from the contract once' } as const
/** A protocol declaration that brings a row for the records of its scheme. */
const reader = (rows: readonly Record<string, unknown>[] = [READER_ROW], id = 'reader'): Integration => ({ type: 'protocol', id, name: 'Reader', schemes: ['web3'], loadRows: rows }) as unknown as Integration
const READER = reader()
const ROW_ID = `${ORIGIN}#reader@web3`

/** What installing the declaration writes: its protocol row for the scheme and a row for each row it declares. */
const installRows = (declaration: Integration): NewInstalled[] => [
  installed(declaration, 'web3'),
  ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
]

const withReader = (declaration: Integration = READER, before: readonly IntegrationEntry[] = fresh()): readonly IntegrationEntry[] =>
  installRows(declaration).reduce((entries, input) => accepted(add(entries, input)), before)

describe('landingIndex', () => {
  it('puts a late row of a type nothing holds right after the last late row, before the stand-ins and the web servers', () => {
    expect(landingIndex(listOf(fresh()), 'web3', 'late')).toBe(5)
  })

  it('puts a late row of a type that has rows right after the last row of that type in the part', () => {
    expect(landingIndex(listOf(fresh()), 'ipfs', 'late')).toBe(5)
  })

  it('never lands ahead of a row of its own record type, whichever part it joins', () => {
    expect(landingIndex(listOf(fresh()), 'ipfs', 'early')).toBe(5)
    expect(landingIndex(listOf(fresh()), 'bzz', 'late')).toBe(5)
  })

  it('puts an early row right after the last early row, and right after the owner when no row is early', () => {
    expect(landingIndex(listOf(fresh()), 'name', 'early')).toBe(4)
    expect(landingIndex(listOf(seeded(source('owner', 'contenthash'), source('https', 'https'), source('http', 'http'))), 'name', 'early')).toBe(1)
  })

  it('puts a late row right before the first stand-in or web server when no row is late', () => {
    expect(landingIndex(listOf(seeded(source('owner', 'contenthash'), source('ipfs-node', 'ipfs', { place: 'early' }), source('https', 'https'))), 'name', 'late')).toBe(2)
    expect(landingIndex(listOf(seeded(source('owner', 'contenthash'), source('no-source-arw', 'arw', { placeholder: true }), source('https', 'https'))), 'name', 'late')).toBe(1)
    expect(landingIndex([], 'name', 'late')).toBe(0)
    expect(landingIndex([], 'name', 'early')).toBe(0)
  })

  it('takes the place the person gave the stand-in of its type, even ahead of the rows tried first', () => {
    const moved = accepted(moveInList(fresh(), { id: 'builtin:no-source-arw', key: 'arw' }, 2))
    expect(idsOf(moved)).toEqual(['owner', 'ipfs-node', 'no-source-arw', 'swarm-node', 'ethfs', 'ipfs-gateways', 'no-source-magnet', 'https', 'http'])
    expect(landingIndex(listOf(moved), 'arw', 'late')).toBe(3)
  })

  it('lands behind every row tried first when the person put the order the other way round, and right after its own type where the person put that', () => {
    const turned = seeded(source('owner', 'contenthash'), source('ipfs-gateways', 'ipfs', { place: 'late' }), source('https', 'https'), source('http', 'http'), source('ipfs-node', 'ipfs', { place: 'early' }), source('swarm-node', 'bzz', { place: 'early' }))
    expect(landingIndex(listOf(turned), 'web3', 'late')).toBe(6)
    expect(landingIndex(listOf(turned), 'ipfs', 'late')).toBe(5)
    expect(landingIndex(listOf(turned), 'ipfs', 'early')).toBe(5)
  })

  it('stays behind the web servers the person put first', () => {
    const moved = accepted(moveInList(fresh(), { id: 'builtin:https', key: 'https' }, 1))
    expect(landingIndex(listOf(moved), 'web3', 'late')).toBe(6)
    expect(landingIndex(listOf(moved), 'name', 'early')).toBe(5)
  })
})

describe('the id of a row a declaration brings', () => {
  const second = reader([READER_ROW, { record: 'web3', id: 'second', source: 'Another', note: 'n' }])

  it('is the declaration followed by the record type, and by the row id when the declaration gave one', () => {
    expect(loadRowEntryId(ORIGIN, 'reader', 'web3')).toBe(ROW_ID)
    expect(loadRowEntryId(ORIGIN, 'reader', 'web3', 'second')).toBe(`${ROW_ID}.second`)
  })

  it('names the row it stands for back, and no row the declaration does not bring', () => {
    expect(declaredRowAt(second, '@web3', 'web3')).toMatchObject({ record: 'web3', own: 'web3', source: 'Sites on Ethereum' })
    expect(declaredRowAt(second, '@web3.second', 'web3')).toMatchObject({ record: 'web3', rowId: 'second', own: 'second', source: 'Another' })
    expect(declaredRowAt(second, '@web3.third', 'web3')).toBeUndefined()
    expect(declaredRowAt(second, '@ipfs', 'web3')).toBeUndefined()
    expect(declaredRowAt(second, '@ipfs', 'ipfs')).toBeUndefined()
    expect(declaredRowAt(second, '@web3.', 'web3')).toBeUndefined()
    expect(declaredRowAt(second, 'web3', 'web3')).toBeUndefined()
  })

  it('takes every default a declaration leaves out: the part, the mode, the source, the words', () => {
    const [bare] = declaredRowsOf(reader([{ record: 'web3', note: 'n' }]))
    expect(bare).toEqual({ record: 'web3', own: 'web3', place: 'early', mode: 'on', source: 'Reader', note: 'n', worded: true })
    const [plain] = [plainFacts({ type: 'data-gathering', id: 'mirror', name: 'Mirror', records: ['ipfs'] } as Integration, 'ipfs')]
    expect(plain).toEqual({ record: 'ipfs', own: 'ipfs', place: 'late', mode: 'on', source: 'Mirror', note: 'Mirror', worded: false })
  })

  it('belongs to the declaration whose id it shares, for the removal and the update of the integration', () => {
    const entries = withReader()
    const row = entries.find((entry) => entry.id === ROW_ID) as IntegrationEntry
    expect(declarationIdOf(row)).toBe(`${ORIGIN}#reader`)
    expect(declarationIdOf(entries.find((entry) => entry.id === `${ORIGIN}#reader`) as IntegrationEntry)).toBe(`${ORIGIN}#reader`)
    expect(loadFactsOf(row)).toMatchObject({ record: 'web3', source: 'Sites on Ethereum', place: 'late' })
    expect(placeOf(row)).toBe('late')
    expect(placeOf(entries.find((entry) => entry.id === 'builtin:ipfs-node') as IntegrationEntry)).toBe('early')
  })
})

describe('a declaration installed, removed and updated', () => {
  it('adds its row where the rule lands it, in the mode it declares, and none for an integration that declares none', () => {
    const entries = withReader()
    expect(idsOf(entries)).toEqual(['owner', 'ipfs-node', 'swarm-node', 'ethfs', 'ipfs-gateways', ROW_ID, 'no-source-arw', 'no-source-magnet', 'https', 'http'])
    expect(entries.find((entry) => entry.id === ROW_ID)).toMatchObject({ type: 'data-gathering', key: 'web3', state: 'on', builtIn: false, name: 'Sites on Ethereum' })
    expect(idsOf(withReader(reader([{ ...READER_ROW, mode: 'ask' }]))).indexOf(ROW_ID)).toBe(5)
    expect(withReader(reader([{ ...READER_ROW, mode: 'ask' }])).find((entry) => entry.id === ROW_ID)?.state).toBe('ask')
    expect(withReader(reader([{ ...READER_ROW, mode: 'off' }])).find((entry) => entry.id === ROW_ID)?.state).toBe('off')
    expect(idsOf(withReader(reader([])))).toEqual(idsOf(fresh()))
  })

  it('lands each row of one declaration in the order declared, and a second declaration of a type after the first', () => {
    const two = reader([{ ...READER_ROW, id: 'a' }, { ...READER_ROW, id: 'b', source: 'B' }])
    expect(idsOf(withReader(two)).slice(5, 7)).toEqual([`${ROW_ID}.a`, `${ROW_ID}.b`])
    const other = reader([READER_ROW], 'other')
    const both = withReader(other, withReader(READER))
    expect(idsOf(both).slice(5, 7)).toEqual([ROW_ID, `${ORIGIN}#other@web3`])
  })

  it('never puts the row ahead of one the person placed, whatever order the person has', () => {
    const arranged = accepted(moveInList(accepted(moveInList(fresh(), { id: 'builtin:https', key: 'https' }, 1)), { id: 'builtin:ipfs-gateways', key: 'ipfs' }, 2))
    const before = idsOf(arranged)
    const after = idsOf(withReader(READER, arranged))
    expect(after.filter((id) => id !== ROW_ID)).toEqual(before)
    const at = after.indexOf(ROW_ID)
    for (const placed of ['https', 'ipfs-gateways', 'ipfs-node', 'swarm-node', 'ethfs']) expect(after.indexOf(placed)).toBeLessThan(at)
  })

  it('keeps the place the person gave the row when the integration is installed again after a removal of another', () => {
    const entries = accepted(moveInList(withReader(), { id: ROW_ID, key: 'web3' }, 1))
    const after = accepted(removeIntegration(withReader(reader([READER_ROW], 'other'), entries), `${ORIGIN}#other`))
    expect(idsOf(after)).toEqual(idsOf(entries))
    expect(idsOf(after).indexOf(ROW_ID)).toBe(1)
  })

  it('removes with the integration every row it brought, and leaves the rest of the order as it was', () => {
    const entries = withReader()
    expect(entries.filter((entry) => entry.id.startsWith(`${ORIGIN}#reader`)).map((entry) => entry.key)).toEqual(['web3', 'web3'])
    const after = accepted(removeIntegration(entries, `${ORIGIN}#reader`))
    expect(idsOf(after)).toEqual(idsOf(fresh()))
    expect(after.some((entry) => entry.id.startsWith(`${ORIGIN}#reader`))).toBe(false)
  })

  it('keeps the row and the mode the person gave it when an update still brings it, and words it from the new declaration', () => {
    const asked = accepted(setState(withReader(), { id: ROW_ID, key: 'web3' }, 'off'))
    const next = reader([{ ...READER_ROW, source: 'Contracts on Ethereum' }])
    const after = accepted(updateDeclaration(asked, `${ORIGIN}#reader`, { origin: ORIGIN, declaration: next, declarationHash: NEXT_HASH, installedAt: 9 }))
    expect(idsOf(after)).toEqual(idsOf(asked))
    expect(after.find((entry) => entry.id === ROW_ID)).toMatchObject({ state: 'off', name: 'Contracts on Ethereum', declaration: next, declarationHash: NEXT_HASH })
  })

  it('takes the row of an update that no longer brings it, and adds the row of one that brings another', () => {
    const entries = withReader()
    const dropped = accepted(updateDeclaration(entries, `${ORIGIN}#reader`, { origin: ORIGIN, declaration: reader([]), declarationHash: NEXT_HASH, installedAt: 9 }))
    expect(idsOf(dropped)).toEqual(idsOf(fresh()))
    expect(dropped.some((entry) => entry.id === `${ORIGIN}#reader` && entry.key === 'web3')).toBe(true)
    const wider = reader([READER_ROW, { record: 'web3', id: 'second', source: 'Second', note: 'n', mode: 'ask' }])
    const grown = accepted(updateDeclaration(entries, `${ORIGIN}#reader`, { origin: ORIGIN, declaration: wider, declarationHash: NEXT_HASH, installedAt: 9 }))
    expect(idsOf(grown).slice(5, 7)).toEqual([ROW_ID, `${ROW_ID}.second`])
    expect(grown.find((entry) => entry.id === `${ROW_ID}.second`)).toMatchObject({ state: 'ask', name: 'Second' })
  })
})

describe('where a row stands among those its declaration lists', () => {
  const rows = [{ record: 'arw', id: 'first', note: 'n' }, { record: 'arw', id: 'second', note: 'n' }, { record: 'ipfs', note: 'n' }]
  const entries = withReader(reader(rows, 'many'))
  const at = (id: string): number => declaredPosition(entries.find((entry) => entry.id === id) as IntegrationEntry)

  it('is the place the declaration lists it in, whatever place the registry holds it in', () => {
    expect([`${ORIGIN}#many@arw.first`, `${ORIGIN}#many@arw.second`, `${ORIGIN}#many@ipfs`].map(at)).toEqual([0, 1, 2])
  })

  it('is after every listed row for a row the declaration does not list, and for an entry that is no row of the load order', () => {
    const declaration = { type: 'data-gathering', id: 'mirror', name: 'Mirror', records: ['ipfs'], loadRows: [{ record: 'arw', id: 'other', note: 'n' }] } as unknown as Integration
    const plain = accepted(add(fresh(), installed(declaration, 'ipfs')))
    expect(declaredPosition(plain.find((entry) => entry.id === `${ORIGIN}#mirror`) as IntegrationEntry)).toBe(1)
    expect(declaredPosition(entries.find((entry) => entry.id === 'builtin:owner') as IntegrationEntry)).toBe(Number.MAX_SAFE_INTEGER)
  })
})

describe('the rows that are read', () => {
  const reading = (entries: readonly IntegrationEntry[], revocationOf: (entry: IntegrationEntry) => string | undefined = none): string[] => claimedRows(entries, revocationOf).map((found) => found.row)

  it('names each row of a protocol that is on, with the scheme its records are addressed in and the protocol that reads it', () => {
    const [found] = claimedRows(withReader(), none)
    expect(found).toMatchObject({ row: ROW_ID, record: 'web3', scheme: 'web3' })
    expect(found?.reader.id).toBe(`${ORIGIN}#reader`)
  })

  it('carries the words its declaration gave the row, and a default for each it left out', () => {
    expect(claimedRows(withReader(), none)[0]?.words).toEqual({ source: READER_ROW.source, note: READER_ROW.note, offer: READER_ROW.offer })
    expect(claimedRows(withReader(reader([{ record: 'web3', place: 'late' }])), none)[0]?.words).toEqual({ source: 'Reader', note: 'Reader' })
  })

  it('takes the scheme of a row\'s records from the protocol that declared it, whatever type of record the row loads, and tells the name its declaration gave the row', () => {
    const declaration = { type: 'protocol', id: 'mine', name: 'Mine', schemes: ['mynet'], loadRows: [{ record: 'arw', place: 'late', mode: 'on', note: 'checked by it' }, { record: 'arw', id: 'second', note: 'also' }] } as unknown as Integration
    const entries = [installed(declaration, 'mynet'), ...declaredRowsOf(declaration).map((facts) => installed(declaration, facts.record, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))].reduce((held, input) => accepted(add(held, input)), fresh())
    expect(claimedRows(entries, none).map((found) => [found.row, found.record, found.scheme, found.own])).toEqual([[`${ORIGIN}#mine@arw`, 'arw', 'mynet', 'arw'], [`${ORIGIN}#mine@arw.second`, 'arw', 'mynet', 'second']])
  })

  it('names none while its integration is off, idle or turned off by the revocation list', () => {
    const entries = withReader()
    expect(reading(entries)).toEqual([ROW_ID])
    expect(reading(accepted(setState(entries, { id: `${ORIGIN}#reader`, key: 'web3' }, 'off')))).toEqual([])
    expect(reading(accepted(setState(entries, { id: `${ORIGIN}#reader`, key: 'web3' }, 'idle')))).toEqual([])
    expect(reading(entries, (entry) => entry.id === `${ORIGIN}#reader` ? 'withdrawn' : undefined)).toEqual([])
  })

  it('names as idle the rows whose protocol is off, idle or revoked, and none of those that are read, or removed', () => {
    const entries = withReader()
    const idling = (list: readonly IntegrationEntry[], revocationOf: (entry: IntegrationEntry) => string | undefined = none): string[] => idleRows(list, revocationOf).map((found) => found.row)
    expect(idling(entries)).toEqual([])
    expect(idling(accepted(setState(entries, { id: `${ORIGIN}#reader`, key: 'web3' }, 'off')))).toEqual([ROW_ID])
    expect(idling(accepted(setState(entries, { id: `${ORIGIN}#reader`, key: 'web3' }, 'idle')))).toEqual([ROW_ID])
    expect(idling(entries, (entry) => entry.id === `${ORIGIN}#reader` ? 'withdrawn' : undefined)).toEqual([ROW_ID])
    expect(idling(accepted(removeIntegration(withReader(), `${ORIGIN}#reader`)))).toEqual([])
  })

  it('names none once the integration is removed, and none for a row whose protocol the registry does not hold', () => {
    expect(reading(accepted(removeIntegration(withReader(), `${ORIGIN}#reader`)))).toEqual([])
    expect(reading(withReader().filter((entry) => entry.id === ROW_ID))).toEqual([])
  })

  it('reads a row with the protocol that declared it, whichever other protocol is in use for the scheme, while that one is on', () => {
    const entries = withReader(reader([READER_ROW], 'other'), withReader(READER))
    expect(reading(entries)).toEqual([ROW_ID])
    const switched = accepted(setState(entries, { id: `${ORIGIN}#other`, key: 'web3' }, 'on'))
    expect(Object.fromEntries(claimedRows(switched, none).map((found) => [found.row, found.reader.id]))).toEqual({ [`${ORIGIN}#other@web3`]: `${ORIGIN}#other` })
  })
})
