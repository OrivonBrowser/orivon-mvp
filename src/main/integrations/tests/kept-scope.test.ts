import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_ROWS } from '../entry-codec.js'
import { GrantStore, GrantStoreError } from '../grant-store.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, grantFor, profile } from './support.js'

// Which records of grants.json are kept "for a site" in the sense of the Delete question and of a set-aside: those this build cannot read that name the site,
// never one that names no site, which stays held for every site and goes with none, and never a readable record that only stands past the cap.
const quiet = (): void => {}
const grantsPath = (userData: string): string => join(userData, 'integrations', 'grants.json')
const named = (site: string, id: string): Record<string, unknown> => ({ principal: `integration:${site}#${id}`, origin: site, declarationId: id, type: 'teleport' })
const setAsideFiles = (userData: string): string[] => readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))

function listing (records: readonly unknown[]): string {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(grantsPath(userData), JSON.stringify({ version: 1, grants: records }))
  return userData
}

describe('a record this build cannot read that names no site', () => {
  it('is kept for no site: no card, no count and nothing for a set-aside to take, and every site stays held by it', () => {
    const userData = listing([{ type: 'teleport' }])
    const before = readFileSync(grantsPath(userData), 'utf8')
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(store.keptNamingFor(ORIGIN)).toEqual([])
    expect(store.keptNamingFor(OTHER_ORIGIN)).toEqual([])
    expect(store.keptSites()).toEqual([])
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    expect(store.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
    expect(() => store.setAsideKept(ORIGIN, 1700000000000)).toThrow(GrantStoreError)
    expect(readFileSync(grantsPath(userData), 'utf8')).toBe(before)
    expect(setAsideFiles(userData)).toEqual([])
  })

  it('stays in the file when a record that names the site is set aside, and still holds every site', () => {
    const userData = listing([{ type: 'teleport' }, named(ORIGIN, 'price')])
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(store.keptNamingFor(ORIGIN)).toHaveLength(1)
    expect(store.setAsideKept(ORIGIN, 1700000000000)).toMatchObject({ records: 1 })
    expect(store.keptNamingFor(ORIGIN)).toEqual([])
    expect(readFileSync(grantsPath(userData), 'utf8')).toContain('"type":"teleport"')
    expect(readFileSync(grantsPath(userData), 'utf8')).not.toContain('price')
    expect(store.holdsUnreadable(ORIGIN)).toBe(true)
    expect(store.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
    expect(setAsideFiles(userData)).toHaveLength(1)
  })

  it('holds the principal of every site, so a set-aside of a record that names the site frees none of them', () => {
    const store = new GrantStore(listing([{ type: 'teleport' }, named(OTHER_ORIGIN, 'far')]), { writable: true, log: quiet })
    expect(store.heldBesides(ORIGIN, `integration:${OTHER_ORIGIN}#far`)).toBe(true)
    expect(store.heldBesides(OTHER_ORIGIN, `integration:${OTHER_ORIGIN}#far`)).toBe(true)
    expect(store.heldBesides(OTHER_ORIGIN, `integration:${ORIGIN}#price`)).toBe(true)
  })

  it('does not hold a principal that the records which are set aside alone name', () => {
    const store = new GrantStore(listing([named(OTHER_ORIGIN, 'far'), named(ORIGIN, 'price')]), { writable: true, log: quiet })
    expect(store.heldBesides(OTHER_ORIGIN, `integration:${OTHER_ORIGIN}#far`)).toBe(false)
    expect(store.heldBesides(ORIGIN, `integration:${OTHER_ORIGIN}#far`)).toBe(true)
  })
})

describe('a readable record that stands past the cap', () => {
  const monero = cryptoDeclaration('monero')
  const all = Array.from({ length: MAX_ROWS + 1 }, (_, index) => grantFor(monero, `https://s${String(index)}.example`))
  const first = all[0]

  it('is no record this version cannot read: no card, no count for its site and nothing for a set-aside to take', () => {
    if (first === undefined) throw new Error('no records')
    const userData = listing(all)
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(store.holdsUnreadable(first.origin)).toBe(true)
    expect(store.keptNamingFor(first.origin).length).toBe(0)
    expect(store.keptSites()).toEqual([])
    expect(store.keptNamingFor(first.origin)).toEqual([])
    expect(() => store.setAsideKept(first.origin, 1700000000000)).toThrow(GrantStoreError)
    expect(readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))).toEqual([])
  })
})
