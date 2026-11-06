import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { RELEASES_OWED_FILE, createReleasesOwed } from '../releases-owed.js'

vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return { ...actual, writeFileAtomic: vi.fn(actual.writeFileAtomic) }
})

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-owed-')); folders.push(made); return made }
afterEach(() => {
  vi.mocked(writeFileAtomic).mockClear()
  for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true })
})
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

describe('what the list says when the file cannot be written', () => {
  const unwritable = (userData: string): void => {
    rmSync(join(userData, 'integrations'), { recursive: true, force: true })
    writeFileSync(join(userData, 'integrations'), 'a file where the folder goes')
  }

  it('does not list a site whose add was not saved, and says so, since a restart would not find it', () => {
    const userData = folder()
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.add('https://kept.example')).toBe(true)
    unwritable(userData)
    expect(owed.add('https://lost.example')).toBe(false)
    expect(owed.list()).toEqual(['https://kept.example'])
  })

  it('keeps listing a site whose drop was not saved, so memory and the file say the same', () => {
    const userData = folder()
    const owed = createReleasesOwed({ userData, log: () => {} })
    owed.add('https://a.example')
    owed.add('https://b.example')
    unwritable(userData)
    expect(owed.drop('https://a.example')).toBe(false)
    expect(owed.list()).toEqual(['https://a.example', 'https://b.example'])
  })

  it('says a site is owed when it already was, and that it is not when it already was not, whatever the file does', () => {
    const userData = folder()
    const owed = createReleasesOwed({ userData, log: () => {} })
    owed.add('https://a.example')
    unwritable(userData)
    expect(owed.add('https://a.example')).toBe(true)
    expect(owed.drop('https://never.example')).toBe(true)
  })

  it('says a site is not owed when its origin is not one a list can hold', () => {
    const owed = createReleasesOwed({ userData: undefined })
    expect(owed.add('')).toBe(false)
    expect(owed.add('x'.repeat(5000))).toBe(false)
    expect(owed.list()).toEqual([])
  })

  it('tries a failed save once more, so one busy moment does not leave the site unlisted', () => {
    const userData = folder()
    const owed = createReleasesOwed({ userData, log: () => {} })
    vi.mocked(writeFileAtomic).mockImplementationOnce(() => { throw new Error('busy') })
    expect(owed.add('https://a.example')).toBe(true)
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8'))).toEqual({ version: 1, origins: ['https://a.example'] })
    vi.mocked(writeFileAtomic).mockImplementationOnce(() => { throw new Error('busy') })
    expect(owed.drop('https://a.example')).toBe(true)
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8'))).toEqual({ version: 1, origins: [] })
  })

  it('gives up after the second failure, and leaves the list as it was', () => {
    const userData = folder()
    const owed = createReleasesOwed({ userData, log: () => {} })
    owed.add('https://a.example')
    vi.mocked(writeFileAtomic).mockClear()
    vi.mocked(writeFileAtomic).mockImplementationOnce(() => { throw new Error('read-only') }).mockImplementationOnce(() => { throw new Error('read-only') })
    expect(owed.add('https://b.example')).toBe(false)
    expect(vi.mocked(writeFileAtomic)).toHaveBeenCalledTimes(2)
    expect(owed.list()).toEqual(['https://a.example'])
  })
})
