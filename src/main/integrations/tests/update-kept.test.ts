import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { UPDATE_KEPT_FILE, createUpdateKept } from '../update-kept.js'

const folders: string[] = []
const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-kept-')); folders.push(made); return made }
afterEach(() => { for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true }) })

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
