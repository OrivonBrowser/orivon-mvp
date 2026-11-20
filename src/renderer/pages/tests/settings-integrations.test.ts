import { describe, expect, it, vi } from 'vitest'
import type { Row } from '../settings/model.js'
import { attentionDot } from '../settings/nav.js'
import { searchRows } from '../settings/search.js'
import { integrations } from '../settings/sections/integrations.js'
import { listedSections } from '../settings/sections/index.js'
import { packageRow } from '../settings/sections/integration-packages.js'
import { INDEX } from '../integrations/registry.js'
import { pathFor as integrationsPathFor, restFor } from '../integrations/router.js'

const shown = (): boolean => true

describe('the Integrations section', () => {
  it('draws a body, listed with no rows of its own on the page', () => {
    expect(integrations.body).toBeTypeOf('function')
    expect(listedSections([integrations])).toEqual([integrations])
  })

  it('watches its own registry for the dot of its line, which the other sections have no body to give', () => {
    expect(integrations.watchAttention).toBeTypeOf('function')
  })

  it('has one searchable row for the section, one for the list of every package and one for each row of its index', () => {
    const places = INDEX.filter((item) => item !== 'separator')
    expect(integrations.rows.map((row) => row.id)).toEqual(['integrations-add', 'integrations-packages', ...places.map((item) => `integrations-${item.id}`)])
    for (const [index, item] of places.entries()) {
      const row = integrations.rows[index + 2] as Row
      expect(row.label).toBe(item.label)
      expect(row.rest, row.id).toBe(restFor(item.place))
      expect(row.help, row.id).not.toBe('')
    }
  })

  it.each([
    ['nodes', 'integrations-network-node'],
    ['scores', 'integrations-web3-score'],
    ['loading', 'integrations-loading'],
    ['extensions', 'integrations-extension'],
    ['link handlers', 'integrations-link-scheme'],
    ['health', 'integrations-health'],
    ['add from a site', 'integrations-add']
  ])('is found by a search for %s, and the hit names the place it opens', (query, id) => {
    const hits = searchRows([integrations], query, shown)
    const hit = hits.find((each) => each.row.id === id)
    expect(hit, query).toBeDefined()
    expect(hit?.row.rest).toBe(id === 'integrations-add' ? '' : restFor(INDEX.filter((item) => item !== 'separator').find((item) => `integrations-${item.id}` === id)?.place ?? { view: 'health' }))
  })

  it('finds the list of every package, and the Info page of a package by its title, and says which place each opens', () => {
    expect(searchRows([integrations], 'all packages', shown)[0]?.row).toMatchObject({ id: 'integrations-packages', rest: '/packages' })
    const found = packageRow({ name: 'com.example.prices', title: 'Price desk', builtIn: false, verified: true, origin: 'https://prices.example', site: 'prices.example', members: [], hasGui: false })
    expect(found).toMatchObject({ id: 'integrations-package-com.example.prices', label: 'Price desk', rest: '/package/com.example.prices' })
    expect(found.help).toBe('The package com.example.prices. From prices.example.')
    const own = packageRow({ name: 'orivon.ipfs', title: 'IPFS', builtIn: true, verified: false, summary: 'Fetches content by its id.', members: [], hasGui: true })
    expect(own.help).toBe('Fetches content by its id.')
    const hits = searchRows([{ ...integrations, rows: [found, own] }], 'price desk', shown)
    expect(hits.map((hit) => hit.row.id)).toEqual(['integrations-package-com.example.prices'])
    expect(searchRows([{ ...integrations, rows: [found, own] }], 'prices.example', shown)).toHaveLength(1)
  })

  it('finds the places by the section\'s own name too', () => {
    expect(searchRows([integrations], 'integrations', shown)).toHaveLength(integrations.rows.length)
  })

  it('opens the index for the row of the section itself, and addresses that start with the section', () => {
    expect(integrations.rows[0]?.rest).toBe('')
    expect(restFor({ view: 'index' })).toBe('')
    expect(integrationsPathFor({ view: 'type', type: 'network-node' }).startsWith('/integrations')).toBe(true)
  })

  it('names the place each search hit opens, so a hit for a section opens that section and not the index', () => {
    const hit = searchRows([integrations], 'payments', shown).find((each) => each.row.id === 'integrations-payment')
    expect(hit?.row.rest).toBe('/type/payment')
    expect(searchRows([integrations], 'extensions', shown).find((each) => each.row.id === 'integrations-extension')?.row.rest).toBe('/type/extension')
  })
})

interface FakeNode { tag: string, attrs: Record<string, string>, children: unknown[], dataset: Record<string, string>, className: string, textContent: string, title: string, href: string, onclick?: (event: unknown) => void }

function fakeDocument (): void {
  vi.stubGlobal('document', {
    createElement: (tag: string): FakeNode & { append: (...nodes: unknown[]) => void, setAttribute: (name: string, value: string) => void, removeAttribute: (name: string) => void } => {
      const node = {
        tag, attrs: {} as Record<string, string>, children: [] as unknown[], dataset: {} as Record<string, string>, className: '', textContent: '', title: '', href: '',
        append: (...nodes: unknown[]) => { node.children.push(...nodes) },
        setAttribute: (name: string, value: string) => { node.attrs[name] = value },
        removeAttribute: (name: string) => { delete node.attrs[name] }
      }
      return node
    },
    createTextNode: (text: string) => ({ text })
  })
}

describe('attentionDot', () => {
  it('is the amber dot, with the words a pointer shows for it', () => {
    fakeDocument()
    const dot = attentionDot() as unknown as FakeNode
    expect(dot.tag).toBe('span')
    expect(dot.className).toBe('dot warn')
    expect(dot.title).toBe('Something needs your attention')
    vi.unstubAllGlobals()
  })
})
