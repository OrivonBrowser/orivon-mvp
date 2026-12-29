import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { age, chosenStates, damage, dropPageStorage, STATES, table } from '../eth-canary-profile.mjs'

let profile: string
beforeEach(() => { profile = mkdtempSync(join(tmpdir(), 'orivon-profile-rows-')) })
afterEach(() => { rmSync(profile, { recursive: true, force: true }) })

describe('the profile states', () => {
  it('names each state once, and runs every one without a list', () => {
    expect(new Set(STATES.map((state) => state.id)).size).toBe(STATES.length)
    expect(chosenStates(undefined)).toBe(STATES)
    expect(chosenStates('warm,aged-3-weeks').map((state: { id: string }) => state.id)).toEqual(['warm', 'aged-3-weeks'])
    expect(() => chosenStates('nothing')).toThrow('no state nothing')
  })

  it("starts every row about a node's files in the profile from the older release's, the only one that holds them there", () => {
    const touching = (STATES as Array<{ id: string, needsOld?: boolean, prepare?: unknown }>).filter((state) => /ipfs-node|swarm-node/.test(String(state.prepare)) || /^(blocks\.db|extra-roots|identity|swarm-node)/.test(state.id))
    expect(touching.length).toBeGreaterThan(18)
    expect(touching.filter((state) => state.needsOld !== true).map((state) => state.id)).toEqual([])
  })

  it("puts what an older release leaves beside today's profile, for the row that goes back and returns", () => {
    const beside = (STATES as Array<{ id: string, needsOld?: boolean, beside?: string[] }>).filter((state) => state.beside !== undefined)
    expect(beside.map((state) => [state.id, state.needsOld])).toEqual([['older-ran-since', true], ['older-ran-since-swarm', true]])
    for (const state of beside) expect(state.beside).toEqual(expect.arrayContaining(['ipfs-node', 'swarm-node']))
  })

  it('empties, halves or fills a file with noise', () => {
    const file = join(profile, 'file')
    writeFileSync(file, 'x'.repeat(200))
    damage(file, 'half')
    expect(statSync(file).size).toBe(100)
    damage(file, 'noise')
    expect(statSync(file).size).toBe(100)
    expect(readFileSync(file, 'utf8')).not.toBe('x'.repeat(100))
    damage(file, 'empty')
    expect(statSync(file).size).toBe(0)
    damage(join(profile, 'not', 'there'), 'half')
    expect(existsSync(join(profile, 'not', 'there'))).toBe(true)
  })

  it('removes the storage of every page, and refuses a profile that has none', () => {
    const storage = join(profile, 'Partitions', 'node', 'File System')
    expect(() => { dropPageStorage(profile) }).toThrow('no page of this profile keeps files')
    mkdirSync(join(storage, '000', 't'), { recursive: true })
    writeFileSync(join(storage, '000', 't', '0'), 'x')
    writeFileSync(join(profile, 'settings.json'), '{}')
    dropPageStorage(profile)
    expect(existsSync(storage)).toBe(false)
    expect(existsSync(join(profile, 'settings.json'))).toBe(true)
  })

  it('moves the stored checkpoint and the file times three weeks back', () => {
    mkdirSync(join(profile, 'verifier'))
    const file = join(profile, 'verifier', 'checkpoint.json')
    writeFileSync(file, JSON.stringify({ root: '0x', timestamp: 2_000_000_000 }))
    age(profile)
    expect(JSON.parse(readFileSync(file, 'utf8'))).toEqual({ root: '0x', timestamp: 2_000_000_000 - 21 * 86_400 })
    expect(statSync(file).mtimeMs).toBeLessThan(Date.now() - 20 * 86_400_000)
  })

  it('writes what opened, what did not and what was not run', () => {
    const text = table('Linux', [
      { id: 'warm', opened: true, ms: 4200, said: [] },
      { id: 'settings-noise', opened: false, ms: 1, saw: 'a | b', lost: 'the settings file' },
      { id: 'files-held-20-s', opened: true, ms: 0, skipped: 'not on this system' }
    ])
    expect(text).toContain('| Linux | warm | 4.2 s |')
    expect(text).toContain('FAILED, lost the settings file | a \\| b')
    expect(text).toContain('| Linux | files-held-20-s | not run | not on this system |')
  })
})
