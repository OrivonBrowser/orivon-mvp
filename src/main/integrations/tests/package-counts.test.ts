// Which packages the usage statistics count and what counts as using one: only a package a page of a Featured app asked the browser to add, while an
// origin still holds a row of it; and a provider's answer or the opening of a package page, noted once a minute at most for each.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { FEATURED_APPS } from '../../../packages/featured-apps.js'
import { featuredOrigins } from '../featured-origins.js'
import { reportablePackages } from '../package-counts.js'
import { createPackageNames } from '../package-names.js'
import type { PackageRecord } from '../package-names.js'
import { FORWARD_EVERY_MS, createPackageUse } from '../package-use.js'
import { builtIn, installed, nodeDeclaration, seeded } from './support.js'

const STORE = 'https://store.orivon.eth'
const TYPED = 'https://typed.example'
const PAGE = 'https://page.example'
const LIVE = (): boolean => true

const names = (records: readonly PackageRecord[]): ReturnType<typeof createPackageNames> => {
  const kept = createPackageNames({ userData: undefined })
  for (const record of records) kept.keep(record, LIVE)
  return kept
}
const record = (origin: string, name: string, askedBy?: string): PackageRecord => ({ origin, name, title: name, ...(askedBy === undefined ? {} : { askedBy }) })
const rowOf = (origin: string, id = 'node'): IntegrationEntry => seeded(installed(nodeDeclaration(id, ['XMR_NET_0_1']), 'XMR_NET_0_1', origin))[0] as IntegrationEntry

describe('the origins whose installs are counted by name', () => {
  it('are the https origins of the built-in catalogue\'s apps, one for each, and of no other app the new tab features', () => {
    const shipped = JSON.parse(readFileSync(new URL('../../../renderer/newtab/featured/featured.json', import.meta.url), 'utf8')) as Array<{ url: string }>
    const origins = featuredOrigins({})
    expect([...origins].sort()).toEqual(FEATURED_APPS.map((app) => `https://${app.host}`).sort())
    expect(origins.has(STORE)).toBe(true)
    expect(origins.size).toBeLessThan(shipped.length)
  })

  it('hold the Orivon Store at the name it opens at, and nothing at the name it left', () => {
    const origins = featuredOrigins({})
    expect(origins.has('https://store.orivon.eth')).toBe(true)
    expect(origins.has('https://store.orivonstack.eth')).toBe(false)
  })

  it('name no origin from the environment in a build that is not a test build', () => {
    expect(featuredOrigins({ ORIVON_TEST_FEATURED_ORIGINS: 'http://127.0.0.1:9' }).has('http://127.0.0.1:9')).toBe(false)
  })
})

describe('reportablePackages', () => {
  const origins = new Set([STORE])

  it('names a package a Featured app asked for while its origin holds a row', () => {
    const source = { entries: [rowOf(PAGE)], names: names([record(PAGE, 'com.example.listed', STORE)]) }
    expect(reportablePackages(source, origins)).toEqual(['com.example.listed'])
  })

  it('never names a package nobody asked for: a typed address, Add from a site, or a package with no record of who asked', () => {
    const source = { entries: [rowOf(TYPED), rowOf(PAGE, 'other')], names: names([record(TYPED, 'com.example.typed'), record(PAGE, 'com.example.page', 'https://elsewhere.example')]) }
    expect(reportablePackages(source, origins)).toEqual([])
  })

  it('never names a package the page of a site that is not Featured asked for', () => {
    expect(reportablePackages({ entries: [rowOf(PAGE)], names: names([record(PAGE, 'com.example.listed', 'https://not-featured.example')]) }, origins)).toEqual([])
  })

  it('does not name a package whose origin holds nothing any more', () => {
    expect(reportablePackages({ entries: [], names: names([record(PAGE, 'com.example.listed', STORE)]) }, origins)).toEqual([])
    expect(reportablePackages({ entries: seeded(builtIn('node', 'network-node', 'XMR_NET_0_1')), names: names([record(PAGE, 'com.example.listed', STORE)]) }, origins)).toEqual([])
  })

  it('names nothing while the names are not published, and keeps no name of the browser\'s own', () => {
    expect(reportablePackages({ entries: [rowOf(PAGE)], names: undefined }, origins)).toEqual([])
    const reserved = { list: () => [record(PAGE, 'orivon.ipfs', STORE)] }
    expect(reportablePackages({ entries: [rowOf(PAGE)], names: reserved }, origins)).toEqual([])
  })

  it('lists each name once, sorted', () => {
    const source = { entries: [rowOf(PAGE), rowOf('https://b.example')], names: names([record('https://b.example', 'org.b.tool', STORE), record(PAGE, 'com.a.tool', STORE)]) }
    expect(reportablePackages(source, origins)).toEqual(['com.a.tool', 'org.b.tool'])
  })
})

describe('what counts as using a package', () => {
  const row = rowOf(PAGE)
  const principal = integrationPrincipal(PAGE, 'node') ?? ''

  function watching (): { used: ReturnType<typeof createPackageUse>, noted: string[], advance: (ms: number) => void } {
    let now = 1_000_000
    const noted: string[] = []
    const used = createPackageUse({ entries: () => [row], names: () => names([record(PAGE, 'com.example.listed', STORE)]), note: (name) => { noted.push(name) }, now: () => now })
    return { used, noted, advance: (ms) => { now += ms } }
  }

  it('is a provider of the package answering a call', () => {
    const { used, noted } = watching()
    used.answered(principal)
    expect(row.principal).toBe(principal)
    expect(noted).toEqual(['com.example.listed'])
  })

  it('is not a provider that is no row of an installed package, or a built-in row', () => {
    const { used, noted } = watching()
    used.answered('builtin:esplora')
    used.answered('integration:https://nobody.example#x')
    expect(noted).toEqual([])
  })

  it('is the page of the package opening', () => {
    const { used, noted } = watching()
    used.pageOpened('com.example.listed')
    expect(noted).toEqual(['com.example.listed'])
  })

  it('is looked up once a minute for a package that answers many calls, and again after the minute', () => {
    const { used, noted, advance } = watching()
    for (let call = 0; call < 50; call++) used.answered(principal)
    expect(noted).toHaveLength(1)
    advance(FORWARD_EVERY_MS)
    used.answered(principal)
    expect(noted).toHaveLength(2)
  })
})
