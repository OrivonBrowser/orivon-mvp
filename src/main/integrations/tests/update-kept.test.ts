import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { UPDATE_KEPT_FILE, createUpdateKept } from '../update-kept.js'

vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return { ...actual, writeFileAtomic: vi.fn(actual.writeFileAtomic) }
})

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-kept-')); folders.push(made); return made }
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  vi.mocked(writeFileAtomic).mockClear()
  for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true })
})

describe('the versions the person kept', () => {
  it('remembers the version of a site that was kept, and no other', () => {
    const kept = createUpdateKept({ userData: undefined, log: () => {} })
    kept.keep('https://a.example', 'root-1')
    expect(kept.has('https://a.example', 'root-1')).toBe(true)
    expect(kept.has('https://a.example', 'root-2')).toBe(false)
    expect(kept.has('https://b.example', 'root-1')).toBe(false)
  })

  it('forgets the version when the name moves on and another is kept', () => {
    const kept = createUpdateKept({ userData: undefined, log: () => {} })
    kept.keep('https://a.example', 'root-1')
    kept.keep('https://a.example', 'root-2')
    expect(kept.has('https://a.example', 'root-1')).toBe(false)
    expect(kept.has('https://a.example', 'root-2')).toBe(true)
  })

  it('forgets a site', () => {
    const kept = createUpdateKept({ userData: undefined, log: () => {} })
    kept.keep('https://a.example', 'root-1')
    kept.forget('https://a.example')
    expect(kept.has('https://a.example', 'root-1')).toBe(false)
  })

  it('forgets every site, and writes that down', () => {
    const userData = folder()
    const kept = createUpdateKept({ userData, log: () => {} })
    kept.keep('https://a.example', 'root-1')
    kept.keep('https://b.example', 'root-2')
    kept.forgetAll()
    expect([kept.has('https://a.example', 'root-1'), kept.has('https://b.example', 'root-2')]).toEqual([false, false])
    expect(JSON.parse(readFileSync(join(userData, 'integrations', UPDATE_KEPT_FILE), 'utf8'))).toEqual({ version: 1, kept: {} })
    expect(createUpdateKept({ userData, log: () => {} }).has('https://a.example', 'root-1')).toBe(false)
  })

  it('throws when forgetting every site cannot be written down', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    mkdirSync(join(userData, 'integrations', UPDATE_KEPT_FILE))
    const kept = createUpdateKept({ userData, log: () => {} })
    expect(() => { kept.forgetAll() }).toThrow('could not be saved')
  })

  it('keeps what was kept across a restart, and writes nothing without a profile', () => {
    const userData = folder()
    createUpdateKept({ userData, log: () => {} }).keep('https://a.example', 'root-1')
    expect(createUpdateKept({ userData, log: () => {} }).has('https://a.example', 'root-1')).toBe(true)
    const memory = createUpdateKept({ userData: undefined, log: () => {} })
    memory.keep('https://b.example', 'root-9')
    expect(createUpdateKept({ userData, log: () => {} }).has('https://b.example', 'root-9')).toBe(false)
  })

  it('starts empty from a file it cannot use, and says so', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'))
    writeFileSync(join(userData, 'integrations', UPDATE_KEPT_FILE), '{not json')
    const lines: string[] = []
    const kept = createUpdateKept({ userData, log: (line) => { lines.push(line) } })
    expect(kept.has('https://a.example', 'root-1')).toBe(false)
    expect(lines.join('\n')).toContain(UPDATE_KEPT_FILE)
    kept.keep('https://a.example', 'root-1')
    expect(JSON.parse(readFileSync(join(userData, 'integrations', UPDATE_KEPT_FILE), 'utf8'))).toEqual({ version: 1, kept: { 'https://a.example': 'root-1' } })
  })

  it('takes only strings of a bounded size from a file', () => {
    const userData = folder()
    mkdirSync(join(userData, 'integrations'))
    writeFileSync(join(userData, 'integrations', UPDATE_KEPT_FILE), JSON.stringify({ version: 1, kept: { 'https://a.example': 5, 'https://b.example': 'x'.repeat(1000), 'https://c.example': 'ok' } }))
    const kept = createUpdateKept({ userData, log: () => {} })
    expect([kept.has('https://a.example', '5'), kept.has('https://c.example', 'ok')]).toEqual([false, true])
  })
})

describe('a site whose version this build cannot read', () => {
  /** What a newer build or a hand edit could have left: spaced, numbered and escaped as JSON.stringify never writes it. */
  const FUTURE = '{ "version": "root-9",  "at": 1.0, "s": "\\u00e9" }'
  const fileOf = (userData: string): string => join(userData, 'integrations', UPDATE_KEPT_FILE)
  const seed = (userData: string, text: string): void => {
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), text)
  }
  const textOf = (userData: string): string => readFileSync(fileOf(userData), 'utf8')

  it('is in the file byte for byte after a readable version is kept, forgotten and saved', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://a.example":"root-1","https://future.example":${FUTURE},"https://b.example":"root-2"}}`)
    const kept = createUpdateKept({ userData, log: () => {} })
    expect(kept.has('https://a.example', 'root-1')).toBe(true)
    kept.keep('https://c.example', 'root-3')
    expect(textOf(userData)).toBe(`{"version":1,"kept":{"https://a.example":"root-1","https://future.example":${FUTURE},"https://b.example":"root-2","https://c.example":"root-3"}}`)
    kept.forget('https://a.example')
    expect(textOf(userData)).toBe(`{"version":1,"kept":{"https://future.example":${FUTURE},"https://b.example":"root-2","https://c.example":"root-3"}}`)
    expect(createUpdateKept({ userData, log: () => {} }).has('https://b.example', 'root-2')).toBe(true)
  })

  it('never says a version was kept, so the person is asked again', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://future.example":${FUTURE},"https://num.example":5,"https://long.example":"${'x'.repeat(1000)}"}}`)
    const before = textOf(userData)
    const kept = createUpdateKept({ userData, log: () => {} })
    expect([kept.has('https://future.example', 'root-9'), kept.has('https://num.example', '5'), kept.has('https://long.example', 'x'.repeat(1000))]).toEqual([false, false, false])
    expect(textOf(userData)).toBe(before)
    kept.keep('https://other.example', 'root-1')
    expect(textOf(userData)).toBe(`${before.slice(0, -2)},"https://other.example":"root-1"}}`)
    expect([kept.has('https://future.example', 'root-9'), kept.has('https://num.example', '5'), kept.has('https://long.example', 'x'.repeat(1000)), kept.has('https://other.example', 'root-1')]).toEqual([false, false, false, true])
  })

  it('is replaced by the version the person keeps for the same site, which is the answer to the question it would have been', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://future.example":${FUTURE},"https://b.example":"root-2"}}`)
    const kept = createUpdateKept({ userData, log: () => {} })
    kept.keep('https://future.example', 'root-4')
    expect(textOf(userData)).toBe('{"version":1,"kept":{"https://b.example":"root-2","https://future.example":"root-4"}}')
  })

  it('goes with the site when the site is forgotten, since the person asked for the site to be forgotten, and only then', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://a.example":"root-1","https://future.example":${FUTURE},"https://num.example":5}}`)
    const kept = createUpdateKept({ userData, log: () => {} })
    kept.forget('https://future.example')
    expect(textOf(userData)).toBe('{"version":1,"kept":{"https://a.example":"root-1","https://num.example":5}}')
    kept.forget('https://never.example')
    kept.forget('https://num.example')
    expect(textOf(userData)).toBe('{"version":1,"kept":{"https://a.example":"root-1"}}')
  })

  it('goes with every site when every site is forgotten, and the members of the file that name no site stay', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://a.example":"root-1","https://future.example":${FUTURE}},"later":{"n":1.0}}`)
    const kept = createUpdateKept({ userData, log: () => {} })
    kept.forgetAll()
    expect(textOf(userData)).toBe('{"version":1,"kept":{},"later":{"n":1.0}}')
    expect(createUpdateKept({ userData, log: () => {} }).has('https://a.example', 'root-1')).toBe(false)
  })

  describe('past the room the file has', () => {
    const sites = Object.fromEntries(Array.from({ length: 503 }, (_, index) => [`https://site${String(index)}.example`, `root-${String(index)}`]))
    const seedSites = (userData: string): void => { seed(userData, `${JSON.stringify({ version: 1, kept: sites }).slice(0, -1)},"future":{"n":1.0}}`) }

    it('reads the newest 500 and keeps the oldest as written, and the members of the file it does not know', () => {
      const userData = folder()
      seedSites(userData)
      const kept = createUpdateKept({ userData, log: () => {} })
      expect(kept.has('https://site502.example', 'root-502')).toBe(true)
      expect(kept.has('https://site3.example', 'root-3')).toBe(true)
      expect(kept.has('https://site2.example', 'root-2')).toBe(false)
      kept.forget('https://site499.example')
      const written = textOf(userData)
      expect(written.startsWith('{"version":1,"kept":{"https://site0.example":"root-0","https://site1.example":"root-1","https://site2.example":"root-2","https://site3.example"')).toBe(true)
      expect(written).not.toContain('site499')
      expect(written.endsWith(',"future":{"n":1.0}}')).toBe(true)
    })

    it('reads the version kept last after a restart', () => {
      const userData = folder()
      seedSites(userData)
      createUpdateKept({ userData, log: () => {} }).keep('https://new.example', 'root-new')
      const next = createUpdateKept({ userData, log: () => {} })
      expect(next.has('https://new.example', 'root-new')).toBe(true)
      expect(next.has('https://site502.example', 'root-502')).toBe(true)
    })

    it('goes with the site when the site is forgotten, so the version is not found kept after an upgrade', () => {
      const userData = folder()
      seedSites(userData)
      const kept = createUpdateKept({ userData, log: () => {} })
      kept.forget('https://site0.example')
      expect(textOf(userData)).not.toContain('https://site0.example')
      expect(textOf(userData)).toContain('"https://site1.example":"root-1"')
    })

    it('goes with every site when every site is forgotten', () => {
      const userData = folder()
      seedSites(userData)
      createUpdateKept({ userData, log: () => {} }).forgetAll()
      expect(textOf(userData)).toBe('{"version":1,"kept":{},"future":{"n":1.0}}')
    })
  })

  it('is said once in the log under the name of the store, and to a report as a count in fixed words', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://future.example":${FUTURE},"https://num.example":5}}`)
    const lines: string[] = []
    createUpdateKept({ userData, log: (line) => { lines.push(line) } })
    expect(lines).toEqual([expect.stringMatching(/^\[update-kept\] 2 versions kept cannot be read/)])
    expect(noted).toEqual([{ area: 'update-kept', summary: 'The versions kept: 2 entries are kept as the file has them, because this build cannot read them.', code: 'kept-records', detail: 'update-kept.json' }])
  })

  it('is copied beside itself when the file is not JSON, the next save writes a file of its own, and the store says so under its own name and to a report', () => {
    const userData = folder()
    const text = '{not json'
    seed(userData, text)
    const lines: string[] = []
    const kept = createUpdateKept({ userData, log: (line) => { lines.push(line) } })
    expect(kept.has('https://a.example', 'root-1')).toBe(false)
    kept.keep('https://b.example', 'root-2')
    expect(readFileSync(`${fileOf(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(JSON.parse(textOf(userData))).toEqual({ version: 1, kept: { 'https://b.example': 'root-2' } })
    expect(lines).toEqual([expect.stringMatching(/^\[update-kept\] .*a copy is kept beside it$/)])
    expect(noted).toEqual([expect.objectContaining({ area: 'update-kept', code: 'set-aside', detail: 'update-kept.json' })])
  })

  it.each([
    ['is of another version', '{"version":2,"kept":{"https://a.example":"root-1"}}'],
    ['holds no object of kept versions', '{"version":1,"kept":["https://a.example"]}'],
    ['holds only its version', '{"version":1}']
  ])('is copied beside itself and left as it is when the file %s: nothing is written over it, a version kept lasts for the run, and the store says so under its own name and to a report', (_what, text) => {
    const userData = folder()
    seed(userData, text)
    const lines: string[] = []
    const kept = createUpdateKept({ userData, log: (line) => { lines.push(line) } })
    expect(kept.has('https://a.example', 'root-1')).toBe(false)
    kept.keep('https://b.example', 'root-2')
    expect(kept.has('https://b.example', 'root-2')).toBe(true)
    expect(() => { kept.forgetAll() }).toThrow('could not be saved')
    expect(readFileSync(`${fileOf(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(textOf(userData)).toBe(text)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
    expect(lines[0]).toMatch(/^\[update-kept\] .*a copy is kept beside it$/)
    expect(noted.map((each) => each.code)).toEqual(['blocked', 'not-saved'])
    expect(noted[1]?.summary).toContain('until Orivon closes only')
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('is left as it is when it cannot be read, and the first note says a restart may mend it', () => {
    const userData = folder()
    const text = '{"version":1,"kept":{"https://a.example":"root-1"}}'
    seed(userData, text)
    chmodSync(fileOf(userData), 0o000)
    try {
      const kept = createUpdateKept({ userData, log: () => {} })
      expect(kept.has('https://a.example', 'root-1')).toBe(false)
      kept.keep('https://b.example', 'root-2')
      expect(() => { kept.forgetAll() }).toThrow('could not be saved')
      expect(noted[0]).toEqual(expect.objectContaining({ code: 'blocked' }))
      expect(noted[0]?.summary).toContain('could not be read, which a restart may mend')
    } finally {
      chmodSync(fileOf(userData), 0o600)
    }
    expect(textOf(userData)).toBe(text)
    expect(createUpdateKept({ userData, log: () => {} }).has('https://a.example', 'root-1')).toBe(true)
  })

  it('writes nothing over a file when the sixty-four copies it may have beside it are used up, and says so to a report', () => {
    const userData = folder()
    const text = '{"version":1,"kept":"https://a.example"}'
    seed(userData, text)
    writeFileSync(`${fileOf(userData)}.corrupt`, 'copy 0')
    for (let n = 1; n < 64; n += 1) writeFileSync(`${fileOf(userData)}.corrupt-${String(n)}`, `copy ${String(n)}`)
    const lines: string[] = []
    const kept = createUpdateKept({ userData, log: (line) => { lines.push(line) } })
    kept.keep('https://b.example', 'root-2')
    expect(() => { kept.forgetAll() }).toThrow('could not be saved')
    expect(textOf(userData)).toBe(text)
    expect(existsSync(`${fileOf(userData)}.corrupt-64`)).toBe(false)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
    expect(lines.join('\n')).toContain('no copy could be kept')
    expect(noted.map((each) => each.code)).toEqual(['blocked', 'not-saved'])
  })

  it('writes nothing over a file it could neither read nor copy, and forgetting every site then says it could not be saved', () => {
    const userData = folder()
    const text = '{"version":1,"kept":"https://a.example"}'
    seed(userData, text)
    for (let n = 0; n < 64; n += 1) writeFileSync(`${fileOf(userData)}.corrupt${n === 0 ? '' : `-${String(n)}`}`, `taken ${String(n)}`)
    const lines: string[] = []
    const kept = createUpdateKept({ userData, log: (line) => { lines.push(line) } })
    kept.keep('https://b.example', 'root-2')
    kept.forget('https://b.example')
    expect(() => { kept.forgetAll() }).toThrow('could not be saved')
    expect(textOf(userData)).toBe(text)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((line) => line.startsWith('[update-kept]'))).toBe(true)
    expect(noted.map((each) => each.code)).toEqual(['blocked', 'not-saved'])
  })
})
