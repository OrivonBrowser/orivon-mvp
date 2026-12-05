// What the lists of who kept, announced or read hold for each top-level site: a site's principals count against its own share, past which its next one is refused, and none is ever dropped to make room, so no
// site's activity makes a Delete of another site miss the principals that site recorded.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { CodePartitions, KeepingFull, MAX_KEEPING_PER_SITE, MAX_KEEPING_TOTAL } from '../code-partitions.js'

const VICTIM = 'https://victim.example'
const VICTIM_READER = 'integration:https://victim.example#reader'
const LISTS = ['kept', 'announced', 'read'] as const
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
const seed = (dir: string, lists: Partial<Record<typeof LISTS[number], readonly string[]>>): void => { writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ version: 1, ...lists })) }
const storedOf = (dir: string): Record<string, string[]> => JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as Record<string, string[]>
const subdomains = (count: number, site = 'evil.example'): string[] => Array.from({ length: count }, (_, at) => `https://sub${String(at)}.${site}`)
const note = (parts: CodePartitions, list: typeof LISTS[number], principal: string): void => {
  if (list === 'kept') parts.noteKept(principal)
  else if (list === 'read') parts.noteRead(principal)
  else parts.noteAnnounced(principal)
}
const unwritten = (parts: CodePartitions): CodePartitions => { vi.spyOn(parts as unknown as { save: () => void }, 'save').mockImplementation(() => undefined); return parts }
const has = (parts: CodePartitions, list: typeof LISTS[number], principal: string): boolean => list === 'kept' ? parts.hasKept(principal) : list === 'read' ? parts.hasRead(principal) : parts.hasAnnounced(principal)

describe.each(LISTS)('the list of principals that %s', (list) => {
  /** A record made for a page of the top-level site `site`; the file is not written for each, which is no part of what is counted. */
  const noteFor = (parts: CodePartitions, principal: string, site?: string): void => {
    if (list === 'kept') parts.noteKept(principal, site)
    else if (list === 'read') parts.noteRead(principal, site)
    else parts.noteAnnounced(principal, site)
  }

  it('gives one page whose frames are each their own site one share, so its 8,193 frames leave another site\'s records and next record served', () => {
    const parts = unwritten(opened(fresh()))
    // Content origins are each their own site, so by their own origin they would be 8,193 sites and never meet a share.
    const frames = Array.from({ length: MAX_KEEPING_PER_SITE + 1 }, (_, at) => `integration:https://h${String(at)}.bzz.orivon#nested`)
    noteFor(parts, VICTIM_READER)
    let refused = 0
    for (const frame of frames) {
      try { noteFor(parts, frame, 'busy.example') } catch (error) { if (error instanceof KeepingFull) refused += 1; else throw error }
    }
    expect(refused).toBe(1)
    expect(has(parts, list, VICTIM_READER)).toBe(true)
    // The list holds room for every other site: its next record is made, and its own share is its own.
    expect(() => { noteFor(parts, 'https://second.example', 'second.example') }).not.toThrow()
    expect(() => { noteFor(parts, 'https://third.example') }).not.toThrow()
    expect(() => { noteFor(parts, 'https://h-extra.bzz.orivon', 'busy.example') }).toThrow(KeepingFull)
  }, 60_000)

  it('gives a retired principal\'s place back to the share it was counted in', () => {
    const parts = unwritten(opened(fresh()))
    const frames = Array.from({ length: MAX_KEEPING_PER_SITE }, (_, at) => `https://h${String(at)}.bzz.orivon`)
    for (const frame of frames) noteFor(parts, frame, 'busy.example')
    expect(() => { noteFor(parts, 'https://more.bzz.orivon', 'busy.example') }).toThrow(KeepingFull)
    parts.retire(frames[0] ?? '')
    expect(() => { noteFor(parts, 'https://more.bzz.orivon', 'busy.example') }).not.toThrow()
  }, 60_000)

  it('refuses the 4,097th principal of a page that frames its own subdomains, and the site that recorded first still has its record', () => {
    const dir = fresh()
    // The victim recorded first, as the oldest member: the principal an oldest-first drop would let go of.
    seed(dir, { [list]: [VICTIM_READER, ...subdomains(MAX_KEEPING_PER_SITE)] })
    const parts = opened(dir)
    expect(() => { note(parts, list, `https://sub${String(MAX_KEEPING_PER_SITE)}.evil.example`) }).toThrow(KeepingFull)
    expect(has(parts, list, VICTIM_READER)).toBe(true)
    if (list !== 'announced') expect(parts.principalsOf(VICTIM)).toEqual([VICTIM, VICTIM_READER])
    expect(storedOf(dir)[list]).toHaveLength(MAX_KEEPING_PER_SITE + 1)
    expect(storedOf(dir)[list]).toContain(VICTIM_READER)
  })

  it('does not refuse another site while one site is at its share, and records it', () => {
    const dir = fresh()
    seed(dir, { [list]: subdomains(MAX_KEEPING_PER_SITE) })
    const parts = opened(dir)
    note(parts, list, VICTIM)
    note(parts, list, VICTIM_READER)
    expect(has(parts, list, VICTIM)).toBe(true)
    expect(has(parts, list, VICTIM_READER)).toBe(true)
    expect(storedOf(dir)[list]).toHaveLength(MAX_KEEPING_PER_SITE + 2)
  })

  it('counts a site by its registrable domain: the origins and the integrations of it share one share', () => {
    const dir = fresh()
    seed(dir, { [list]: [...subdomains(MAX_KEEPING_PER_SITE - 1), 'integration:https://app.evil.example#feed'] })
    const parts = opened(dir)
    expect(() => { note(parts, list, 'https://another.evil.example') }).toThrow(KeepingFull)
    expect(() => { note(parts, list, 'integration:https://other.evil.example#reader') }).toThrow(KeepingFull)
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
    seed(dir, { [list]: subdomains(MAX_KEEPING_PER_SITE) })
    const parts = opened(dir)
    expect(() => { note(parts, list, 'https://sub-new.evil.example') }).toThrow(KeepingFull)
    parts.retire('https://sub0.evil.example')
    note(parts, list, 'https://sub-new.evil.example')
    expect(has(parts, list, 'https://sub-new.evil.example')).toBe(true)
    expect(has(parts, list, 'https://sub0.evil.example')).toBe(false)
  })

  it('notes a refusal once for its cap, with counts and no site, however often it is met', () => {
    const dir = fresh()
    seed(dir, { [list]: subdomains(MAX_KEEPING_PER_SITE) })
    const parts = opened(dir)
    for (let at = 0; at < 3; at++) expect(() => { note(parts, list, `https://more${String(at)}.evil.example`) }).toThrow(KeepingFull)
    expect(noted.filter((each) => each.code === 'keeping-full-site')).toHaveLength(1)
    expect(noted.filter((each) => each.code === 'keeping-full-site')[0]?.summary).not.toContain('evil')
    expect(noted.filter((each) => each.code === 'keeping-full-site')[0]?.summary).toContain(String(MAX_KEEPING_PER_SITE))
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
