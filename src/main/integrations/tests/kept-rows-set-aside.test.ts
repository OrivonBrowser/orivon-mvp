import { chmodSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { GrantStoreError } from '../grant-store.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { namesOfIntegrations } from '../../libraries/names-of-integrations.js'
import { ORIGIN, OTHER_ORIGIN, installed, nodeDeclaration, profile } from './support.js'

// The rows of installed.json this build cannot read, set aside the way the records of grants.json are: listed on the Health card with the records, copied first, taken out of the file
// only after the copy is safe, and put back when a later step of the set-aside fails.
const dirOf = (userData: string): string => join(userData, 'integrations')
const installedPath = (userData: string): string => join(dirOf(userData), 'installed.json')
const grantsPath = (userData: string): string => join(dirOf(userData), 'grants.json')
const write = (path: string, text: string): void => {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}
const rows = (...items: string[]): string => `{"version":1,"entries":[${items.join(',')}]}`
const row = (site: string, id: string): string => `{"id":"${site}#${id}","origin":"${site}","type":"teleport"}`
/** A row the file spells in a way a re-serialisation would change: spaces, a repeated space, a number past the double. */
const ODD = `{ "id": "${OTHER_ORIGIN}#far",  "origin": "${OTHER_ORIGIN}", "type": "teleport", "big": 12345678901234567890 }`
const record = (site: string, id: string): string => `{"principal":"integration:${site}#${id}","origin":"${site}","declarationId":"${id}","type":"teleport"}`
const quiet = (): void => {}
const open = (userData: string): IntegrationsService => createIntegrationsService({ userData, privateSession: false, log: quiet })
const copiesOf = (userData: string): string[] => readdirSync(dirOf(userData)).filter((name) => name.startsWith('installed.set-aside-')).sort()

describe('the kept rows of installed.json, as the Health card lists them', () => {
  it('lists a site only a kept row is kept for, and counts it with the records of grants.json', () => {
    const userData = profile()
    write(installedPath(userData), rows(row(ORIGIN, 'lib')))
    const service = open(userData)
    expect(service.keptSites()).toEqual([{ origin: ORIGIN, records: 1, rows: 1, bundle: false, alsoFor: [] }])
    expect(service.keptHoldOf(ORIGIN)).toEqual({ records: 1, rows: 1, stays: false, bundle: false })
    expect(service.keptHoldOf(OTHER_ORIGIN)).toEqual({ records: 0, rows: 0, stays: false, bundle: false })
    write(grantsPath(userData), `{"version":1,"grants":[${record(ORIGIN, 'g')}]}`)
    const both = open(userData)
    expect(both.keptSites()).toEqual([{ origin: ORIGIN, records: 2, rows: 1, bundle: false, alsoFor: [] }])
    expect(both.keptHoldOf(ORIGIN)).toMatchObject({ records: 2, rows: 1 })
  })

  it('lists the other site a row names, which the set-aside of this one takes the row from', () => {
    const userData = profile()
    write(installedPath(userData), rows(`{"id":"${ORIGIN}#two","origin":"${ORIGIN}","principal":"integration:${OTHER_ORIGIN}#two","type":"teleport"}`))
    const service = open(userData)
    expect(service.keptSites().map(({ origin, alsoFor }) => ({ origin, alsoFor }))).toEqual([{ origin: OTHER_ORIGIN, alsoFor: [ORIGIN] }, { origin: ORIGIN, alsoFor: [OTHER_ORIGIN] }])
    expect(service.setAsideKept(ORIGIN)).toMatchObject({ ok: true, records: 1 })
    expect(service.holdsUnreadable(OTHER_ORIGIN)).toBe(false)
  })

  it('says a row past the cap or a list it cannot use also holds the site, which no set-aside here frees', () => {
    const userData = profile()
    write(installedPath(userData), '{"version":2,"entries":[]}')
    const service = open(userData)
    expect(service.keptHoldOf(ORIGIN)).toMatchObject({ records: 0, stays: true })
  })

  it('keeps a row that names no site for none: no card lists it, no count takes it and no set-aside does, while every site stays held by it', () => {
    const userData = profile()
    const nameless = '{"type":"teleport","note":"names nobody"}'
    write(installedPath(userData), rows(row(ORIGIN, 'lib'), nameless))
    const service = open(userData)
    expect(service.keptSites()).toEqual([{ origin: ORIGIN, records: 1, rows: 1, bundle: false, alsoFor: [] }])
    expect(service.keptHoldOf(ORIGIN)).toEqual({ records: 1, rows: 1, stays: true, bundle: false })
    expect(service.keptHoldOf(OTHER_ORIGIN)).toEqual({ records: 0, rows: 0, stays: true, bundle: false })
    expect(service.setAsideKept(OTHER_ORIGIN)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(service.setAsideKept(ORIGIN)).toMatchObject({ ok: true, records: 1 })
    expect(readFileSync(installedPath(userData), 'utf8')).toContain('names nobody')
    expect(readFileSync(installedPath(userData), 'utf8')).not.toContain('#lib')
    expect(service.holdsUnreadable(ORIGIN)).toBe(true)
    expect(service.keptHoldOf(ORIGIN)).toEqual({ records: 0, rows: 0, stays: true, bundle: false })
  })

  it('has the id of a kept row freed by the set-aside, and not the id of another', () => {
    const userData = profile()
    write(installedPath(userData), rows(row(ORIGIN, 'lib')))
    const service = open(userData)
    expect(service.keptHoldsAlone(`${ORIGIN}#lib`)).toBe(true)
    expect(service.keptHoldsAlone(`${ORIGIN}#other`)).toBe(false)
    expect(service.keptHoldsAlone(`${OTHER_ORIGIN}#lib`)).toBe(false)
  })
})

describe('setting aside a kept row of installed.json', () => {
  it('copies the file first, byte for byte, then writes it without the row and keeps the other rows as they were', () => {
    const userData = profile()
    const original = rows(row(ORIGIN, 'lib'), ODD)
    write(installedPath(userData), original)
    const service = open(userData)
    expect(service.install(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', 'https://third.example')).ok).toBe(true)
    const withReadable = readFileSync(installedPath(userData), 'utf8')
    const heard = vi.fn()
    service.onChange(heard)
    const seen: Array<{ copies: string[], file: string }> = []
    const result = service.setAsideKept(ORIGIN, { freeing: () => { seen.push({ copies: copiesOf(userData), file: readFileSync(installedPath(userData), 'utf8') }) } })
    expect(result).toMatchObject({ ok: true, records: 1 })
    const copies = copiesOf(userData)
    expect(copies).toHaveLength(1)
    expect(copies[0]).toMatch(/^installed\.set-aside-\d+\.json$/)
    expect(seen).toEqual([{ copies, file: withReadable }])
    expect(readFileSync(join(dirOf(userData), copies[0] ?? ''), 'utf8')).toBe(withReadable)
    const after = readFileSync(installedPath(userData), 'utf8')
    expect(after).not.toContain(`${ORIGIN}#lib`)
    expect(after).toContain(ODD)
    expect(after).toContain('https://third.example')
    expect(heard).toHaveBeenCalledTimes(1)
    expect(service.holdsUnreadable(ORIGIN)).toBe(false)
    expect(service.loadedWholeFor(ORIGIN)).toBe(true)
    expect(service.keptSites().map((site) => site.origin)).toEqual([OTHER_ORIGIN])
    expect(service.setAsideCopies().map((copy) => copy.name)).toEqual(copies)
    const restarted = open(userData)
    expect(restarted.holdsUnreadable(ORIGIN)).toBe(false)
    expect(restarted.holdsUnreadable(OTHER_ORIGIN)).toBe(true)
    expect(restarted.entries().filter((entry) => !entry.builtIn).map((entry) => entry.origin)).toEqual(['https://third.example'])
  })

  it('frees the principal the row names and not one an installed row holds', () => {
    const userData = profile()
    write(installedPath(userData), rows(row(ORIGIN, 'lib')))
    const service = open(userData)
    expect(service.install(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', ORIGIN)).ok).toBe(true)
    let freed: readonly string[] = []
    expect(service.setAsideKept(ORIGIN, { freed: (each) => { freed = each.principals } })).toMatchObject({ ok: true })
    expect(freed).toEqual([`integration:${ORIGIN}#lib`])
  })

  it.skipIf(process.getuid?.() === 0)('leaves the file and the row as they were, with no copy, when the copy cannot be made', () => {
    const userData = profile()
    const original = rows(row(ORIGIN, 'lib'))
    write(installedPath(userData), original)
    const service = open(userData)
    chmodSync(dirOf(userData), 0o500)
    try {
      const result = service.setAsideKept(ORIGIN)
      expect(result).toMatchObject({ ok: false, reason: 'not-saved' })
    } finally {
      chmodSync(dirOf(userData), 0o700)
    }
    expect(readFileSync(installedPath(userData), 'utf8')).toBe(original)
    expect(copiesOf(userData)).toEqual([])
    expect(service.holdsUnreadable(ORIGIN)).toBe(true)
  })

  it('leaves everything as it was, with no copy, when what the row held cannot be taken back', () => {
    const userData = profile()
    const original = rows(row(ORIGIN, 'lib'), ODD)
    write(installedPath(userData), original)
    const service = open(userData)
    const result = service.setAsideKept(ORIGIN, { freeing: () => { throw new Error('the disk refused') } })
    expect(result).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(readFileSync(installedPath(userData), 'utf8')).toBe(original)
    expect(copiesOf(userData)).toEqual([])
    expect(service.holdsUnreadable(ORIGIN)).toBe(true)
    expect(service.setAsideKept(ORIGIN)).toMatchObject({ ok: true })
  })

  it('takes the row and the records of the site together, with a copy of each file, and puts the row back when the records cannot be written', () => {
    const userData = profile()
    const original = rows(row(ORIGIN, 'lib'), ODD)
    write(installedPath(userData), original)
    write(grantsPath(userData), `{"version":1,"grants":[${record(ORIGIN, 'g')}]}`)
    const failing = open(userData)
    const spy = vi.spyOn(failing.grants, 'setAsideKept').mockImplementation((_origin, _at, beforeWrite) => {
      beforeWrite?.()
      throw new GrantStoreError('grants.json could not be written')
    })
    expect(failing.setAsideKept(ORIGIN)).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(readFileSync(installedPath(userData), 'utf8')).toBe(original)
    expect(copiesOf(userData)).toEqual([])
    expect(failing.holdsUnreadable(ORIGIN)).toBe(true)
    expect(failing.keptHoldOf(ORIGIN)).toMatchObject({ records: 2, rows: 1 })
    spy.mockRestore()
    const done = failing.setAsideKept(ORIGIN)
    expect(done).toMatchObject({ ok: true, records: 2 })
    expect(copiesOf(userData)).toHaveLength(1)
    expect(readdirSync(dirOf(userData)).filter((name) => name.startsWith('grants.set-aside-'))).toHaveLength(1)
    expect(failing.setAsideCopies().map((copy) => copy.name).sort()).toEqual(readdirSync(dirOf(userData)).filter((name) => name.includes('.set-aside-')).sort())
    expect(readFileSync(installedPath(userData), 'utf8')).toBe(rows(ODD))
    expect(readFileSync(grantsPath(userData), 'utf8')).not.toContain('teleport')
    expect(failing.holdsUnreadable(ORIGIN)).toBe(false)
  })

  it('is refused in a private window and for a site no row is kept for, and changes nothing', () => {
    const userData = profile()
    const original = rows(row(ORIGIN, 'lib'))
    write(installedPath(userData), original)
    expect(createIntegrationsService({ userData, privateSession: true, log: quiet }).setAsideKept(ORIGIN)).toEqual({ ok: false, reason: 'private-session' })
    expect(open(userData).setAsideKept(OTHER_ORIGIN)).toEqual({ ok: false, reason: 'unknown-entry' })
    expect(readFileSync(installedPath(userData), 'utf8')).toBe(original)
    expect(copiesOf(userData)).toEqual([])
  })

  it('lets the libraries of the shared store forget the hash a set-aside row named, which the copy does not hold for them', () => {
    const userData = profile()
    const hash = 'ab'.repeat(32)
    write(installedPath(userData), rows(`{"id":"${ORIGIN}#lib","origin":"${ORIGIN}","type":"library","hash":"${hash}"}`))
    const service = open(userData)
    expect(namesOfIntegrations(userData)?.blind).toBe(true)
    expect(service.setAsideKept(ORIGIN)).toMatchObject({ ok: true })
    expect(copiesOf(userData)).toHaveLength(1)
    expect(namesOfIntegrations(userData)).toMatchObject({ blind: false })
    expect([...namesOfIntegrations(userData)?.hashes ?? []]).not.toContain(hash)
  })
})
