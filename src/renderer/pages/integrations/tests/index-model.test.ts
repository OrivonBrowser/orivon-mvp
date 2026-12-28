import { describe, expect, it } from 'vitest'
import { NODE_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { indexGroups, loadingHeadOf, rowFor, typeFacts } from '../index-model.js'
import { INDEX } from '../registry.js'
import { restFor } from '../router.js'
import type { Place } from '../router.js'
import type { IndexItem, IntegrationRow, IntegrationType, Snapshot } from '../types.js'

const row = (id: string, type: IntegrationRow['type'], status: IntegrationRow['health']['status'] = 'working'): IntegrationRow => ({
  id, key: 'k', type, name: id, builtIn: true, state: 'on', order: 1, isDefault: false, health: { status }, privateWindows: false
})
const SNAPSHOT: Snapshot = { rows: [row('a', 'network-node'), row('b', 'network-node'), row('c', 'search', 'failing')], groups: [], gaps: [] }
const EMPTY: Snapshot = { rows: [], groups: [], gaps: [] }
const items = INDEX.filter((item): item is IndexItem => item !== 'separator')

describe('indexGroups', () => {
  it('lists every row of the registry in its order, each with the part of the address after the section', () => {
    const links = indexGroups(INDEX, SNAPSHOT).flat()
    expect(links.map((link) => link.id)).toEqual(items.map((item) => item.id))
    expect(links.map((link) => link.label)).toEqual(items.map((item) => item.label))
    expect(links.map((link) => link.rest)).toEqual(items.map((item) => restFor(item.place)))
    expect(links.at(-1)?.id).toBe('health')
  })

  it('groups the rows where the registry ends a group: the places, then Health alone', () => {
    const groups = indexGroups(INDEX, SNAPSHOT)
    expect(groups.map((group) => group.length)).toEqual([items.length - 1, 1])
    expect(groups[1]?.[0]?.id).toBe('health')
    expect(groups[0]?.at(-1)?.id).toBe('unpacked')
  })

  it('leaves out a group with no row, however many separators stand together', () => {
    const item = items[0] as IndexItem
    expect(indexGroups(['separator', item, 'separator', 'separator'], EMPTY).map((group) => group.map((link) => link.id))).toEqual([[item.id]])
    expect(indexGroups([], EMPTY)).toEqual([])
  })

  it('hands each row the place it opens, so a tile can say whose providers it previews', () => {
    const links = indexGroups(INDEX, SNAPSHOT).flat()
    expect(links.map((link) => link.place)).toEqual(items.map((item) => item.place))
  })

  it('hands each row the glyph of its registry line', () => {
    const links = indexGroups(INDEX, SNAPSHOT).flat()
    expect(links.map((link) => link.icon)).toEqual(items.map((item) => item.icon))
  })

  it('counts what a type holds, once for each integration, and leaves the count off a row that has none', () => {
    const links = indexGroups(INDEX, SNAPSHOT).flat()
    const byId = (id: string) => links.find((link) => link.id === id)
    expect(byId('network-node')?.count).toBe(2)
    expect(byId('search')?.count).toBe(1)
    expect(byId('tunnel')?.count).toBe(0)
    expect(byId('loading')?.count).toBeNull()
    expect(byId('library')?.count).toBeNull()
    expect(byId('health')?.count).toBeNull()
  })

  it('counts the folders of Unpacked only while its switch is on', () => {
    const count = (snapshot: Snapshot) => indexGroups(INDEX, snapshot).flat().find((link) => link.id === 'unpacked')?.count
    expect(count({ ...SNAPSHOT, unpacked: { on: true, count: 2 } })).toBe(2)
    expect(count({ ...SNAPSHOT, unpacked: { on: true, count: 0 } })).toBe(0)
    expect(count({ ...SNAPSHOT, unpacked: { on: false, count: 2 } })).toBeNull()
    expect(count(SNAPSHOT)).toBeNull()
  })

  it('lights the dot of Health when something needs the person, and of no other row', () => {
    const lit = (snapshot: Snapshot): string[] => indexGroups(INDEX, snapshot).flat().filter((link) => link.attention).map((link) => link.id)
    expect(lit(SNAPSHOT)).toEqual(['health'])
    expect(lit(EMPTY)).toEqual([])
    expect(lit({ ...EMPTY, blocked: 'A file of your integrations cannot be used.' })).toEqual(['health'])
  })
})

describe('rowFor', () => {
  const idFor = (place: Place): string | null => rowFor(INDEX, place)

  it('names the row of a type for its list and for every place under it', () => {
    expect(idFor({ view: 'type', type: 'network-node' })).toBe('network-node')
    expect(idFor({ view: 'type', type: 'extension' })).toBe('extension')
    expect(idFor({ view: 'type', type: 'extension', extension: { view: 'shortcuts', id: null } })).toBe('extension')
  })

  it('names Loading and Health by their own rows', () => {
    expect(idFor({ view: 'loading' })).toBe('loading')
    expect(idFor({ view: 'health' })).toBe('health')
  })

  it('names no row for the index, an integration the registry does not hold, or a type the index does not list', () => {
    expect(idFor({ view: 'index' })).toBeNull()
    expect(idFor({ view: 'entry', id: 'x' })).toBeNull()
    expect(idFor({ view: 'type', type: 'data-gathering' })).toBeNull()
    expect(rowFor(INDEX, { view: 'entry', id: 'x' }, SNAPSHOT.rows)).toBeNull()
  })

  it('names the row of its type for the page of one integration, whichever key of it the registry lists first', () => {
    expect(rowFor(INDEX, { view: 'entry', id: 'a' }, SNAPSHOT.rows)).toBe('network-node')
    expect(rowFor(INDEX, { view: 'entry', id: 'c' }, SNAPSHOT.rows)).toBe('search')
  })

  it('names no row for the page of an integration whose type the index does not list', () => {
    expect(rowFor(INDEX, { view: 'entry', id: 'g' }, [row('g', 'data-gathering')])).toBeNull()
  })
})

describe('typeFacts', () => {
  it('names and draws each integration type as the registry line that opens its place does, Loading standing for the data-gathering rows', () => {
    const facts = typeFacts(INDEX)
    const line = (id: string): IndexItem => items.find((item) => item.id === id) as IndexItem
    expect(facts.get('network-node')?.label).toBe(line('network-node').label)
    expect(facts.get('network-node')?.icon).toBe(line('network-node').icon)
    expect(facts.get('data-gathering')?.label).toBe(line('loading').label)
    for (const item of items) if (item.place.view === 'type') expect(facts.get(item.place.type)?.label).toBe(item.label)
  })

  it('gives no facts for a place that is no type\'s (Health, Models), and the first line for a type two lines open', () => {
    const facts = typeFacts(INDEX)
    expect([...facts.values()].map((fact) => fact.label)).not.toContain('Health')
    const one = items.find((item) => item.place.view === 'type') as IndexItem
    const twin: IndexItem = { ...one, id: 'twin', label: 'Twin' }
    expect(typeFacts([one, 'separator', twin]).get((one.place as { type: IntegrationType }).type)?.label).toBe(one.label)
  })
})

describe('loadingHeadOf', () => {
  const source = (id: string, key: string, order: number): IntegrationRow => ({ ...row(id, 'data-gathering'), key, order })
  const loading: Snapshot = {
    rows: [source('builtin:load-owner', 'contenthash', 0), { ...source(NODE_ROW_ID, 'ipfs', 1), builtIn: false }, { ...source('https://swarm.orivon.eth#swarm', 'bzz', 2), builtIn: false }],
    groups: [],
    gaps: [{ id: 'gap:arw', key: 'arw', order: 3 }]
  }

  it('counts the loaders: not the owner\'s default, nor the place of a record type no source gathers', () => {
    expect(loadingHeadOf(INDEX, loading)).toMatchObject({ label: 'Loading', count: 2 })
  })

  it('has the glyph of the index line and no line under the title', () => {
    const head = loadingHeadOf(INDEX, EMPTY)
    expect(head.glyph).toBe(items.find((item) => item.id === 'loading')?.icon)
    expect(head).toMatchObject({ blurb: '', count: 0 })
  })
})
