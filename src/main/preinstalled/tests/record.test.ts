import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_PREINSTALL_TRIES, PREINSTALLED_FILE, createPreinstallRecord } from '../record.js'
import type { PreinstallOutcome } from '../record.js'

const SITE = 'https://site.example'
const OTHER = 'https://other.example'
const dirs: string[] = []
const profile = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-preinstalled-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const open = (userData: string | undefined) => createPreinstallRecord({ userData, log: () => {} })
const fileOf = (userData: string): string => join(userData, 'integrations', PREINSTALLED_FILE)

/** One try as a start makes it: written down as started, then ended with `outcome`. */
function tryOnce (userData: string, origin: string, outcome: PreinstallOutcome): void {
  const record = open(userData)
  expect(record.start(origin)).toBe(true)
  expect(record.finish(origin, outcome)).toBe(true)
}

describe('the sites a profile has tried to add', () => {
  it('may try a site it never saw, and counts the try from the moment it is written down as started', () => {
    const record = open(profile())
    expect(record.mayTry(SITE)).toBe(true)
    expect(record.triesOf(SITE)).toBe(0)
    expect(record.start(SITE)).toBe(true)
    expect(record.outcomeOf(SITE)).toBe('started')
    expect(record.triesOf(SITE)).toBe(1)
    expect(record.mayTry(OTHER)).toBe(true)
  })

  it('never tries a site again once it was added, so what the person removed stays removed, across a restart', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'installed')
    const restarted = open(userData)
    expect(restarted.outcomeOf(SITE)).toBe('installed')
    expect(restarted.triesOf(SITE)).toBe(1)
    expect(restarted.mayTry(SITE)).toBe(false)
  })

  it('never tries a site again whose integrations the profile already held, across a restart', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'present')
    const restarted = open(userData)
    expect(restarted.outcomeOf(SITE)).toBe('present')
    expect(restarted.triesOf(SITE)).toBe(1)
    expect(restarted.mayTry(SITE)).toBe(false)
  })

  it('tries a site again after a refusal, a cancel or a try a crash left as started, and keeps the last outcome', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'refused-already-added')
    tryOnce(userData, OTHER, 'cancelled')
    open(userData).start('https://crashed.example')
    const restarted = open(userData)
    expect(restarted.outcomeOf(SITE)).toBe('refused-already-added')
    expect(restarted.outcomeOf(OTHER)).toBe('cancelled')
    expect(restarted.mayTry(SITE)).toBe(true)
    expect(restarted.mayTry(OTHER)).toBe(true)
    expect(restarted.outcomeOf('https://crashed.example')).toBe('started')
    expect(restarted.mayTry('https://crashed.example')).toBe(true)
  })

  it('counts each try in the site\'s entry, and stops after the third whatever it ended in', () => {
    const userData = profile()
    for (const tries of [1, 2, 3]) {
      expect(open(userData).mayTry(SITE)).toBe(true)
      tryOnce(userData, SITE, 'refused-error')
      expect(open(userData).triesOf(SITE)).toBe(tries)
    }
    expect(MAX_PREINSTALL_TRIES).toBe(3)
    expect(open(userData).mayTry(SITE)).toBe(false)
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8')).origins).toEqual([`${SITE} refused-error 3`])
  })

  it('does not count a try that got no answer, so a site is tried at every start while its source is silent', () => {
    const userData = profile()
    for (const _ of [1, 2, 3, 4]) {
      expect(open(userData).mayTry(SITE)).toBe(true)
      const record = open(userData)
      expect(record.start(SITE)).toBe(true)
      expect(record.triesOf(SITE)).toBe(1)
      expect(record.finish(SITE, 'refused-provider-silent', false)).toBe(true)
      expect(open(userData).triesOf(SITE)).toBe(0)
    }
    expect(open(userData).outcomeOf(SITE)).toBe('refused-provider-silent')
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8')).origins).toEqual([`${SITE} refused-provider-silent 0`])
  })

  it('keeps the tries that were counted before a try that got no answer, so a third counted try is still allowed and a fourth is not', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'refused-error')
    tryOnce(userData, SITE, 'refused-error')
    const record = open(userData)
    record.start(SITE)
    record.finish(SITE, 'refused-provider-silent', false)
    expect(open(userData).triesOf(SITE)).toBe(2)
    expect(open(userData).mayTry(SITE)).toBe(true)
    tryOnce(userData, SITE, 'refused-error')
    expect(open(userData).triesOf(SITE)).toBe(3)
    expect(open(userData).mayTry(SITE)).toBe(false)
  })

  it('stops after three tries when the third was left as started by a crash', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'cancelled')
    tryOnce(userData, SITE, 'cancelled')
    open(userData).start(SITE)
    const restarted = open(userData)
    expect(restarted.outcomeOf(SITE)).toBe('started')
    expect(restarted.triesOf(SITE)).toBe(3)
    expect(restarted.mayTry(SITE)).toBe(false)
  })

  it('reads an entry an earlier build wrote with no count as one try, and one it cannot read as spent', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), JSON.stringify({ version: 1, origins: [`${SITE} refused-error`, `${OTHER} what is this`] }))
    const record = open(userData)
    expect(record.triesOf(SITE)).toBe(1)
    expect(record.mayTry(SITE)).toBe(true)
    expect(record.mayTry(OTHER)).toBe(false)
  })

  it('answers that no site may be tried while the file cannot be read, and writes nothing over it', () => {
    const userData = profile()
    mkdirSync(join(userData, 'integrations'), { recursive: true })
    writeFileSync(fileOf(userData), '{"version":99,"origins":[]}')
    const record = open(userData)
    expect(record.mayTry(SITE)).toBe(false)
    expect(record.mayTry(OTHER)).toBe(false)
    expect(record.start(SITE)).toBe(false)
    expect(open(userData).mayTry(SITE)).toBe(false)
    expect(readFileSync(fileOf(userData), 'utf8')).toBe('{"version":99,"origins":[]}')
  })

  it('is kept in memory only when there is no profile folder', () => {
    const record = open(undefined)
    expect(record.start(SITE)).toBe(true)
    expect(record.triesOf(SITE)).toBe(1)
    expect(open(undefined).triesOf(SITE)).toBe(0)
  })
})
