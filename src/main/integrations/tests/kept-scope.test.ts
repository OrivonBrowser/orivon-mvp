import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { MAX_ROWS } from '../entry-codec.js'
import { GrantStore, GrantStoreError } from '../grant-store.js'
import { ORIGIN, OTHER_ORIGIN, cryptoDeclaration, grantFor, profile } from './support.js'

// Which records of grants.json are kept "for a site" in the sense of the Delete question and of a set-aside: those this build cannot read that name the site,
// and those that name none, which may be anyone's; never a readable record that only stands past the cap.
const quiet = (): void => {}
const grantsPath = (userData: string): string => join(userData, 'integrations', 'grants.json')

function listing (records: readonly unknown[]): string {
  const userData = profile()
  mkdirSync(join(userData, 'integrations'), { recursive: true })
  writeFileSync(grantsPath(userData), JSON.stringify({ version: 1, grants: records }))
  return userData
}

describe('a record this build cannot read that names no site', () => {
  it('is kept for every site, listed under none, and taken by the set-aside of any site, which then stands for it', () => {
    const userData = listing([{ type: 'teleport' }])
    const store = new GrantStore(userData, { writable: true, log: quiet })
    expect(store.keptNamingFor(ORIGIN).length).toBe(1)
    expect(store.keptNamingFor(OTHER_ORIGIN).length).toBe(1)
    expect(store.keptSites()).toEqual([])
    expect(store.keptNamingFor(ORIGIN)).toEqual([{ origins: [ORIGIN], principals: [], unnamed: true }])
    expect(store.setAsideKept(ORIGIN, 1700000000000)).toMatchObject({ records: 1 })
    expect(store.keptNamingFor(OTHER_ORIGIN).length).toBe(0)
    expect(readFileSync(grantsPath(userData), 'utf8')).not.toContain('teleport')
    expect(readdirSync(join(userData, 'integrations')).filter((name) => name.startsWith('grants.set-aside-'))).toHaveLength(1)
  })

  it('does not stay as a hold on the principal a record that is not set aside names', () => {
    const named = { principal: `integration:${OTHER_ORIGIN}#far`, origin: OTHER_ORIGIN, declarationId: 'far', type: 'teleport' }
    const store = new GrantStore(listing([{ type: 'teleport' }, named]), { writable: true, log: quiet })
    expect(store.heldBesides(ORIGIN, `integration:${OTHER_ORIGIN}#far`)).toBe(true)
    expect(store.heldBesides(OTHER_ORIGIN, `integration:${OTHER_ORIGIN}#far`)).toBe(false)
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
