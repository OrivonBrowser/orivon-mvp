import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { ORIGIN, OTHER_ORIGIN, installed, nodeDeclaration, profile } from './support.js'

// The records of grants.json and the rows of installed.json that name no site: no site's card lists them, so they have a card of their own, and setting them aside copies each file
// first, takes only them, and leaves what names a site where it is.
const dirOf = (userData: string): string => join(userData, 'integrations')
const write = (userData: string, name: string, text: string): void => {
  mkdirSync(dirOf(userData), { recursive: true })
  writeFileSync(join(dirOf(userData), name), text)
}
const NO_SITE_RECORD = '{"type":"teleport","note":"names nobody"}'
const NO_SITE_ROW = '{"type":"teleport","note":"names nobody either"}'
const record = (site: string, id: string): string => `{"principal":"integration:${site}#${id}","origin":"${site}","declarationId":"${id}","type":"teleport"}`
const row = (site: string, id: string): string => `{"id":"${site}#${id}","origin":"${site}","type":"teleport"}`
const grants = (...items: string[]): string => `{"version":1,"grants":[${items.join(',')}]}`
const rows = (...items: string[]): string => `{"version":1,"entries":[${items.join(',')}]}`
const copiesOf = (userData: string): string[] => readdirSync(dirOf(userData)).filter((name) => name.includes('.set-aside-')).sort()
const open = (userData: string): IntegrationsService => createIntegrationsService({ userData, privateSession: false, log: () => {} })

describe('what is kept that names no site', () => {
  it('counts the records and the rows apart from every site\'s, and lists no site for them', () => {
    const userData = profile()
    write(userData, 'grants.json', grants(NO_SITE_RECORD, record(ORIGIN, 'g')))
    write(userData, 'installed.json', rows(NO_SITE_ROW, row(ORIGIN, 'lib')))
    const service = open(userData)
    expect(service.keptHoldOf(null)).toEqual({ records: 2, rows: 1, stays: false, bundle: false })
    expect(service.keptSites().map((site) => site.origin)).toEqual([ORIGIN])
    expect(service.keptHoldOf(ORIGIN)).toMatchObject({ records: 2, rows: 1, stays: true })
    expect(open(profile()).keptHoldOf(null)).toEqual({ records: 0, rows: 0, stays: false, bundle: false })
  })

  it('stays held by a list this build cannot use, which no set-aside here frees', () => {
    const userData = profile()
    write(userData, 'installed.json', '{"version":2,"entries":[]}')
    expect(open(userData).keptHoldOf(null)).toMatchObject({ records: 0, stays: true })
  })
})

describe('setting aside what names no site', () => {
  it('copies each file first, byte for byte, writes both without them, and leaves what names a site', () => {
    const userData = profile()
    const grantsText = grants(NO_SITE_RECORD, record(ORIGIN, 'g'))
    const rowsText = rows(row(OTHER_ORIGIN, 'far'), NO_SITE_ROW)
    write(userData, 'grants.json', grantsText)
    write(userData, 'installed.json', rowsText)
    const service = open(userData)
    const heard = vi.fn()
    service.onChange(heard)
    const seen: string[][] = []
    const done = service.setAsideKept(null, { freeing: () => { seen.push(copiesOf(userData)) } })
    expect(done).toMatchObject({ ok: true, records: 2 })
    const copies = copiesOf(userData)
    expect(copies).toHaveLength(2)
    expect(seen).toEqual([copies])
    expect(readFileSync(join(dirOf(userData), copies.find((name) => name.startsWith('grants.')) ?? ''), 'utf8')).toBe(grantsText)
    expect(readFileSync(join(dirOf(userData), copies.find((name) => name.startsWith('installed.')) ?? ''), 'utf8')).toBe(rowsText)
    expect(readFileSync(join(dirOf(userData), 'grants.json'), 'utf8')).toBe(grants(record(ORIGIN, 'g')))
    expect(readFileSync(join(dirOf(userData), 'installed.json'), 'utf8')).toBe(rows(row(OTHER_ORIGIN, 'far')))
    expect(heard).toHaveBeenCalledTimes(1)
    expect(service.keptHoldOf(null)).toEqual({ records: 0, rows: 0, stays: false, bundle: false })
    expect(service.holdsUnreadable(ORIGIN)).toBe(true)
    expect(service.holdsUnreadable('https://third.example')).toBe(false)
    const restarted = open(userData)
    expect(restarted.keptHoldOf(null).records).toBe(0)
    expect(restarted.holdsUnreadable('https://third.example')).toBe(false)
    expect(restarted.keptSites().map((site) => site.origin)).toEqual([OTHER_ORIGIN, ORIGIN])
  })

  it('frees every site\'s integration that no installed row and no kept record naming a site holds, and says every site is freed', () => {
    const userData = profile()
    write(userData, 'grants.json', grants(NO_SITE_RECORD, record(ORIGIN, 'named')))
    const service = open(userData)
    expect(service.install(installed(nodeDeclaration('held', ['BTC_PRICE_0_1']), 'BTC_PRICE_0_1', ORIGIN)).ok).toBe(true)
    const stillHeld: boolean[] = []
    let every = false
    expect(service.setAsideKept(null, { freeing: (each) => { every = each.everySite; stillHeld.push(each.stillHeld(`integration:${ORIGIN}#held`), each.stillHeld(`integration:${ORIGIN}#named`), each.stillHeld(`integration:${ORIGIN}#traced`)) } })).toMatchObject({ ok: true })
    expect(every).toBe(true)
    expect(stillHeld).toEqual([true, true, false])
    expect(service.keptHoldsAlone(`${ORIGIN}#named`)).toBe(true)
  })

  it('answers no record kept for none, and refuses in a private window and while a file of the registry cannot be used', () => {
    const userData = profile()
    write(userData, 'grants.json', grants(record(ORIGIN, 'g')))
    expect(open(userData).setAsideKept(null)).toEqual({ ok: false, reason: 'unknown-entry' })
    const priv = profile()
    write(priv, 'grants.json', grants(NO_SITE_RECORD))
    expect(createIntegrationsService({ userData: priv, privateSession: true, log: () => {} }).setAsideKept(null)).toEqual({ ok: false, reason: 'private-session' })
    const blocked = profile()
    write(blocked, 'builtins.json', '{"version":2,"entries":[]}')
    write(blocked, 'installed.json', rows(NO_SITE_ROW))
    write(blocked, 'grants.json', grants(NO_SITE_RECORD))
    const service = open(blocked)
    const freeing = vi.fn()
    expect(service.setAsideKept(null, { freeing })).toEqual({ ok: false, reason: 'list-unreadable' })
    expect(freeing).not.toHaveBeenCalled()
    expect(readFileSync(join(dirOf(blocked), 'grants.json'), 'utf8')).toBe(grants(NO_SITE_RECORD))
    expect(copiesOf(blocked)).toEqual([])
  })

  it('puts the rows back when the records cannot be written, as a set-aside for a site does', () => {
    const userData = profile()
    write(userData, 'grants.json', grants(NO_SITE_RECORD))
    write(userData, 'installed.json', rows(NO_SITE_ROW))
    const service = open(userData)
    const first = service.setAsideKept(null, { freeing: () => { throw new Error('the disk refused') } })
    expect(first).toMatchObject({ ok: false, reason: 'not-saved' })
    expect(readFileSync(join(dirOf(userData), 'installed.json'), 'utf8')).toBe(rows(NO_SITE_ROW))
    expect(copiesOf(userData)).toEqual([])
    expect(service.keptHoldOf(null).records).toBe(2)
    expect(service.setAsideKept(null)).toMatchObject({ ok: true, records: 2 })
  })
})
