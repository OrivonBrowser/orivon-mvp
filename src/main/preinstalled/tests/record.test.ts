import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { MAX_CUT_SHORT, MAX_PREINSTALL_TRIES, PREINSTALLED_FILE, createPreinstallRecord } from '../record.js'
import type { PreinstallOutcome } from '../record.js'

const SITE = 'https://site.example'
const OTHER = 'https://other.example'
const dirs: string[] = []
const profile = (): string => { const dir = mkdtempSync(join(tmpdir(), 'orivon-preinstalled-')); dirs.push(dir); return dir }
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }) })
const open = (userData: string | undefined) => createPreinstallRecord({ userData, log: () => {} })
const fileOf = (userData: string): string => join(userData, 'integrations', PREINSTALLED_FILE)

/** One try as a start makes it: written down as started, then ended with `outcome`, which counts unless `counts` says it does not. */
function tryOnce (userData: string, origin: string, outcome: PreinstallOutcome, counts = true): void {
  const record = open(userData)
  expect(record.start(origin)).toBe(true)
  expect(record.finish(origin, outcome, counts)).toBe(true)
}

describe('the sites a profile has tried to add', () => {
  it('may try a site it never saw, and writes the try down as started without counting it until it ends', () => {
    const record = open(profile())
    expect(record.mayTry(SITE)).toBe(true)
    expect(record.triesOf(SITE)).toBe(0)
    expect(record.start(SITE)).toBe(true)
    expect(record.outcomeOf(SITE)).toBe('started')
    expect(record.triesOf(SITE)).toBe(0)
    expect(record.cutShortOf(SITE)).toBe(1)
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
    tryOnce(userData, OTHER, 'cancelled', false)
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

  it('does not count a try that got no answer from a source, so a site is tried at every start while its source is silent', () => {
    const userData = profile()
    for (const _ of [1, 2, 3, 4]) {
      expect(open(userData).mayTry(SITE)).toBe(true)
      const record = open(userData)
      expect(record.start(SITE)).toBe(true)
      expect(record.triesOf(SITE)).toBe(0)
      expect(record.finish(SITE, 'refused-feed-unreadable', false)).toBe(true)
      expect(open(userData).triesOf(SITE)).toBe(0)
    }
    expect(open(userData).outcomeOf(SITE)).toBe('refused-feed-unreadable')
    expect(JSON.parse(readFileSync(fileOf(userData), 'utf8')).origins).toEqual([`${SITE} refused-feed-unreadable 0`])
  })

  it('keeps the tries that were counted before a try that got no answer, so a third counted try is still allowed and a fourth is not', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'refused-error')
    tryOnce(userData, SITE, 'refused-error')
    const record = open(userData)
    record.start(SITE)
    record.finish(SITE, 'refused-feed-unreadable', false)
    expect(open(userData).triesOf(SITE)).toBe(2)
    expect(open(userData).mayTry(SITE)).toBe(true)
    tryOnce(userData, SITE, 'refused-error')
    expect(open(userData).triesOf(SITE)).toBe(3)
    expect(open(userData).mayTry(SITE)).toBe(false)
  })

  it('does not count a try that ended in a passing refusal or a cancel, so a site is tried at every start however many of them there were', () => {
    const userData = profile()
    for (let start = 1; start <= MAX_PREINSTALL_TRIES * 4; start++) {
      expect(open(userData).mayTry(SITE)).toBe(true)
      tryOnce(userData, SITE, start % 2 === 0 ? 'cancelled' : 'refused-node-not-started', false)
    }
    expect(open(userData).triesOf(SITE)).toBe(0)
    tryOnce(userData, SITE, 'refused-error')
    expect(open(userData).triesOf(SITE)).toBe(1)
    expect(open(userData).mayTry(SITE)).toBe(true)
  })

  it('does not count a try the browser stopped in the middle of, and gives the site up after MAX_CUT_SHORT of them in a row', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'refused-error')
    for (let start = 1; start <= MAX_CUT_SHORT; start++) {
      const record = open(userData)
      expect(record.mayTry(SITE)).toBe(true)
      expect(record.start(SITE)).toBe(true)
      expect(open(userData).outcomeOf(SITE)).toBe(start === 1 ? 'started' : `started-${String(start)}`)
      expect(open(userData).cutShortOf(SITE)).toBe(start)
      expect(open(userData).triesOf(SITE)).toBe(1)
    }
    const restarted = open(userData)
    expect(restarted.mayTry(SITE)).toBe(false)
    expect(restarted.giveUp(SITE, 'refused-interrupted')).toBe(true)
    expect(open(userData).outcomeOf(SITE)).toBe('refused-interrupted')
    expect(open(userData).cutShortOf(SITE)).toBe(0)
    expect(open(userData).mayTry(SITE)).toBe(false)
  })

  it('puts a try the browser itself ended back as it stood, so a quit is never one of the cut-short starts', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'refused-error')
    for (let quit = 0; quit < MAX_CUT_SHORT * 2; quit++) {
      expect(open(userData).start(SITE)).toBe(true)
      expect(open(userData).release(SITE)).toBe(true)
      expect(open(userData).cutShortOf(SITE)).toBe(0)
      expect(open(userData).mayTry(SITE)).toBe(true)
      expect(open(userData).triesOf(SITE)).toBe(1)
    }
    // A stop the browser did not choose still counts, and a quit after it leaves that one counted and no more.
    open(userData).start(SITE)
    open(userData).start(SITE)
    expect(open(userData).cutShortOf(SITE)).toBe(2)
    expect(open(userData).release(SITE)).toBe(true)
    expect(open(userData).outcomeOf(SITE)).toBe('started')
    expect(open(userData).cutShortOf(SITE)).toBe(1)
    open(userData).start(SITE)
    expect(open(userData).release(SITE)).toBe(true)
    expect(open(userData).cutShortOf(SITE)).toBe(1)
  })

  it('says a site was added only for an installed or present outcome, never for a refusal, a cut start, a site given up or an entry that is not there', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'installed')
    tryOnce(userData, OTHER, 'present')
    tryOnce(userData, 'https://refused.example', 'refused-error')
    open(userData).start('https://cut.example')
    open(userData).giveUp('https://given.example', 'refused-interrupted')
    const record = open(userData)
    expect([SITE, OTHER].map((origin) => record.added(origin))).toEqual([true, true])
    expect(['https://refused.example', 'https://cut.example', 'https://given.example', 'https://never.example'].map((origin) => record.added(origin))).toEqual([false, false, false, false])
  })

  it('gives a site that was given up a fresh run of tries, once for each call, and touches no other', () => {
    const userData = profile()
    for (let tries = 0; tries < MAX_PREINSTALL_TRIES; tries++) tryOnce(userData, SITE, 'refused-error')
    expect(open(userData).mayTry(SITE)).toBe(false)
    expect(open(userData).reopen(SITE)).toBe(true)
    expect(open(userData).outcomeOf(SITE)).toBe('refused-error')
    expect(open(userData).triesOf(SITE)).toBe(0)
    expect(open(userData).mayTry(SITE)).toBe(true)
    expect(open(userData).reopen(SITE), 'a site that may be tried is left').toBe(false)
    tryOnce(userData, OTHER, 'installed')
    tryOnce(userData, 'https://refused.example', 'refused-error')
    for (const origin of [OTHER, 'https://refused.example', 'https://never.example']) expect(open(userData).reopen(origin), origin).toBe(false)
    expect(open(userData).outcomeOf(OTHER)).toBe('installed')
  })

  it('reopens a site whose starts were cut short MAX_CUT_SHORT times as one refused for the cut, with none counted', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'refused-error')
    for (let start = 0; start < MAX_CUT_SHORT; start++) open(userData).start(SITE)
    expect(open(userData).mayTry(SITE)).toBe(false)
    expect(open(userData).reopen(SITE)).toBe(true)
    expect(open(userData).outcomeOf(SITE)).toBe('refused-interrupted')
    expect(open(userData).cutShortOf(SITE)).toBe(0)
    expect(open(userData).mayTry(SITE)).toBe(true)
  })

  it('leaves an entry that is not a started one as it is when the browser ends a try', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'installed')
    expect(open(userData).release(SITE)).toBe(true)
    expect(open(userData).outcomeOf(SITE)).toBe('installed')
    expect(open(userData).release(OTHER)).toBe(true)
    expect(open(userData).outcomeOf(OTHER)).toBeUndefined()
  })

  it('ends a run of cut-short tries with any answer, so the next one is counted afresh', () => {
    const userData = profile()
    for (let start = 1; start < MAX_CUT_SHORT; start++) open(userData).start(SITE)
    tryOnce(userData, SITE, 'refused-node-not-started', false)
    expect(open(userData).cutShortOf(SITE)).toBe(0)
    expect(open(userData).mayTry(SITE)).toBe(true)
    open(userData).start(SITE)
    expect(open(userData).outcomeOf(SITE)).toBe('started')
  })

  it('stops after three counted tries when the third was left as started by a crash only on the next start: the crash itself is not counted', () => {
    const userData = profile()
    tryOnce(userData, SITE, 'refused-error')
    tryOnce(userData, SITE, 'refused-error')
    open(userData).start(SITE)
    const restarted = open(userData)
    expect(restarted.outcomeOf(SITE)).toBe('started')
    expect(restarted.triesOf(SITE)).toBe(2)
    expect(restarted.mayTry(SITE)).toBe(true)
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
    expect(record.finish(SITE, 'installed', true)).toBe(true)
    expect(record.triesOf(SITE)).toBe(1)
    expect(open(undefined).triesOf(SITE)).toBe(0)
  })
})
