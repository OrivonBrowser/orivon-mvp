import { describe, expect, it } from 'vitest'
import { placeLinks } from '../places.js'
import { SIDEBAR } from '../registry.js'
import { restFor } from '../router.js'
import type { Place } from '../router.js'
import type { IntegrationRow, Snapshot } from '../types.js'

const row = (id: string, type: IntegrationRow['type'], status: IntegrationRow['health']['status'] = 'working'): IntegrationRow => ({
  id, key: 'k', type, name: id, builtIn: true, state: 'on', order: 1, isDefault: false, health: { status }, privateWindows: false
})
const SNAPSHOT: Snapshot = { rows: [row('a', 'network-node'), row('b', 'network-node'), row('c', 'search', 'failing')], groups: [], gaps: [] }

describe('placeLinks', () => {
  it('lists every sidebar line but the separator, in order, each with the part of the address after the section', () => {
    const links = placeLinks(SIDEBAR, { view: 'type', type: 'network-node' }, SNAPSHOT)
    const items = SIDEBAR.filter((item) => item !== 'separator')
    expect(links.map((link) => link.id)).toEqual(items.map((item) => item.id))
    expect(links.map((link) => link.rest)).toEqual(items.map((item) => restFor(item.place)))
    expect(links.at(-1)?.id).toBe('health')
  })

  it('hands each place the icon of its sidebar line', () => {
    const links = placeLinks(SIDEBAR, { view: 'type', type: 'network-node' }, SNAPSHOT)
    const items = SIDEBAR.filter((item) => item !== 'separator')
    expect(links.map((link) => link.icon)).toEqual(items.map((item) => item.icon))
  })

  it('marks exactly one place as current, and the Extensions type for every place under its list', () => {
    const current = (place: Place): string[] => placeLinks(SIDEBAR, place, SNAPSHOT).filter((link) => link.current).map((link) => link.id)
    expect(current({ view: 'type', type: 'network-node' })).toEqual(['network-node'])
    expect(current({ view: 'health' })).toEqual(['health'])
    expect(current({ view: 'loading' })).toEqual(['loading'])
    expect(current({ view: 'type', type: 'extension', extension: { view: 'shortcuts', id: null } })).toEqual(['extension'])
    expect(current({ view: 'entry', id: 'x' })).toEqual([])
  })

  it('counts what a type holds, and leaves the count off a line that has none', () => {
    const links = placeLinks(SIDEBAR, { view: 'type', type: 'network-node' }, SNAPSHOT)
    expect(links.find((link) => link.id === 'network-node')?.count).toBe(2)
    expect(links.find((link) => link.id === 'loading')?.count).toBeNull()
    expect(links.find((link) => link.id === 'library')?.count).toBeNull()
  })

  it('lights the dot of Health when something needs the person', () => {
    expect(placeLinks(SIDEBAR, { view: 'health' }, SNAPSHOT).find((link) => link.id === 'health')?.attention).toBe(true)
    expect(placeLinks(SIDEBAR, { view: 'health' }, { rows: [], groups: [], gaps: [] }).find((link) => link.id === 'health')?.attention).toBe(false)
  })
})
