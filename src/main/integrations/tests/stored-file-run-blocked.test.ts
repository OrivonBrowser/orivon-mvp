import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { LoadChoicesStore } from '../../verifier/load-choices.js'
import { createOnTheFlyChoices } from '../on-the-fly-choices.js'
import { createReleasesOwed } from '../releases-owed.js'
import { UPDATE_KEPT_FILE, createUpdateKept } from '../update-kept.js'

const noted: NewProblem[] = []
const folders: string[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  for (const made of folders.splice(0)) rmSync(made, { recursive: true, force: true })
})

const folder = (): string => { const made = mkdtempSync(join(tmpdir(), 'orivon-run-blocked-')); folders.push(made); return made }

/** A folder where the file should be: it cannot be read, and nothing can be copied from it. */
function unreadable (path: string): void {
  mkdirSync(path, { recursive: true })
}

/** The file written by a build that could, once the person has mended what stood in its place. */
function mended (path: string, text: string): void {
  rmSync(path, { recursive: true, force: true })
  writeFileSync(path, text)
}

const SITE = 'https://pick.eth'
const stored = (id: string): Record<string, unknown> => ({ declarationId: id, declarationHash: 'a'.repeat(64), name: `Price ${id}`, codes: ['BTC_PRICE_0_1'] })

/** The notes of the run: each file found unusable is told once, in the words of the store that keeps it, and the words of the file layer stay out. */
const codes = (): Array<string | undefined> => noted.map((note) => note.code)

describe('a file found unreadable in a run', () => {
  it('stays blocked for the update store, which then writes nothing over it; the report has the store\'s own note and no other', () => {
    const userData = folder()
    const path = join(userData, 'integrations', UPDATE_KEPT_FILE)
    unreadable(path)
    createUpdateKept({ userData, log: () => {} }).keep('https://a.example', 'root-1')
    expect(codes()).toEqual(['blocked', 'not-saved'])
    mended(path, '{"version":1,"kept":{"https://a.example":"root-1"}}')
    const again = createUpdateKept({ userData, log: () => {} })
    expect(again.has('https://a.example', 'root-1')).toBe(true)
    again.keep('https://b.example', 'root-2')
    expect(() => { again.forgetAll() }).toThrow('could not be saved')
    expect(readFileSync(path, 'utf8')).toBe('{"version":1,"kept":{"https://a.example":"root-1"}}')
  })

  it('stays blocked for the list of releases owed, which writes nothing over it and tells it once', () => {
    const userData = folder()
    const path = join(userData, 'integrations', 'releases-owed.json')
    unreadable(path)
    expect(createReleasesOwed({ userData, log: () => {} }).add('https://a.example')).toBe(false)
    expect(codes()).toEqual(['blocked'])
    const text = '{"version":1,"origins":["https://a.example"]}'
    mended(path, text)
    const again = createReleasesOwed({ userData, log: () => {} })
    expect(again.holds('https://a.example')).toBe(true)
    expect(again.add('https://b.example')).toBe(false)
    expect(again.drop('https://a.example')).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe(text)
  })

  it('stays blocked for the choices of what to run on the fly, which refuse a choice, and tells it once', () => {
    const dir = folder()
    const path = join(dir, 'integrations', 'on-the-fly.json')
    unreadable(path)
    expect(createOnTheFlyChoices(path, () => {}).sites()).toEqual([])
    expect(codes()).toEqual(['blocked'])
    const text = `{"version":1,"sites":{"${SITE}":[${JSON.stringify(stored('a'))}]}}`
    mended(path, text)
    const again = createOnTheFlyChoices(path, () => {})
    expect(again.ofSite(SITE).map((each) => each.declarationId)).toEqual(['a'])
    expect(again.put({ ...stored('b'), origin: SITE } as never)).toBe(false)
    expect(readFileSync(path, 'utf8')).toBe(text)
  })

  it('stays blocked for the load choices, which refuse a choice, and tells it once', () => {
    const dir = folder()
    const path = join(dir, 'verifier', 'load-choices.json')
    unreadable(path)
    expect(new LoadChoicesStore(path, undefined, () => {}).get(SITE)).toEqual({ crossCheck: true })
    expect(codes()).toEqual(['blocked'])
    const text = `{"version":1,"sites":{"${SITE}":{"from":"https"}}}`
    mended(path, text)
    const again = new LoadChoicesStore(path, undefined, () => {})
    expect(again.setFrom(SITE, 'swarm-node')).toBe(false)
    expect(() => { again.forgetAll() }).toThrow('written down')
    expect(readFileSync(path, 'utf8')).toBe(text)
  })
})
