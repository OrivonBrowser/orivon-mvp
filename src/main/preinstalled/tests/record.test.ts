import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { PREINSTALLED_FILE, createPreinstallRecord } from '../record.js'

const SITE = 'https://site.example'
const OTHER = 'https://other.example'
const dirs: string[] = []
const profile = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-preinstalled-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const open = (userData: string | undefined) => createPreinstallRecord({ userData, log: () => {} })

describe('the sites a profile has tried to add', () => {
  it('knows no site before it is written down, and a site once it is, whatever came of it', () => {
    const record = open(profile())
    expect(record.tried(SITE)).toBe(false)
    expect(record.start(SITE)).toBe(true)
    expect(record.tried(SITE)).toBe(true)
    expect(record.outcomeOf(SITE)).toBe('started')
    expect(record.tried(OTHER)).toBe(false)
  })

  it('keeps how the try ended, replacing the start, and the same across a restart', () => {
    const userData = profile()
    const first = open(userData)
    first.start(SITE)
    first.start(OTHER)
    expect(first.finish(SITE, 'installed')).toBe(true)
    expect(first.finish(OTHER, 'refused-already-added')).toBe(true)
    const restarted = open(userData)
    expect(restarted.outcomeOf(SITE)).toBe('installed')
    expect(restarted.outcomeOf(OTHER)).toBe('refused-already-added')
    expect(restarted.tried(SITE)).toBe(true)
  })

  it('still holds a site that was only started when the browser went away: it is not tried again', () => {
    const userData = profile()
    open(userData).start(SITE)
    expect(open(userData).tried(SITE)).toBe(true)
  })

  it('answers that every site was tried while the file cannot be read, and writes nothing over it', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    const file = join(userData, 'integrations', PREINSTALLED_FILE)
    writeFileSync(file, '{"version":99,"origins":[]}')
    const record = open(userData)
    expect(record.tried(SITE)).toBe(true)
    expect(record.tried(OTHER)).toBe(true)
    expect(record.start(SITE)).toBe(false)
    expect(open(userData).tried(SITE)).toBe(true)
  })

  it('is kept in memory only when there is no profile folder', () => {
    const record = open(undefined)
    expect(record.start(SITE)).toBe(true)
    expect(record.tried(SITE)).toBe(true)
    expect(open(undefined).tried(SITE)).toBe(false)
  })
})
