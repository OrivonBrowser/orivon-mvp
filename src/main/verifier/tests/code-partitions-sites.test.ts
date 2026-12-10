// What the lists of who kept or read hold for each top-level site: a site's principals count against its own share, past which its next one is refused, and none is ever dropped to make room, so no
// site's activity makes a Delete of another site miss the principals that site recorded.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { CodePartitions, KeepingFull, MAX_KEEPING_PER_SITE, MAX_KEEPING_TOTAL, MAX_READ_PER_SITE, RETIRED_SHARE } from '../code-partitions.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { nestedSpacePrincipal } from '../nested-space.js'

const VICTIM = 'https://victim.example'
const VICTIM_READER = 'integration:https://victim.example#reader'
const LISTS = ['kept', 'read'] as const
const dirs: string[] = []
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true })
})

const fresh = (): string => {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-sites-')), 'verifier')
  dirs.push(dir)
  mkdirSync(dir, { recursive: true })
  return dir
}
const opened = (dir: string): CodePartitions => new CodePartitions(dir, () => 'a'.repeat(64))
const seed = (dir: string, lists: Partial<Record<typeof LISTS[number] | 'announced', readonly string[]>>): void => { writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ version: 1, ...lists })) }
const storedOf = (dir: string): Record<string, string[]> => JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as Record<string, string[]>
const subdomains = (count: number, site = 'evil.example'): string[] => Array.from({ length: count }, (_, at) => `https://sub${String(at)}.${site}`)
const note = (parts: CodePartitions, list: typeof LISTS[number], principal: string): void => {
  if (list === 'kept') parts.noteKept(principal)
  else parts.noteRead(principal)
}
const unwritten = (parts: CodePartitions): CodePartitions => { vi.spyOn(parts as unknown as { save: () => void }, 'save').mockImplementation(() => undefined); return parts }
const has = (parts: CodePartitions, list: typeof LISTS[number], principal: string): boolean => list === 'kept' ? parts.hasKept(principal) : parts.hasRead(principal)

describe.each(LISTS)('the list of principals that %s', (list) => {
  /** The principals one site holds in this list: the list of who read holds a sixteenth of the total, the others a half. */
  const share = list === 'read' ? MAX_READ_PER_SITE : MAX_KEEPING_PER_SITE
  /** A record made for a page of the top-level site `site`; the file is not written for each, which is no part of what is counted. */
  const noteFor = (parts: CodePartitions, principal: string, site?: string): void => {
    if (list === 'kept') parts.noteKept(principal, site)
    else parts.noteRead(principal, site)
  }

  it('gives one page whose frames are each their own site one share, so its frames past the share leave another site\'s records and next record served', () => {
    const parts = unwritten(opened(fresh()))
    // Content origins are each their own site, so by their own origin they would be as many sites as frames and never meet a share.
    const frames = Array.from({ length: share + 1 }, (_, at) => `integration:https://h${String(at)}.bzz.orivon#nested`)
    noteFor(parts, VICTIM_READER)
    let refused = 0
    for (const frame of frames) {
      try { noteFor(parts, frame, 'https://busy.example') } catch (error) { if (error instanceof KeepingFull) refused += 1; else throw error }
    }
    expect(refused).toBe(1)
    expect(has(parts, list, VICTIM_READER)).toBe(true)
    // The list holds room for every other site: its next record is made, and its own share is its own.
    expect(() => { noteFor(parts, 'https://second.example', 'https://second.example') }).not.toThrow()
    expect(() => { noteFor(parts, 'https://third.example') }).not.toThrow()
    expect(() => { noteFor(parts, 'https://h-extra.bzz.orivon', 'https://busy.example') }).toThrow(KeepingFull)
  }, 60_000)

  it('gives a retired principal\'s place back to the share it was counted in', () => {
    const parts = unwritten(opened(fresh()))
    const frames = Array.from({ length: share }, (_, at) => `https://h${String(at)}.bzz.orivon`)
    for (const frame of frames) noteFor(parts, frame, 'https://busy.example')
    expect(() => { noteFor(parts, 'https://more.bzz.orivon', 'https://busy.example') }).toThrow(KeepingFull)
    parts.retire(frames[0] ?? '')
    expect(() => { noteFor(parts, 'https://more.bzz.orivon', 'https://busy.example') }).not.toThrow()
  }, 60_000)

  it('refuses the principal past the share of a page that frames its own subdomains, and the site that recorded first still has its record', () => {
    const dir = fresh()
    // The victim recorded first, as the oldest member: the principal an oldest-first drop would let go of.
    seed(dir, { [list]: [VICTIM_READER, ...subdomains(share)] })
    const parts = opened(dir)
    expect(() => { note(parts, list, `https://sub${String(share)}.evil.example`) }).toThrow(KeepingFull)
    expect(has(parts, list, VICTIM_READER)).toBe(true)
    expect(parts.principalsOf(VICTIM)).toEqual([VICTIM, VICTIM_READER])
    expect(storedOf(dir)[list]).toHaveLength(share + 1)
    expect(storedOf(dir)[list]).toContain(VICTIM_READER)
  })

  it('does not refuse another site while one site is at its share, and records it', () => {
    const dir = fresh()
    seed(dir, { [list]: subdomains(share) })
    const parts = opened(dir)
    note(parts, list, VICTIM)
    note(parts, list, VICTIM_READER)
    expect(has(parts, list, VICTIM)).toBe(true)
    expect(has(parts, list, VICTIM_READER)).toBe(true)
    expect(storedOf(dir)[list]).toHaveLength(share + 2)
  })

  it('counts a site by its registrable domain: the origins and the integrations of it share one share', () => {
    const dir = fresh()
    seed(dir, { [list]: [...subdomains(share - 1), 'integration:https://app.evil.example#feed'] })
    const parts = opened(dir)
    expect(() => { note(parts, list, 'https://another.evil.example') }).toThrow(KeepingFull)
    expect(() => { note(parts, list, 'integration:https://other.evil.example#reader') }).toThrow(KeepingFull)
  })

  it('counts the space of a nested pair under the share of the site at the root of its chain, the pages and integrations of that site filling the same share, and gives a pair of another site its own', () => {
    const dir = fresh()
    const store = integrationPrincipal('https://store.example', 'store') ?? ''
    const other = integrationPrincipal('https://other.example', 'other') ?? ''
    seed(dir, { [list]: [...subdomains(share - 1), nestedSpacePrincipal('https://app.evil.example', store, 0, 0)] })
    const parts = opened(dir)
    expect(() => { note(parts, list, nestedSpacePrincipal('https://app.evil.example', other, 0, 0)) }).toThrow(KeepingFull)
    expect(() => { note(parts, list, 'https://another.evil.example') }).toThrow(KeepingFull)
    const victims = nestedSpacePrincipal(VICTIM, store, 0, 0)
    note(parts, list, victims)
    expect(has(parts, list, victims)).toBe(true)
  })

  it('refuses a principal of any site once every site together holds as many as it may, and drops none', () => {
    const dir = fresh()
    seed(dir, { [list]: Array.from({ length: MAX_KEEPING_TOTAL }, (_, at) => `https://site${String(at)}.example`) })
    const parts = opened(dir)
    expect(() => { note(parts, list, VICTIM) }).toThrow(KeepingFull)
    expect(has(parts, list, 'https://site0.example')).toBe(true)
    expect(has(parts, list, VICTIM)).toBe(false)
  })

  it('has room again once a Delete retires a principal', () => {
    const dir = fresh()
    seed(dir, { [list]: subdomains(share) })
    const parts = opened(dir)
    expect(() => { note(parts, list, 'https://sub-new.evil.example') }).toThrow(KeepingFull)
    parts.retire('https://sub0.evil.example')
    note(parts, list, 'https://sub-new.evil.example')
    expect(has(parts, list, 'https://sub-new.evil.example')).toBe(true)
    expect(has(parts, list, 'https://sub0.evil.example')).toBe(false)
  })

  it('notes a refusal once for its cap, with counts and no site, however often it is met', () => {
    const dir = fresh()
    seed(dir, { [list]: subdomains(share) })
    const parts = opened(dir)
    for (let at = 0; at < 3; at++) expect(() => { note(parts, list, `https://more${String(at)}.evil.example`) }).toThrow(KeepingFull)
    expect(noted.filter((each) => each.code === 'keeping-full-site')).toHaveLength(1)
    expect(noted.filter((each) => each.code === 'keeping-full-site')[0]?.summary).not.toContain('evil')
    expect(noted.filter((each) => each.code === 'keeping-full-site')[0]?.summary).toContain(String(share))
  })
})

describe('the list of principals that announced, which an earlier version wrote', () => {
  it('is read as the file has it and written back as it was beside new records, and nothing in this build adds to it', () => {
    const dir = fresh()
    seed(dir, { announced: [VICTIM, VICTIM_READER] })
    const parts = opened(dir)
    expect([parts.hasKept(VICTIM), parts.hasRead(VICTIM_READER)]).toEqual([false, false])
    parts.noteKept('https://new.example')
    parts.noteRead('https://read.example')
    expect(storedOf(dir)['announced']).toEqual([VICTIM, VICTIM_READER])
    expect(storedOf(dir)['kept']).toEqual(['https://new.example'])
  })

  it('gives a principal up when a Delete retires it, and holds the rest', () => {
    const dir = fresh()
    seed(dir, { announced: [VICTIM, VICTIM_READER] })
    const parts = opened(dir)
    parts.retire(VICTIM)
    expect(storedOf(dir)['announced']).toEqual([VICTIM_READER])
  })

  it('holds the digest of a site as a record of the list of who read does, and a Delete of the site puts RETIRED_SHARE in its place and leaves no digest in the file', () => {
    const FRAME = 'https://frame.bzz.orivon'
    const PAGE = 'https://page.example'
    const dir = fresh()
    // The record an earlier build wrote for a frame of the page: the one `noteRead(FRAME, PAGE)` writes, here under the list of who announced.
    opened(dir).noteRead(FRAME, PAGE)
    const [made] = (JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { read: Array<{ principal: string, site: string }> }).read
    expect(made).toMatchObject({ principal: FRAME })
    const digest = made?.site ?? ''
    expect(digest).toMatch(/^[A-Za-z0-9_-]{16}$/)
    writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ version: 1, announced: [made] }))
    const parts = opened(dir)
    parts.retire(PAGE)
    const file = readFileSync(join(dir, 'code-partitions.json'), 'utf8')
    expect(JSON.parse(file)).toMatchObject({ announced: [{ principal: FRAME, site: RETIRED_SHARE }] })
    expect(RETIRED_SHARE).toBe('*')
    expect(file).not.toContain(digest)
    opened(dir).noteKept('https://later.example')
    expect(JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8'))).toMatchObject({ announced: [{ principal: FRAME, site: RETIRED_SHARE }] })
  })
})

describe('a principal already recorded', () => {
  it('is accepted again whatever the room, since it adds nothing', () => {
    const dir = fresh()
    seed(dir, { read: subdomains(MAX_KEEPING_PER_SITE) })
    const parts = opened(dir)
    parts.noteRead('https://sub0.evil.example')
    expect(noted).toEqual([])
  })
})

describe('the share of the list of who read', () => {
  it('is a sixteenth of the total, so no few sites can fill the list', () => {
    expect(MAX_READ_PER_SITE).toBe(MAX_KEEPING_TOTAL / 16)
    expect(MAX_READ_PER_SITE).toBeLessThan(MAX_KEEPING_PER_SITE)
  })
})

describe('the shares of the sites after a restart', () => {
  const SITES = ['one.example', 'two.example', 'three.example']
  /** Content origins are each their own site: by their own origin they would never meet a share. */
  const framesOf = (tag: string, count: number): string[] => Array.from({ length: count }, (_, at) => `https://h${tag}${String(at)}.bzz.orivon`)
  const recorded = (parts: CodePartitions, frames: readonly string[], site: string): number => {
    let made = 0
    for (const frame of frames) {
      try { parts.noteRead(frame, `https://${site}`); made += 1 } catch (error) { if (!(error instanceof KeepingFull)) throw error }
    }
    return made
  }

  it('counts each site\'s share from the file: three pages that framed 4,096 origins each have spent their shares, and a fourth site\'s pair is still recorded', () => {
    const dir = fresh()
    const before = opened(dir)
    const save = vi.spyOn(before as unknown as { save: () => void }, 'save').mockImplementation(() => undefined)
    for (const [at, site] of SITES.entries()) expect(recorded(before, framesOf(String.fromCharCode(97 + at), MAX_KEEPING_PER_SITE), site)).toBe(MAX_READ_PER_SITE)
    // The file is written once, as a restart finds it.
    save.mockRestore()
    before.retire('https://nothing.example')
    const stored = readFileSync(join(dir, 'code-partitions.json'), 'utf8')
    for (const site of SITES) expect(stored).not.toContain(site)
    const after = opened(dir)
    for (const [at, site] of SITES.entries()) expect(recorded(after, framesOf(String.fromCharCode(100 + at), 1), site)).toBe(0)
    expect(recorded(after, framesOf('z', 1), 'fourth.example')).toBe(1)
    expect(after.hasRead('https://hz0.bzz.orivon')).toBe(true)
    expect(after.hasRead('https://ha0.bzz.orivon')).toBe(true)
  }, 60_000)

  it('writes a record as plain text unless it was made for a page of another site', () => {
    const dir = fresh()
    const parts = opened(dir)
    parts.noteRead('https://plain.example')
    parts.noteRead('https://frame.bzz.orivon', 'https://page.example')
    const stored = JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { read: unknown[] }
    expect(stored.read[0]).toBe('https://plain.example')
    expect(stored.read[1]).toMatchObject({ principal: 'https://frame.bzz.orivon' })
    expect(JSON.stringify(stored.read[1])).not.toContain('page.example')
  })
})
