import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { UPDATE_KEPT_FILE, createUpdateKept } from '../update-kept.js'

vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return { ...actual, writeFileAtomic: vi.fn(actual.writeFileAtomic) }
})

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-kept-')); folders.push(made); return made }
afterEach(() => {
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
    const kept = createUpdateKept({ userData, log: () => {} })
    expect([kept.has('https://future.example', 'root-9'), kept.has('https://num.example', '5'), kept.has('https://long.example', 'x'.repeat(1000))]).toEqual([false, false, false])
  })

  it('is replaced by the version the person keeps for the same site, which is the answer to the question it would have been', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://future.example":${FUTURE},"https://b.example":"root-2"}}`)
    const kept = createUpdateKept({ userData, log: () => {} })
    kept.keep('https://future.example', 'root-4')
    expect(textOf(userData)).toBe('{"version":1,"kept":{"https://b.example":"root-2","https://future.example":"root-4"}}')
  })

  it('stays when every site is forgotten, since it is no version this build knows to forget', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://a.example":"root-1","https://future.example":${FUTURE}}}`)
    const kept = createUpdateKept({ userData, log: () => {} })
    kept.forgetAll()
    expect(textOf(userData)).toBe(`{"version":1,"kept":{"https://future.example":${FUTURE}}}`)
  })

  it('keeps the sites past the room it has, and the members of the file it does not know', () => {
    const userData = folder()
    const sites = Object.fromEntries(Array.from({ length: 502 }, (_, index) => [`https://site${String(index)}.example`, `root-${String(index)}`]))
    seed(userData, `${JSON.stringify({ version: 1, kept: sites }).slice(0, -1)},"future":{"n":1.0}}`)
    const kept = createUpdateKept({ userData, log: () => {} })
    expect(kept.has('https://site499.example', 'root-499')).toBe(true)
    expect(kept.has('https://site500.example', 'root-500')).toBe(false)
    kept.forget('https://site0.example')
    const written = textOf(userData)
    expect(written).toContain('"https://site500.example":"root-500","https://site501.example":"root-501"}')
    expect(written).not.toContain('https://site0.example')
    expect(written.endsWith(',"future":{"n":1.0}}')).toBe(true)
  })

  it('is said once in the log', () => {
    const userData = folder()
    seed(userData, `{"version":1,"kept":{"https://future.example":${FUTURE},"https://num.example":5}}`)
    const lines: string[] = []
    createUpdateKept({ userData, log: (line) => { lines.push(line) } })
    expect(lines).toEqual([expect.stringContaining('2 versions kept cannot be read')])
  })

  it.each([
    ['is not JSON', '{not json'],
    ['is of another version', '{"version":2,"kept":{"https://a.example":"root-1"}}'],
    ['holds no object of kept versions', '{"version":1,"kept":["https://a.example"]}'],
    ['holds only its version', '{"version":1}']
  ])('is copied beside itself when the file %s, and the next save writes a file of its own', (_what, text) => {
    const userData = folder()
    seed(userData, text)
    const kept = createUpdateKept({ userData, log: () => {} })
    expect(kept.has('https://a.example', 'root-1')).toBe(false)
    kept.keep('https://b.example', 'root-2')
    expect(readFileSync(`${fileOf(userData)}.corrupt`, 'utf8')).toBe(text)
    expect(JSON.parse(textOf(userData))).toEqual({ version: 1, kept: { 'https://b.example': 'root-2' } })
  })

  it('writes nothing over a file it could neither read nor copy, and forgetting every site then says it could not be saved', () => {
    const userData = folder()
    const text = '{"version":1,"kept":"https://a.example"}'
    seed(userData, text)
    mkdirSync(`${fileOf(userData)}.corrupt`)
    const kept = createUpdateKept({ userData, log: () => {} })
    kept.keep('https://b.example', 'root-2')
    kept.forget('https://b.example')
    expect(() => { kept.forgetAll() }).toThrow('could not be saved')
    expect(textOf(userData)).toBe(text)
    expect(vi.mocked(writeFileAtomic)).not.toHaveBeenCalled()
  })
})
