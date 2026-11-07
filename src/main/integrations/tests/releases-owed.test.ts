import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { RELEASES_OWED_FILE, createOwedList, createReleasesOwed } from '../releases-owed.js'

vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return { ...actual, writeFileAtomic: vi.fn(actual.writeFileAtomic) }
})

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-owed-')); folders.push(made); return made }
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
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

describe('an entry of the list this build cannot read', () => {
  /** What a newer build or a hand edit could have left: spaced, numbered and escaped as JSON.stringify never writes it. */
  const FUTURE = '{ "origin": "https://future.example",  "since": 1.0, "s": "\\u00e9" }'
  const seed = (userData: string, text: string): void => {
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), text)
  }
  const textOf = (userData: string): string => readFileSync(fileOf(userData), 'utf8')

  it('is in the file byte for byte after the readable site next to it is settled and saved', () => {
    const userData = folder()
    seed(userData, `{"version":1,"origins":["https://a.example",${FUTURE}]}`)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.list()).toEqual(['https://a.example'])
    expect(owed.drop('https://a.example')).toBe(true)
    expect(textOf(userData)).toContain(FUTURE)
    expect(owed.list()).toEqual([])
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual([])
    expect(textOf(userData)).toContain(FUTURE)
  })

  it('keeps its place among the readable entries as sites are added and settled', () => {
    const userData = folder()
    seed(userData, `{"version":1,"origins":["https://a.example",${FUTURE},"https://b.example"]}`)
    const owed = createReleasesOwed({ userData, log: () => {} })
    owed.add('https://c.example')
    expect(JSON.parse(textOf(userData)).origins).toEqual(['https://a.example', JSON.parse(FUTURE), 'https://b.example', 'https://c.example'])
    owed.drop('https://a.example')
    expect(JSON.parse(textOf(userData)).origins).toEqual([JSON.parse(FUTURE), 'https://b.example', 'https://c.example'])
    owed.drop('https://b.example')
    expect(JSON.parse(textOf(userData)).origins).toEqual([JSON.parse(FUTURE), 'https://c.example'])
  })

  it('keeps every value that is no site this build reads, a number, a null, a text with no room for it and a repeat of none', () => {
    const userData = folder()
    const long = JSON.stringify('x'.repeat(5000))
    seed(userData, `{"version":1,"origins":[7,null,${long},"https://a.example","https://a.example"]}`)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.list()).toEqual(['https://a.example'])
    owed.add('https://b.example')
    expect(textOf(userData)).toBe(`{"version":1,"origins":[7,null,${long},"https://a.example","https://b.example"]}`)
  })

  describe('past the room the list has', () => {
    const sites = Array.from({ length: 503 }, (_, index) => `https://site${String(index)}.example`)
    const originsOf = (userData: string): string[] => (JSON.parse(textOf(userData)) as { origins: string[] }).origins

    it('reads the newest 500 and keeps the oldest as written, unread', () => {
      const userData = folder()
      seed(userData, JSON.stringify({ version: 1, origins: sites }))
      const owed = createReleasesOwed({ userData, log: () => {} })
      expect(owed.list()).toEqual(sites.slice(3))
      owed.drop('https://site500.example')
      expect(originsOf(userData)).toEqual([...sites.slice(0, 3), ...sites.slice(3, 500), ...sites.slice(501)])
    })

    it('reads the site that was added last after a restart, and the oldest read one is the one given up', () => {
      const userData = folder()
      seed(userData, JSON.stringify({ version: 1, origins: sites }))
      const owed = createReleasesOwed({ userData, log: () => {} })
      expect(owed.add('https://newest.example')).toBe(true)
      const next = createReleasesOwed({ userData, log: () => {} })
      expect(next.list()).toHaveLength(500)
      expect(next.list().at(-1)).toBe('https://newest.example')
      expect(next.list()).not.toContain(sites[3])
      expect(next.list()).toContain(sites[4])
    })

    it('takes the oldest one out with the site when the site is dropped, so a start does not find it owed after an upgrade', () => {
      const userData = folder()
      seed(userData, JSON.stringify({ version: 1, origins: sites }))
      const owed = createReleasesOwed({ userData, log: () => {} })
      expect(owed.holds(sites[0] ?? '')).toBe(true)
      expect(owed.list()).not.toContain(sites[0])
      expect(owed.drop(sites[0] ?? '')).toBe(true)
      expect(originsOf(userData)).not.toContain(sites[0])
      expect(originsOf(userData)).toHaveLength(502)
      expect(owed.holds(sites[0] ?? '')).toBe(false)
    })

    it('is told to a report, in words that name no site, when an entry is given up for room', () => {
      const userData = folder()
      seed(userData, JSON.stringify({ version: 1, origins: sites.slice(0, 500) }))
      const owed = createReleasesOwed({ userData, log: () => {} })
      expect(noted).toEqual([])

      expect(owed.add('https://one-more.example')).toBe(true)

      expect(owed.list()).not.toContain(sites[0])
      expect(noted).toEqual([expect.objectContaining({ area: 'releases-owed', code: 'owed-evicted', detail: RELEASES_OWED_FILE })])
      expect(JSON.stringify(noted)).not.toContain('example')
    })

    it('is not told to a report when the write was refused: nothing was given up, and the list is as it was', () => {
      const userData = folder()
      seed(userData, JSON.stringify({ version: 1, origins: sites.slice(0, 500) }))
      const lines: string[] = []
      const owed = createReleasesOwed({ userData, log: (line) => { lines.push(line) } })
      const refuse = (): never => { throw new Error('read only') }
      vi.mocked(writeFileAtomic).mockImplementationOnce(refuse).mockImplementationOnce(refuse)

      expect(owed.add('https://one-more.example')).toBe(false)

      expect(noted).toEqual([])
      expect(lines.join('\n')).not.toContain('past the room the list has')
      expect(owed.list()).toHaveLength(500)
      expect(owed.list()).toContain(sites[0])
      expect(originsOf(userData)).toContain(sites[0])
    })

    it('is replaced by the site when it is owed anew', () => {
      const userData = folder()
      seed(userData, JSON.stringify({ version: 1, origins: sites }))
      const owed = createReleasesOwed({ userData, log: () => {} })
      expect(owed.add(sites[0] ?? '')).toBe(true)
      expect(originsOf(userData).filter((each) => each === sites[0])).toHaveLength(1)
      expect(owed.list()).toContain(sites[0])
    })
  })

  it('keeps the members of the file it does not know', () => {
    const userData = folder()
    seed(userData, '{"version":1,  "future": {"n": 1.0}, "origins":["https://a.example"], "other":[1,2]}')
    const owed = createReleasesOwed({ userData, log: () => {} })
    owed.add('https://b.example')
    expect(textOf(userData)).toBe('{"version":1,"origins":["https://a.example","https://b.example"],"future":{"n": 1.0},"other":[1,2]}')
  })

  it('is not listed, though the file holds it for the site it names, and the sites read beside it are listed', () => {
    const userData = folder()
    seed(userData, `{"version":1,"origins":[${FUTURE},"https://a.example"]}`)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.list()).toEqual(['https://a.example'])
    expect(owed.holds('https://future.example')).toBe(true)
    expect(owed.holds('https://a.example')).toBe(true)
    expect(owed.holds('https://never.example')).toBe(false)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
  })

  it('goes with the site it names when the site is dropped, and only then', () => {
    const userData = folder()
    seed(userData, `{"version":1,"origins":["https://a.example",${FUTURE},7,"https://b.example"]}`)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.drop('https://future.example')).toBe(true)
    expect(textOf(userData)).toBe('{"version":1,"origins":["https://a.example",7,"https://b.example"]}')
    expect(owed.holds('https://future.example')).toBe(false)
    expect(createReleasesOwed({ userData, log: () => {} }).holds('https://future.example')).toBe(false)
  })

  it('names the site by a text as well, the way a text past the room of an origin does', () => {
    const userData = folder()
    const long = `https://${'x'.repeat(400)}.example`
    seed(userData, `{"version":1,"origins":[${JSON.stringify(long)},"https://a.example"]}`)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.list()).toEqual(['https://a.example'])
    expect(owed.holds(long)).toBe(true)
    expect(owed.drop(long)).toBe(true)
    expect(textOf(userData)).toBe('{"version":1,"origins":["https://a.example"]}')
  })

  it('is replaced, not written beside, by the site it names when that site is owed anew', () => {
    const userData = folder()
    seed(userData, `{"version":1,"origins":[${FUTURE},"https://a.example"]}`)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.add('https://future.example')).toBe(true)
    expect(textOf(userData)).toBe('{"version":1,"origins":["https://a.example","https://future.example"]}')
    expect(owed.list()).toEqual(['https://a.example', 'https://future.example'])
  })

  it('is said once in the log', () => {
    const userData = folder()
    seed(userData, `{"version":1,"origins":[${FUTURE},7]}`)
    const lines: string[] = []
    createReleasesOwed({ userData, log: (line) => { lines.push(line) } })
    expect(lines).toEqual([expect.stringMatching(/^\[releases-owed\] 2 entries cannot be read/)])
  })

  it('reaches a report as a count of the entries kept, in fixed words that name no site', () => {
    const userData = folder()
    seed(userData, `{"version":1,"origins":[${FUTURE},7,"https://a.example"]}`)
    createReleasesOwed({ userData, log: () => {} })
    expect(noted).toEqual([{ area: 'releases-owed', summary: 'The releases owed: 2 entries are kept as the file has them, because this build cannot read them.', code: 'kept-records', detail: 'releases-owed.json' }])
  })

  it('notes nothing for a file whose entries are all read', () => {
    const userData = folder()
    seed(userData, '{"version":1,"origins":["https://a.example"]}')
    createReleasesOwed({ userData, log: () => {} })
    expect(noted).toEqual([])
  })
})

describe('a releases-owed.json that is not usable as a whole', () => {
  const seed = (userData: string, text: string): void => {
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), text)
  }

  it('is copied beside itself when it is not JSON, read as empty and written over once the copy is read back, and the store says so under its own name and to a report', () => {
    const userData = folder()
    const text = '{ not json'
    seed(userData, text)
    const lines: string[] = []
    const owed = createReleasesOwed({ userData, log: (line) => { lines.push(line) } })
    expect(owed.list()).toEqual([])
    expect(owed.holds('https://b.example')).toBe(false)
    expect(owed.add('https://b.example')).toBe(true)
    expect(readFileSync(`${fileOf(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8'))).toEqual({ version: 1, origins: ['https://b.example'] })
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/^\[releases-owed\] .*a copy is kept beside it$/)
    expect(noted).toEqual([expect.objectContaining({ area: 'releases-owed', code: 'set-aside', detail: 'releases-owed.json' })])
  })

  it('starts with the bytes after a byte order mark, which is no failure of the file', () => {
    const userData = folder()
    seed(userData, '\uFEFF{"version":1,"origins":["https://a.example"]}')
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.list()).toEqual(['https://a.example'])
    expect(existsSync(`${fileOf(userData)}.corrupt`)).toBe(false)
    expect(noted).toEqual([])
  })

  it.each([
    ['is of another version', '{"version":2,"origins":["https://a.example"]}'],
    ['holds no list of origins', '{"version":1,"origins":{"https://a.example":1}}'],
    ['holds only its version', '{"version":1}'],
    ['is not an object', '["https://a.example"]']
  ])('is copied beside itself and left as it is when it %s: the list is empty, every site is held, nothing is dropped or added, and the store says so', (_what, text) => {
    const userData = folder()
    seed(userData, text)
    const lines: string[] = []
    const owed = createReleasesOwed({ userData, log: (line) => { lines.push(line) } })
    expect(owed.list()).toEqual([])
    expect(owed.holds('https://a.example')).toBe(true)
    expect(owed.holds('https://never-listed.example')).toBe(true)
    expect(owed.drop('https://a.example')).toBe(false)
    expect(owed.drop('https://never-listed.example')).toBe(false)
    expect(owed.add('https://b.example')).toBe(false)
    expect(owed.list()).toEqual([])
    expect(readFileSync(`${fileOf(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(text)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
    expect(lines[0]).toMatch(/^\[releases-owed\] .*a copy is kept beside it$/)
    expect(lines.every((line) => line.startsWith('[releases-owed]'))).toBe(true)
    expect(noted).toEqual([expect.objectContaining({ area: 'releases-owed', code: 'blocked', detail: 'releases-owed.json' })])
    expect(noted[0]?.summary).toContain('version or a form this build does not read')
    expect(noted[0]?.summary).toContain('left as it is')
  })

  it('is not written over when no copy could be made, and no site is said to be owed', () => {
    const userData = folder()
    const text = '{"version":1,"origins":"https://a.example"}'
    seed(userData, text)
    for (let n = 0; n < 64; n += 1) writeFileSync(`${fileOf(userData)}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    const lines: string[] = []
    const owed = createReleasesOwed({ userData, log: (line) => { lines.push(line) } })
    expect(owed.add('https://b.example')).toBe(false)
    expect(owed.list()).toEqual([])
    expect(owed.drop('https://a.example')).toBe(false)
    expect(owed.holds('https://a.example')).toBe(true)
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(text)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
    expect(lines.join('\n')).toContain('not written over')
    expect(lines.every((line) => line.startsWith('[releases-owed]'))).toBe(true)
    expect(noted).toEqual([expect.objectContaining({ area: 'releases-owed', code: 'blocked' })])
  })

  it('is not written over when the sixty-four copies it may have beside it are used up, and no site is said to be owed', () => {
    const userData = folder()
    const text = '{"version":1,"origins":"https://a.example"}'
    seed(userData, text)
    writeFileSync(`${fileOf(userData)}.corrupt`, 'copy 0')
    for (let n = 1; n < 64; n += 1) writeFileSync(`${fileOf(userData)}.corrupt-${String(n)}`, `copy ${String(n)}`)
    const lines: string[] = []
    const owed = createReleasesOwed({ userData, log: (line) => { lines.push(line) } })
    expect(owed.add('https://b.example')).toBe(false)
    expect(owed.list()).toEqual([])
    expect(owed.drop('https://a.example')).toBe(false)
    expect(owed.holds('https://a.example')).toBe(true)
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(text)
    expect(existsSync(`${fileOf(userData)}.corrupt-64`)).toBe(false)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
    expect(lines.join('\n')).toContain('no copy could be kept')
    expect(noted).toEqual([expect.objectContaining({ area: 'releases-owed', code: 'blocked' })])
  })

  it('is not written over when it is too large to read', () => {
    const userData = folder()
    const text = JSON.stringify({ version: 1, origins: ['https://a.example'], padding: 'x'.repeat(9 * 1024 * 1024) })
    seed(userData, text)
    const owed = createReleasesOwed({ userData, log: () => {} })
    expect(owed.add('https://b.example')).toBe(false)
    expect(owed.holds('https://a.example')).toBe(true)
    expect(owed.drop('https://a.example')).toBe(false)
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(text)
    expect(noted).toEqual([expect.objectContaining({ code: 'blocked' })])
    expect(noted[0]?.summary).toContain('too large')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is left as it is when it cannot be read, which a restart may mend: every site is held, and the store says so first as a read error', () => {
    const userData = folder()
    const text = '{"version":1,"origins":["https://a.example"]}'
    seed(userData, text)
    chmodSync(fileOf(userData), 0o000)
    try {
      const owed = createReleasesOwed({ userData, log: () => {} })
      expect(owed.list()).toEqual([])
      expect(owed.holds('https://a.example')).toBe(true)
      expect(owed.drop('https://a.example')).toBe(false)
      expect(owed.add('https://b.example')).toBe(false)
      expect(noted).toEqual([expect.objectContaining({ code: 'blocked' })])
      expect(noted[0]?.summary).toContain('could not be read, which a restart may mend')
    } finally {
      chmodSync(fileOf(userData), 0o600)
    }
    expect(readFileSync(fileOf(userData), 'utf8')).toBe(text)
    expect(createReleasesOwed({ userData, log: () => {} }).list()).toEqual(['https://a.example'])
  })
})

describe('what the list does when it is full or keeps a repeat', () => {
  const seed = (userData: string, text: string): void => {
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), text)
  }

  it('does not bring back, at the next start, a site the room had no longer for, through an entry the file kept under its name', () => {
    const userData = folder()
    const sites = Array.from({ length: 500 }, (_each, at) => `https://site${String(at)}.example`)
    seed(userData, JSON.stringify({ version: 1, origins: [...sites, { origin: 'https://site0.example', since: 1 }] }))
    const lines: string[] = []
    const owed = createReleasesOwed({ userData, log: (line) => { lines.push(line) } })
    expect(owed.holds('https://site0.example')).toBe(true)
    expect(owed.add('https://new.example')).toBe(true)
    expect(lines.filter((line) => line.includes('past the room the list has'))).toHaveLength(1)
    expect(owed.list()).not.toContain('https://site0.example')
    const restarted = createReleasesOwed({ userData, log: () => {} })
    expect(restarted.holds('https://site0.example')).toBe(false)
    expect(restarted.list()).toHaveLength(500)
    expect(restarted.list().at(-1)).toBe('https://new.example')
  })
})

describe('a list with a longer entry', () => {
  const words = { store: 'long-owed', what: 'The long forgets', file: 'long-owed.json', maxEntry: 1024 } as const

  it('takes an entry up to its limit and none past it, where the sites list takes 300 characters', () => {
    const userData = folder()
    const path = join(userData, 'long-owed.json')
    const owed = createOwedList(path, words, () => {})
    expect(owed.add('x'.repeat(1024))).toBe(true)
    expect(owed.add('x'.repeat(1025))).toBe(false)
    expect(createOwedList(path, words, () => {}).list()).toEqual(['x'.repeat(1024)])
    expect(createReleasesOwed({ userData: undefined }).add('x'.repeat(301))).toBe(false)
  })

  it('reads an entry past 300 characters back as an entry, and keeps one past its limit as the file has it', () => {
    const userData = folder()
    const path = join(userData, 'long-owed.json')
    writeFileSync(path, JSON.stringify({ version: 1, origins: ['y'.repeat(700), 'z'.repeat(2000)] }))
    const owed = createOwedList(path, words, () => {})
    expect(owed.list()).toEqual(['y'.repeat(700)])
    expect(owed.add('w')).toBe(true)
    expect(readFileSync(path, 'utf8')).toContain('z'.repeat(2000))
  })
})

describe('a list that replaces older entries by a newer one', () => {
  const words = { store: 'replacing-owed', what: 'The replacing forgets', file: 'replacing-owed.json' } as const

  it('does it in one write, so an older entry is never lost to a newer one the file does not hold', () => {
    const userData = folder()
    const path = join(userData, 'replacing-owed.json')
    const owed = createOwedList(path, words, () => {})
    owed.add('a')
    owed.add('b')
    owed.add('c')

    expect(owed.replace(['a', 'c'], 'd')).toBe(true)
    expect(createOwedList(path, words, () => {}).list()).toEqual(['b', 'd'])

    rmSync(path)
    mkdirSync(path)
    expect(owed.replace(['b'], 'e')).toBe(false)
    expect(owed.list()).toEqual(['b', 'd'])
  })

  it('takes no room from the entry on a full list, which an add then a drop would', () => {
    const userData = folder()
    const path = join(userData, 'replacing-owed.json')
    writeFileSync(path, JSON.stringify({ version: 1, origins: Array.from({ length: 500 }, (_, at) => `entry-${String(at)}`) }))
    const owed = createOwedList(path, words, () => {})

    expect(owed.replace(['entry-499'], 'entry-new')).toBe(true)

    expect(owed.list()).toHaveLength(500)
    expect(owed.list()[0]).toBe('entry-0')
    expect(noted).toEqual([])
  })
})

describe('a list that cannot be read', () => {
  const words = { store: 'releases-owed', what: 'The releases owed', file: RELEASES_OWED_FILE } as const

  it('says so, and holds and drops on the side of doubt, while a list that is there says it can be read', () => {
    const userData = folder()
    const owed = createOwedList(fileOf(userData), words, () => {})
    owed.add('https://a.example')
    expect(createOwedList(fileOf(userData), words, () => {}).unreadable()).toBe(false)
    expect(createOwedList(undefined, words, () => {}).unreadable()).toBe(false)
    writeFileSync(fileOf(userData), '{"version":2,"origins":["https://a.example"]}')

    const later = createOwedList(fileOf(userData), words, () => {})

    expect(later.unreadable()).toBe(true)
    expect(later.holds('https://never.example')).toBe(true)
    expect(later.drop('https://a.example')).toBe(false)
  })
})
