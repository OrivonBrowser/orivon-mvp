// The share a record of the list of who read counts in, as the file holds it: a digest made with the partition salt, which a Delete of the site takes from the records that carry it (they stay, each one the principal of the origin
// that made it, and count for that origin's own site from then on), and a page of a site that finds the list full is served with nothing kept.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { CodePartitions, KeepingFull, MAX_KEEPING_TOTAL, MAX_READ_PER_SITE, RETIRED_SHARE } from '../code-partitions.js'
import { createMountCheck } from '../mount-check.js'

const dirs: string[] = []
setProblemNoter(() => 'note')
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

const fresh = (): string => {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-shares-')), 'verifier')
  dirs.push(dir)
  mkdirSync(dir, { recursive: true })
  return dir
}
const SALT = 'a'.repeat(64)
const unwritten = (parts: CodePartitions): CodePartitions => { vi.spyOn(parts as unknown as { save: () => void }, 'save').mockImplementation(() => undefined); return parts }
/** The principals of one page's frames: content origins are each their own site, so by their own origin none would meet a share. */
const framesOf = (tag: string, count: number): string[] => Array.from({ length: count }, (_, at) => `https://h${tag}-${String(at)}.bzz.orivon`)
const SITES = 16
const siteOf = (at: number): string => `https://site${String(at)}.example`
/** Sixteen sites each take their share of the list of who read, which is all of it. */
function filled (parts: CodePartitions): string[][] {
  const frames = Array.from({ length: SITES }, (_, at) => framesOf(String(at), MAX_READ_PER_SITE))
  for (const [at, own] of frames.entries()) for (const frame of own) parts.noteRead(frame, siteOf(at))
  return frames
}

describe('the sites that filled the list of who read', () => {
  it('are deleted without their frames: a frame\'s principal is its own origin\'s, so no Delete of the page that framed it reaches it, and the room it holds stays held', () => {
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    const frames = filled(parts)
    expect(SITES * MAX_READ_PER_SITE).toBe(MAX_KEEPING_TOTAL)
    expect(() => { parts.noteRead('https://more.bzz.orivon', 'https://site16.example') }).toThrow(KeepingFull)
    // Delete of the first site: the principals that run for its origin, and none of the frames its pages had.
    const listed = parts.principalsOf('https://site0.example')
    expect(listed).toEqual(['https://site0.example'])
    for (const principal of listed) parts.retire(principal)
    expect(frames.every((own) => own.every((frame) => parts.hasRead(frame)))).toBe(true)
    // The list is as full as it was: the next site's pair is refused here, and the mount check serves its load with nothing kept (below).
    expect(() => { parts.noteRead('https://more.bzz.orivon', 'https://site16.example') }).toThrow(KeepingFull)
    expect(parts.hasRead('https://more.bzz.orivon')).toBe(false)
    // A frame's own Delete gives its room back.
    for (const principal of parts.principalsOf('https://h0-0.bzz.orivon')) parts.retire(principal)
    expect(() => { parts.noteRead('https://more.bzz.orivon', 'https://site16.example') }).not.toThrow()
  }, 60_000)

  it('are listed for the site\'s Delete by the origin they run for, never by the site of the page that framed them', () => {
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    parts.noteRead('https://frame-a.bzz.orivon', 'https://page.example')
    parts.noteRead('https://frame-b.bzz.orivon', 'https://other.example')
    parts.noteRead('integration:https://page.example#feed')
    expect(parts.principalsOf('https://page.example')).toEqual(['https://page.example', 'integration:https://page.example#feed'])
    expect(parts.principalsOf('https://frame-a.bzz.orivon')).toEqual(['https://frame-a.bzz.orivon'])
    expect(parts.principalsOf('https://unrelated.example')).toEqual(['https://unrelated.example'])
  })
})

describe('the digest a record carries', () => {
  const stored = (dir: string): Array<string | { principal: string, site: string }> => (JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { read: Array<string | { principal: string, site: string }> }).read

  it('is made with the partition salt, so it is no hash of the site that a reader of the file can test a name against', () => {
    const dir = fresh()
    new CodePartitions(dir, () => SALT).noteRead('https://frame.bzz.orivon', 'https://page.example')
    const [record] = stored(dir)
    const site = typeof record === 'object' ? record.site : ''
    expect(site).toMatch(/^[A-Za-z0-9_-]{16}$/)
    expect(site).not.toBe(createHash('sha256').update('page.example').digest('base64url').slice(0, 16))
  })

  it('differs for the same site after a Clear, which replaces the salt, and the records of the file before it are gone', () => {
    const dir = fresh()
    let salt = SALT
    const parts = new CodePartitions(dir, () => salt)
    parts.noteRead('https://frame.bzz.orivon', 'https://page.example')
    const [before] = stored(dir)
    parts.clear()
    salt = 'b'.repeat(64)
    parts.noteRead('https://frame.bzz.orivon', 'https://page.example')
    const [after] = stored(dir)
    expect(stored(dir)).toHaveLength(1)
    expect(typeof before === 'object' && typeof after === 'object' && before.site !== after.site).toBe(true)
  })

  it('is not in the file once the site is deleted: the records that carried it stay, each marked in its place, and the other site\'s digest stays on its own', () => {
    const dir = fresh()
    const parts = new CodePartitions(dir, () => SALT)
    for (const frame of framesOf('d', 3)) parts.noteRead(frame, 'https://page.example')
    parts.noteRead('https://frame.bzz.orivon', 'https://other.example')
    const before = stored(dir)
    expect(new Set(before.flatMap((record) => typeof record === 'object' ? [record.site] : [])).size).toBe(2)
    const other = before.find((record) => typeof record === 'object' && record.principal === 'https://frame.bzz.orivon')
    for (const principal of parts.principalsOf('https://page.example')) parts.retire(principal)
    expect(stored(dir)).toEqual([...framesOf('d', 3).map((principal) => ({ principal, site: RETIRED_SHARE })), other])
    // What the file holds after a restart is the same: every frame is still recorded, none under the deleted site's digest.
    const again = new CodePartitions(dir, () => SALT)
    expect([...framesOf('d', 3), 'https://frame.bzz.orivon'].every((frame) => again.hasRead(frame))).toBe(true)
  })

  it('stays when a principal of another origin of the site is retired alone: only the retirement of a site\'s own origin takes the digest of the site', () => {
    const dir = fresh()
    const parts = new CodePartitions(dir, () => SALT)
    parts.noteRead('https://frame.bzz.orivon', 'https://page.example')
    const [before] = stored(dir)
    parts.retire('integration:https://page.example#feed')
    expect(stored(dir)).toEqual([before])
  })
})

describe('a site past its own share of the list of who read, while the list has no room for another site', () => {
  const refusalOf = (parts: CodePartitions, principal: string, site: string): unknown => {
    try {
      parts.noteRead(principal, site)
    } catch (error) {
      return error
    }
    return undefined
  }

  it('is refused for its own share, never for the total, so it fails as one past its share does with the list not full', () => {
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    filled(parts)
    expect(refusalOf(parts, 'https://more.bzz.orivon', 'https://site0.example')).toMatchObject({ list: 'read', cap: 'site' })
    expect(refusalOf(parts, 'https://more.bzz.orivon', 'https://site16.example')).toMatchObject({ list: 'read', cap: 'total' })
  }, 60_000)
})

describe('the top page a record is made for', () => {
  const stored = (dir: string): Array<string | { principal: string, site: string }> => (JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { read: Array<string | { principal: string, site: string }> }).read
  const spend = (parts: CodePartitions, frames: readonly string[], top: string): void => { for (const frame of frames) parts.noteRead(frame, top) }

  it('is an origin, whose site the record derives as a Delete does: another origin of the site, and the Delete of any origin of it, find the same share', () => {
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    spend(parts, framesOf('o', MAX_READ_PER_SITE), 'https://www.page.example')
    expect(() => { parts.noteRead('https://more.bzz.orivon', 'https://page.example') }).toThrow(KeepingFull)
    parts.retire('https://sub.page.example')
    expect(() => { parts.noteRead('https://more.bzz.orivon', 'https://page.example') }).not.toThrow()
  }, 60_000)

  it('is stripped from the records it made by the Delete of its origin, so the digest of the site is not in the file after it', () => {
    const dir = fresh()
    const parts = new CodePartitions(dir, () => SALT)
    spend(parts, framesOf('s', 2), 'https://www.page.example')
    const digests = stored(dir).flatMap((record) => typeof record === 'object' ? [record.site] : [])
    expect(new Set(digests).size).toBe(1)
    parts.retire('https://page.example')
    expect(JSON.stringify(stored(dir))).not.toContain(digests[0] ?? 'absent')
  })

  it('counts for the record\'s own origin\'s site when it is no origin a principal runs for, never for a site the text happens to name', () => {
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    spend(parts, framesOf('p', MAX_READ_PER_SITE), 'https://page.example')
    expect(() => { parts.noteRead('https://more.bzz.orivon', 'page.example') }).not.toThrow()
    expect(() => { parts.noteRead('https://more2.bzz.orivon', 'https://page.example') }).toThrow(KeepingFull)
  }, 60_000)
})

describe('a page of a site, while the list of who read has no room for another site', () => {
  const KEY = 'k'.repeat(43)
  const lines: string[] = []

  it('is served under a key made for the load alone, keeps nothing a Delete is owed, and records nothing', () => {
    lines.length = 0
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    filled(parts)
    const check = createMountCheck({
      spaceOf: (origin) => { parts.noteRead(origin, 'https://new.example'); return { space: 'the-stamp', site: 'new.example' } },
      keyOf: () => KEY,
      inFlight: () => true,
      log: (line) => { lines.push(line) }
    }, 'an address scheme')
    const first = check({ origin: 'https://new.bzz.orivon', partition: KEY })
    expect(first).toMatchObject({ ok: true, stamped: false, keeps: false })
    expect(first.ok && first.space).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(first.ok && first.space).not.toBe(KEY)
    const second = check({ origin: 'https://new.bzz.orivon', partition: KEY })
    expect(second.ok && second.space).not.toBe(first.ok && first.space)
    expect(parts.hasRead('https://new.bzz.orivon')).toBe(false)
    expect(lines).toHaveLength(1)
    expect(lines[0]).not.toContain('new.')
  }, 60_000)

  it('fails when the site went past its own share of the list, and when the list of who kept has no room: only the total of the list of who read is served', () => {
    const refusals = [new KeepingFull('a site\'s share', 'read', 'site'), new KeepingFull('a list', 'kept', 'total'), new KeepingFull('a list', 'announced', 'total')]
    for (const refusal of refusals) {
      const check = createMountCheck({ spaceOf: () => { throw refusal }, keyOf: () => KEY, inFlight: () => true }, 'an address scheme')
      expect(check({ origin: 'https://new.bzz.orivon', partition: KEY })).toEqual({ ok: false, code: 'unavailable' })
    }
  })
})

describe('a Delete of a site whose pages framed the origins of other sites', () => {
  const A = 'https://a.example'
  /** Origins of the site b.example: each is a principal that counts in b.example's share. */
  const ofB = (tag: string, count: number): string[] => Array.from({ length: count }, (_, at) => `https://${tag}${String(at)}.b.example`)
  const refusal = (parts: CodePartitions, principal: string, top?: string): unknown => {
    try {
      parts.noteRead(principal, top)
    } catch (error) {
      return error
    }
    return undefined
  }
  const marked = (dir: string): number => (JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { read: unknown[] }).read.filter((record) => typeof record === 'object' && (record as { site: string }).site === RETIRED_SHARE).length

  it('moves none of its spending onto the sites it framed: their own share counts what it did before the Delete', () => {
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    for (const frame of ofB('f', MAX_READ_PER_SITE)) parts.noteRead(frame, A)
    parts.retire(A)
    for (const own of ofB('own', MAX_READ_PER_SITE)) expect(refusal(parts, own)).toBeUndefined()
    expect(refusal(parts, 'https://past.b.example')).toMatchObject({ list: 'read', cap: 'site' })
  }, 60_000)

  it('gives it one share and the records it left marked, however often it is Deleted, never a fresh share beside the old', () => {
    const dir = fresh()
    const parts = new CodePartitions(dir, () => SALT)
    const save = vi.spyOn(parts as unknown as { save: () => void }, 'save').mockImplementation(() => undefined)
    for (const round of ['r1', 'r2', 'r3']) {
      for (const frame of framesOf(round, MAX_READ_PER_SITE)) parts.noteRead(frame, A)
      expect(refusal(parts, `https://extra-${round}.bzz.orivon`, A)).toMatchObject({ list: 'read', cap: 'site' })
      parts.retire(A)
    }
    save.mockRestore()
    parts.retire('https://nothing.example')
    expect(marked(dir)).toBe(3 * MAX_READ_PER_SITE)
  }, 60_000)

  it('leaves its records marked in the total of the list, which only the framed origins\' own Delete or a Clear gives back: a site that fills it across several Deletes is refused a new site\'s pair for the total', () => {
    const parts = unwritten(new CodePartitions(fresh(), () => SALT))
    const frames = Array.from({ length: SITES }, (_, at) => framesOf(`m${String(at)}`, MAX_READ_PER_SITE))
    for (const own of frames) {
      for (const frame of own) parts.noteRead(frame, A)
      parts.retire(A)
    }
    expect(refusal(parts, 'https://new.bzz.orivon', 'https://new.example')).toMatchObject({ list: 'read', cap: 'total' })
    parts.retire(frames[0]?.[0] ?? '')
    expect(refusal(parts, 'https://new.bzz.orivon', 'https://new.example')).toBeUndefined()
  }, 60_000)

  it('is written as one mark in place of the digest, which a restart reads and a Clear removes', () => {
    const dir = fresh()
    const parts = new CodePartitions(dir, () => SALT)
    for (const frame of framesOf('k', 2)) parts.noteRead(frame, A)
    parts.retire(A)
    expect(marked(dir)).toBe(2)
    expect(RETIRED_SHARE).not.toMatch(/^[A-Za-z0-9_-]{16}$/)
    const lines: string[] = []
    const again = new CodePartitions(dir, () => SALT, (line) => { lines.push(line) })
    expect(framesOf('k', 2).every((frame) => again.hasRead(frame))).toBe(true)
    // Both records were read, none kept as the file has it for being unreadable.
    expect(lines.filter((line) => line.includes('cannot be read'))).toEqual([])
    again.clear()
    expect(() => readFileSync(join(dir, 'code-partitions.json'), 'utf8')).toThrow()
  })
})
