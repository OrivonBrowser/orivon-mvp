import { chmodSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { ensureIndex, setSiteChoice } from '../../../wallet/address-groups.js'
import { createTriageStore, TRIAGE_ASIDE_PREFIX, TRIAGE_FILE } from '../triage-store.js'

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
    writeFileSync(join(dir, TRIAGE_FILE), '{"version":1,"groups":"no"}')
    const log = vi.fn()
    const store = createTriageStore({ dir, log, now: () => 7 })
    expect(store.state().next).toEqual({})
    expect(readdirSync(dir)).toEqual([`${TRIAGE_ASIDE_PREFIX}7`])
    expect(log).toHaveBeenCalled()
  })

  it('starts empty when there is no file', () => {
    expect(createTriageStore({ dir: folder(), ...quiet }).state().groups.map((group) => group.id)).toEqual(['main'])
  })
})
