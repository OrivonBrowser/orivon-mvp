import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseCatalogueFeed } from '../../../integrations/catalogue-feed.js'
import { add } from '../../../integrations/registry-edit.js'
import { FEATURED_APPS } from '../../../packages/featured-apps.js'
import { catalogueSource, FEATURED_CATALOGUE_ID, featuredFeed } from '../builtins/catalogue.js'

const shipped = JSON.parse(readFileSync(new URL('../../../renderer/newtab/featured/featured.json', import.meta.url), 'utf8')) as Array<{ id: string, name: string, url: string }>

describe('the built-in catalogue', () => {
  it('lists apps the new tab features, under the same id and name and at the address the new tab opens', () => {
    const onNewTab = new Map(shipped.map((app) => [app.id, [app.name, new URL(app.url).host]]))
    for (const app of FEATURED_APPS) expect(onNewTab.get(app.id), app.id).toEqual([app.name, app.host])
    expect(featuredFeed().entries.map((entry) => entry.address)).toEqual(FEATURED_APPS.map((app) => app.host))
  })

  it('has the Orivon Store at store.orivon.eth, and the apps not moved at their orivonstack.eth names', () => {
    const at = new Map(featuredFeed().entries.map((entry) => [entry.name, entry.address]))
    expect(at.get('Orivon Store')).toBe('store.orivon.eth')
    expect(at.get('Explore')).toBe('explore.orivonstack.eth')
    expect(at.get('The Lounge')).toBe('thelounge.orivonstack.eth')
  })

  it('is a feed Orivon reads back whole', () => {
    const feed = featuredFeed()
    expect(parseCatalogueFeed({ format: 'orivon-catalogue/1', name: feed.name, entries: feed.entries })).toEqual({ ok: true, feed })
  })

  it('is one built-in row of the catalogue type that the registry takes', () => {
    const rows = catalogueSource()
    expect(rows).toHaveLength(1)
    const added = add([], rows[0]!)
    expect(added.ok && added.entries.map((entry) => [entry.id, entry.type, entry.state])).toEqual([[FEATURED_CATALOGUE_ID, 'catalogue', 'on']])
  })

  it('offers no sponsored, paid or ranked field anywhere', () => {
    expect(JSON.stringify(featuredFeed())).not.toMatch(/sponsor|paid|rank|boost/i)
  })
})
