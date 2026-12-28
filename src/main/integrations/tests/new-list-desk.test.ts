import { chmodSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { SET_ASIDE_FAILED_SUMMARY, SET_ASIDE_SUMMARY } from '../blocked-lists.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { ARM_MIN_MS, ARM_WINDOW_MS } from '../new-list-desk.js'
import { MAX_FILE_BYTES } from '../stored-file.js'
import { profile } from './support.js'

const open = (userData: string): IntegrationsService => createIntegrationsService({ userData, privateSession: false, log: () => {} })
const dirOf = (userData: string): string => join(userData, 'integrations')
const filesIn = (userData: string): string[] => readdirSync(dirOf(userData)).sort()
const NEWER = JSON.stringify({ version: 2, entries: [{ id: 'https://newer.example#thing', origin: 'https://newer.example', future: true }] })
const AT = Date.UTC(2026, 10, 6, 17, 0, 0)
const asRoot = process.platform === 'win32' || process.getuid?.() === 0

function with_ (files: Readonly<Record<string, string>>): string {
  const userData = profile()
  mkdirSync(dirOf(userData), { recursive: true })
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dirOf(userData), name), text)
  return userData
}

const noted: NewProblem[] = []
afterEach(() => { setProblemNoter(() => undefined); noted.length = 0 })
const watchNotes = (): void => { setProblemNoter((problem) => { noted.push(problem); return `note${String(noted.length)}` }) }

describe('a blocked file with no copy to keep', () => {
  it('past the size limit: the card drops the new list and says to move it by hand, and nothing is moved or read', () => {
    const userData = with_({ 'installed.json': ' '.repeat(MAX_FILE_BYTES + 1) })
    const service = open(userData)
    expect(service.blockedFiles()).toEqual(['installed.json'])
    const [item] = service.blockedItems()
    expect(item).toMatchObject({ file: 'installed.json', byHand: expect.stringContaining('larger than 8 MB') as string })
    expect(item?.confirm).toBeUndefined()
    expect(item?.byHand).toContain('quit Orivon, move the file out of its folder by hand, and start Orivon again')
    expect(service.armNewList('installed.json', AT)).toBe(false)
    expect(service.startNewList('installed.json', AT)).toMatchObject({ ok: false, reason: 'not-armed' })
    expect(filesIn(userData)).toEqual(['installed.json'])
  })

  it('that is a folder: the card says it is not a file Orivon can read', () => {
    const userData = with_({})
    mkdirSync(join(dirOf(userData), 'grants.json'))
    const service = open(userData)
    expect(service.blockedFiles()).toEqual(['grants.json'])
    expect(service.blockedItems()[0]).toMatchObject({ byHand: expect.stringContaining('not a file Orivon can read') as string })
    expect(service.blockedItems()[0]?.confirm).toBeUndefined()
    expect(service.blockedPath('grants.json')).toBe(join(dirOf(userData), 'grants.json'))
  })

  it.skipIf(asRoot)('that Orivon is not allowed to read: the same words, and the file stays', () => {
    const userData = with_({ 'builtins.json': NEWER })
    chmodSync(join(dirOf(userData), 'builtins.json'), 0o000)
    try {
      const service = open(userData)
      expect(service.blockedFiles()).toEqual(['builtins.json'])
      expect(service.blockedItems()[0]).toMatchObject({ byHand: expect.stringContaining('not a file Orivon can read') as string })
      expect(service.armNewList('builtins.json', AT)).toBe(false)
    } finally {
      chmodSync(join(dirOf(userData), 'builtins.json'), 0o600)
    }
    expect(readFileSync(join(dirOf(userData), 'builtins.json'), 'utf8')).toBe(NEWER)
  })

  it('that the person moved away meanwhile: the card says it is gone and that starting Orivon again begins a new list, and offers no move', () => {
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    expect(service.blockedItems()[0]?.confirm).toBeDefined()
    rmSync(join(dirOf(userData), 'installed.json'))
    expect(service.blockedItems()[0]).toMatchObject({ byHand: expect.stringContaining('integrations/installed.json is not there any more') as string })
    expect(service.blockedItems()[0]?.confirm).toBeUndefined()
    expect(service.armNewList('installed.json', AT)).toBe(false)
  })

  it('whose copies are used up: the card says so', () => {
    const files: Record<string, string> = { 'installed.json': NEWER }
    for (let n = 0; n < 64; n += 1) files[n === 0 ? 'installed.json.corrupt' : `installed.json.corrupt-${String(n)}`] = `other ${String(n)}`
    const userData = with_(files)
    const service = open(userData)
    expect(service.blockedFiles()).toEqual(['installed.json'])
    expect(service.blockedItems()[0]).toMatchObject({ byHand: expect.stringContaining('copies of damaged files beside it are used up') as string })
    expect(service.armNewList('installed.json', AT)).toBe(false)
    expect(readFileSync(join(dirOf(userData), 'installed.json'), 'utf8')).toBe(NEWER)
  })

  it.skipIf(asRoot)('whose copy cannot be written: a press that finds it takes the button away, and moves nothing', () => {
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    spoilCopy(userData)
    expect(service.blockedItems()[0]?.confirm).toBeDefined()
    expect(service.armNewList('installed.json', AT)).toBe(true)
    chmodSync(dirOf(userData), 0o555)
    try {
      expect(service.startNewList('installed.json', AT + ARM_MIN_MS)).toMatchObject({ ok: false, reason: 'no-copy', cause: 'not-written' })
    } finally {
      chmodSync(dirOf(userData), 0o700)
    }
    expect(service.blockedItems()[0]).toMatchObject({ byHand: expect.stringContaining('a copy could not be written beside it') as string })
    expect(service.blockedItems()[0]?.confirm).toBeUndefined()
    expect(filesIn(userData)).toEqual(['installed.json', 'installed.json.corrupt'])
  })
})

/** The copy made at the start no longer holds the file's bytes, so a copy has to be made again. */
function spoilCopy (userData: string): void {
  writeFileSync(join(dirOf(userData), 'installed.json.corrupt'), 'not the bytes of the file')
}

describe('the two presses of "Start with a new list" are held in main', () => {
  it('moves nothing for a single press that no first press preceded', () => {
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    expect(service.startNewList('installed.json', AT)).toMatchObject({ ok: false, reason: 'not-armed' })
    expect(filesIn(userData)).toEqual(['installed.json', 'installed.json.corrupt'])
  })

  it('moves nothing when the first press was for another file, was cancelled, came too long ago, or was already used', () => {
    const userData = with_({ 'installed.json': NEWER, 'grants.json': JSON.stringify({ version: 2, grants: [] }) })
    const service = open(userData)
    expect([...service.blockedFiles()].sort()).toEqual(['grants.json', 'installed.json'])
    expect(service.armNewList('grants.json', AT)).toBe(true)
    expect(service.startNewList('installed.json', AT)).toMatchObject({ reason: 'not-armed' })
    expect(service.armNewList('installed.json', AT)).toBe(true)
    service.cancelNewList()
    expect(service.startNewList('installed.json', AT)).toMatchObject({ reason: 'not-armed' })
    expect(service.armNewList('installed.json', AT)).toBe(true)
    expect(service.startNewList('installed.json', AT + ARM_WINDOW_MS + 1)).toMatchObject({ reason: 'not-armed' })
    expect(service.armNewList('installed.json', AT)).toBe(true)
    expect(service.startNewList('installed.json', AT + 1000)).toMatchObject({ ok: true })
    expect(service.startNewList('grants.json', AT + 2000)).toMatchObject({ reason: 'not-armed' })
    expect(filesIn(userData)).toEqual(['grants.json', 'grants.json.corrupt', 'installed.json.corrupt', 'installed.json.set-aside-20261106T170001Z'])
  })

  it('arms nothing for a file that can be used, and answers a second press of a file already moved with its name', () => {
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    expect(service.armNewList('grants.json', AT)).toBe(false)
    expect(service.armNewList('installed.json', AT)).toBe(true)
    const done = service.startNewList('installed.json', AT + ARM_MIN_MS)
    expect(service.armNewList('installed.json', AT)).toBe(false)
    expect(service.startNewList('installed.json', AT + ARM_MIN_MS + 5)).toEqual(done)
  })
})

describe('a second press that follows the first too closely', () => {
  it('moves nothing, as a double press does before the page has even drawn what a new list costs, and a second press after the minimum does', () => {
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    expect(service.armNewList('installed.json', AT)).toBe(true)
    expect(service.startNewList('installed.json', AT + ARM_MIN_MS - 1)).toMatchObject({ ok: false, reason: 'not-armed' })
    expect(filesIn(userData)).toEqual(['installed.json', 'installed.json.corrupt'])
    // The early press used the first one up: reading comes before confirming, so the cost has to be shown and pressed again.
    expect(service.startNewList('installed.json', AT + ARM_MIN_MS)).toMatchObject({ ok: false, reason: 'not-armed' })
    expect(service.armNewList('installed.json', AT + 10_000)).toBe(true)
    expect(service.startNewList('installed.json', AT + 10_000 + ARM_MIN_MS)).toMatchObject({ ok: true })
  })
})

describe('what a start with a new list notes for a report', () => {
  it('notes a success in fixed words that name no path, with a code', () => {
    watchNotes()
    const service = open(with_({ 'installed.json': NEWER }))
    noted.length = 0
    expect(service.armNewList('installed.json', AT)).toBe(true)
    expect(service.startNewList('installed.json', AT + ARM_MIN_MS).ok).toBe(true)
    expect(noted).toEqual([{ area: 'integration', summary: SET_ASIDE_SUMMARY, code: 'list-set-aside', detail: 'installed.json was set aside' }])
  })

  it('notes the failure of a move that was tried, and notes nothing for a press that moved nothing because it was not armed', () => {
    watchNotes()
    const userData = with_({ 'installed.json': NEWER })
    const service = open(userData)
    noted.length = 0
    expect(service.startNewList('installed.json', AT)).toMatchObject({ reason: 'not-armed' })
    expect(noted).toEqual([])
    expect(service.armNewList('installed.json', AT)).toBe(true)
    writeFileSync(join(dirOf(userData), 'installed.json'), 'x'.repeat(MAX_FILE_BYTES + 1))
    expect(service.startNewList('installed.json', AT + ARM_MIN_MS)).toMatchObject({ ok: false, reason: 'no-copy', cause: 'too-large' })
    expect(noted).toEqual([{ area: 'integration', summary: SET_ASIDE_FAILED_SUMMARY, code: 'list-set-aside-no-copy', detail: 'installed.json was not set aside: too-large' }])
  })
})

describe('the files set aside, after the restart', () => {
  it('are listed with their copy by the start that uses a new list, and the card of a file that still cannot be used is not mistaken for them', () => {
    const userData = with_({ 'installed.json': NEWER })
    const first = open(userData)
    expect(first.setAsideFiles()).toEqual([])
    expect(first.armNewList('installed.json', AT)).toBe(true)
    const moved = first.startNewList('installed.json', AT + ARM_MIN_MS)
    expect(moved).toEqual({ ok: true, movedTo: 'installed.json.set-aside-20261106T170000Z' })
    expect(first.setAsideFiles()).toEqual([{ file: 'installed.json', name: 'installed.json.set-aside-20261106T170000Z', copy: 'installed.json.corrupt' }])

    const next = open(userData)
    expect(next.blockedFiles()).toEqual([])
    expect(next.setAsideFiles()).toEqual([{ file: 'installed.json', name: 'installed.json.set-aside-20261106T170000Z', copy: 'installed.json.corrupt' }])
    expect(next.setAsidePath('installed.json.set-aside-20261106T170000Z')).toBe(join(dirOf(userData), 'installed.json.set-aside-20261106T170000Z'))
    expect(next.setAsidePath('installed.json')).toBeUndefined()
    expect(next.setAsidePath('../installed.json.set-aside-20261106T170000Z')).toBeUndefined()
    expect(next.setAsidePath('installed.json.corrupt')).toBeUndefined()
  })
})
