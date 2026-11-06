import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { RELEASES_OWED_FILE, createReleasesOwed } from '../releases-owed.js'

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-owed-')); folders.push(made); return made }
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })
const fileOf = (userData: string): string => join(userData, 'integrations', RELEASES_OWED_FILE)

describe('the releases a site is owed', () => {
  it('lists the sites added, once each, in the order they were added', () => {
    const owed = createReleasesOwed({ userData: undefined })
    owed.add('https://a.example')
    owed.add('https://b.example')
    owed.add('https://a.example')
    expect(owed.list()).toEqual(['https://a.example', 'https://b.example'])
  })

  it('drops a site, and says nothing of one it never held', () => {
    const owed = createReleasesOwed({ userData: undefined })
    owed.add('https://a.example')
    owed.drop('https://b.example')
    owed.drop('https://a.example')
    expect(owed.list()).toEqual([])
  })

  it('says whether a drop reached the file, since a drop that did not leaves the site owed after a restart', () => {
    const userData = folder()
    const owed = createReleasesOwed({ userData, log: () => {} })
    owed.add('https://a.example')
    expect(owed.drop('https://a.example')).toBe(true)
    expect(owed.drop('https://a.example')).toBe(true)
    owed.add('https://b.example')
    rmSync(join(userData, 'integrations'), { recursive: true, force: true })
    writeFileSync(join(userData, 'integrations'), 'a file where the folder goes')
    expect(owed.drop('https://b.example')).toBe(false)
    expect(createReleasesOwed({ userData: undefined }).drop('https://c.example')).toBe(true)
  })

  it('survives a restart: the sites added are read again from the file, and a site dropped is not', () => {
    const userData = folder()
    const first = createReleasesOwed({ userData, log: () => {} })
    first.add('https://a.example')
    first.add('https://b.example')
    first.drop('https://a.example')
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8'))).toEqual({ version: 1, origins: ['https://b.example'] })
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual(['https://b.example'])
  })

  it('writes nothing when it is kept in memory, as a private window is', () => {
    const userData = folder()
    createReleasesOwed({ userData: undefined }).add('https://a.example')
    expect(() => readFileSync(fileOf(userData), 'utf8')).toThrow()
  })

  it('reads as empty, and is written over, when the file cannot be read', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), '{ not json')
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.list()).toEqual([])
    owed.add('https://a.example')
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual(['https://a.example'])
  })

  it('keeps only what is an origin, and no more than it has room for', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), JSON.stringify({ version: 1, origins: ['https://a.example', 7, null, 'x'.repeat(5000), 'https://b.example'] }))
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual(['https://a.example', 'https://b.example'])
    const owed = createReleasesOwed({ userData: undefined })
    for (let index = 0; index < 600; index += 1) owed.add(`https://site${String(index)}.example`)
    expect(owed.list().length).toBeLessThanOrEqual(500)
    expect(owed.list().at(-1)).toBe('https://site599.example')
  })
})
