import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'

const held = vi.hoisted(() => ({ sessions: [] as unknown[] }))
vi.mock('../../sessions/web-request-owner.js', () => ({
  webRequestOwnerFor: (target: unknown) => ({ holdBeforeRequest: () => { held.sessions.push(target) } })
}))
const registry = vi.hoisted(() => ({ entries: [] as unknown[] }))
vi.mock('../registry-runner.js', () => ({ readRegistry: () => registry.entries }))

const { armFirstPageHold } = await import('../first-page-hold-runner.js')

const dir = mkdtempSync(join(tmpdir(), 'orivon-hold-'))
writeFileSync(join(dir, 'bundled-extensions.json'), JSON.stringify([{ file: 'blocker.crx', name: 'Blocker', readyWhenListening: 'onResponseStarted' }]))
const bundled = (enabled: boolean): unknown => ({ enabled, source: { kind: 'bundled', folder: 'blocker' } })

function armed (entries: unknown[], seeds: boolean): boolean {
  registry.entries = entries
  held.sessions = []
  armFirstPageHold({ extensions: { on: () => {} } } as unknown as Session, '/profile', dir, seeds)
  return held.sessions.length === 1
}

describe('armFirstPageHold', () => {
  it('holds nothing where the blocker is switched off, removed or was never there', () => {
    expect(armed([bundled(false)], false)).toBe(false)
    expect(armed([], false)).toBe(false)
  })

  it('holds for a blocker that is on, and for a new profile about to get it', () => {
    expect(armed([bundled(true)], false)).toBe(true)
    expect(armed([], true)).toBe(true)
  })
})
