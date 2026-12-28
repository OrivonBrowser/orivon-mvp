import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { MAX_ADDRESSES, allocateGroup, counterOf, ensureIndex, groupOf, indexOf, setSiteChoice } from '../../../wallet/address-groups.js'
import { HARDENED } from '../../../wallet/key-list.js'
import { createTriageStore, privateSeparateStart, TRIAGE_ASIDE_PREFIX, TRIAGE_FILE } from '../triage-store.js'

const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-triage-'))
const quiet = { log: () => {} }

describe('the triage store', () => {
  it('keeps an index across a restart, so the next start never hands the same one out again', () => {
    const dir = folder()
    const first = createTriageStore({ dir, ...quiet })
    expect(first.edit((state) => ensureIndex(state, 'main', 'ETH_0_1')).ok).toBe(true)
    expect(first.edit((state) => ensureIndex(state, 'main', 'BTC_0_1')).ok).toBe(true)
    const second = createTriageStore({ dir, ...quiet })
    expect(second.state().groups[0]?.indexes).toEqual({ ETH_0_1: 0, BTC_0_1: 0 })
    expect(second.state().next).toEqual({ ETH_0_1: 1, BTC_0_1: 1 })
  })

  it('writes nothing when no folder is given', () => {
    const store = createTriageStore(quiet)
    expect(store.edit((state) => ensureIndex(state, 'main', 'ETH_0_1')).ok).toBe(true)
    expect(store.state().next).toEqual({ ETH_0_1: 1 })
  })

  it('does not write the choice of a page on this computer, and keeps the index it was given', () => {
    const dir = folder()
    const store = createTriageStore({ dir, ...quiet })
    for (const principal of ['https://shop.example', 'http://localhost:5173', 'http://127.0.0.1:8080', 'integration:http://[::1]:3000#pay', 'http://0.0.0.0:3000', 'http://[::]:3000']) {
      expect(store.edit((state) => setSiteChoice(state, { principal, code: 'ETH_0_1', groupId: 'main' })).ok).toBe(true)
    }
    expect(store.state().choices).toHaveLength(6)
    const written = JSON.parse(readFileSync(join(dir, TRIAGE_FILE), 'utf8')) as { choices: Array<{ principal: string }>, next: Record<string, number> }
    expect(written.choices.map((choice) => choice.principal)).toEqual(['https://shop.example'])
    expect(written.next).toEqual({ ETH_0_1: 1 })
  })

  it('notifies after a kept change only', () => {
    const store = createTriageStore(quiet)
    const heard = vi.fn()
    const stop = store.onChange(heard)
    store.edit((state) => ensureIndex(state, 'nope', 'ETH_0_1'))
    expect(heard).not.toHaveBeenCalled()
    store.edit((state) => ensureIndex(state, 'main', 'ETH_0_1'))
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    store.edit((state) => ensureIndex(state, 'main', 'BTC_0_1'))
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('leaves the state alone, and says so, when the file cannot be written', () => {
    const dir = folder()
    const store = createTriageStore({ dir, ...quiet })
    expect(store.edit((state) => ensureIndex(state, 'main', 'ETH_0_1')).ok).toBe(true)
    chmodSync(dir, 0o500)
    try {
      if (process.getuid?.() === 0) return
      const result = store.edit((state) => ensureIndex(state, 'main', 'BTC_0_1'))
      expect(result).toEqual({ ok: false, reason: 'unwritable' })
      expect(store.state().next).toEqual({ ETH_0_1: 1 })
    } finally {
      chmodSync(dir, 0o700)
    }
  })

  it('keeps a file it cannot read aside instead of writing over it', () => {
    const dir = folder()
    const original = '{"version":1,"groups":"no"}'
    writeFileSync(join(dir, TRIAGE_FILE), original)
    const log = vi.fn()
    const store = createTriageStore({ dir, log, now: () => 7 })
    expect(store.state().next).toEqual({})
    expect(readdirSync(dir).sort()).toEqual([`${TRIAGE_ASIDE_PREFIX}7`, TRIAGE_FILE].sort())
    expect(readFileSync(join(dir, `${TRIAGE_ASIDE_PREFIX}7`), 'utf8')).toBe(original)
    expect(readFileSync(join(dir, TRIAGE_FILE), 'utf8')).not.toBe(original)
    expect(log).toHaveBeenCalled()
  })

  it('starts empty when there is no file', () => {
    expect(createTriageStore({ dir: folder(), ...quiet }).state().groups.map((group) => group.id)).toEqual(['main'])
  })
})

describe('a file this version cannot read', () => {
  const NEWER = {
    version: 2,
    groups: [
      { id: 'main', label: 'Main', indexes: { ETH_0_1: 0, NOSTR_0_1: 0 }, colour: 'blue' },
      { id: 'shop', label: 'Shop', indexes: { ETH_0_1: 20 } },
      { id: 'forum', label: 'Forum', indexes: { ETH_0_1: 21 } }
    ],
    choices: [{ principal: 'https://shop.example', code: 'ETH_0_1', groupId: 'shop' }],
    next: { ETH_0_1: 22, NOSTR_0_1: 1 }
  }

  it('is set aside, and its indexes are not handed out again: the main address stays, and the next group follows the last', () => {
    const dir = folder()
    writeFileSync(join(dir, TRIAGE_FILE), JSON.stringify(NEWER))
    const store = createTriageStore({ dir, now: () => 9, ...quiet })
    expect(readdirSync(dir).sort()).toEqual([`${TRIAGE_ASIDE_PREFIX}9`, TRIAGE_FILE].sort())
    expect(store.state().choices).toEqual([])
    expect(counterOf(store.state(), 'ETH_0_1')).toBe(22)
    expect(store.edit((state) => allocateGroup(state, { id: 'tracker', label: 'Tracker', codes: ['ETH_0_1', 'NOSTR_0_1'] })).ok).toBe(true)
    const state = store.state()
    expect(indexOf(groupOf(state, 'main') as never, 'ETH_0_1')).toBe(0)
    expect(indexOf(groupOf(state, 'tracker') as never, 'ETH_0_1')).toBe(22)
    expect(indexOf(groupOf(state, 'tracker') as never, 'NOSTR_0_1')).toBe(MAX_ADDRESSES)
  })

  it('keeps the counters across a second start, so a restart before any edit does not hand out an index again', () => {
    const dir = folder()
    writeFileSync(join(dir, TRIAGE_FILE), JSON.stringify(NEWER))
    createTriageStore({ dir, now: () => 9, ...quiet })
    const second = createTriageStore({ dir, now: () => 10, ...quiet })
    expect(counterOf(second.state(), 'ETH_0_1')).toBe(22)
    expect(readdirSync(dir).filter((name) => name.startsWith(TRIAGE_ASIDE_PREFIX))).toEqual([`${TRIAGE_ASIDE_PREFIX}9`])
  })

  it('leaves a file that is not JSON to start from nothing, as before', () => {
    const dir = folder()
    writeFileSync(join(dir, TRIAGE_FILE), '{"version":2,')
    expect(createTriageStore({ dir, ...quiet }).state().next).toEqual({})
  })
})

describe('a store that has no folder and a range of its own', () => {
  it('gives a separate group an index from the range, and the main group its first', () => {
    const store = createTriageStore({ separateFrom: 2 ** 30 + 5, ...quiet })
    expect(store.edit((state) => allocateGroup(state, { id: 'a', label: 'A', codes: ['ETH_0_1'] })).ok).toBe(true)
    expect(store.edit((state) => allocateGroup(state, { id: 'b', label: 'B', codes: ['ETH_0_1'] })).ok).toBe(true)
    const state = store.state()
    expect([groupOf(state, 'main'), groupOf(state, 'a'), groupOf(state, 'b')].map((group) => indexOf(group as never, 'ETH_0_1'))).toEqual([0, 2 ** 30 + 5, 2 ** 30 + 6])
  })

  it('starts somewhere random inside the range the profile\'s counters can never reach', () => {
    const asked: Array<[number, number]> = []
    expect(privateSeparateStart((min, max) => { asked.push([min, max]); return min + 7 })).toBe(2 ** 30 + 7)
    const [[min, max]] = asked as [[number, number]]
    expect(min).toBeGreaterThan(10_000 * 2)
    expect(max).toBeLessThan(HARDENED)
    expect(max - min).toBeGreaterThanOrEqual(2 ** 20)
    const starts = new Set(Array.from({ length: 20 }, () => privateSeparateStart()))
    expect(starts.size).toBeGreaterThan(15)
    for (const start of starts) expect(start >= min && start < max).toBe(true)
  })
})

describe('a file of address groups that cannot be read', () => {
  it('is never written over, and no address is given out until it reads again', () => {
    const dir = folder()
    const first = createTriageStore({ dir, ...quiet })
    expect(first.edit((state) => ensureIndex(state, 'main', 'ETH_0_1')).ok).toBe(true)
    const file = join(dir, TRIAGE_FILE)
    const kept = readFileSync(file, 'utf8')
    // A folder in the file's place reads as an error that is not "no such file", as a lock or a permission does.
    renameSync(file, `${file}.held`)
    mkdirSync(file)
    const store = createTriageStore({ dir, ...quiet })
    expect(store.blocked()).toBe(true)
    expect(store.edit((state) => ensureIndex(state, 'main', 'BTC_0_1'))).toEqual({ ok: false, reason: 'unwritable' })
    rmdirSync(file)
    renameSync(`${file}.held`, file)
    expect(readFileSync(file, 'utf8')).toBe(kept)
    expect(store.edit((state) => ensureIndex(state, 'main', 'BTC_0_1')).ok).toBe(true)
    expect(store.state().next).toEqual({ ETH_0_1: 1, BTC_0_1: 1 })
    expect(store.blocked()).toBe(false)
  })
})
