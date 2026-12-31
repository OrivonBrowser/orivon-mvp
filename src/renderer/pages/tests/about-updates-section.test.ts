import { describe, expect, it, vi } from 'vitest'
import { about } from '../settings/sections/about.js'
import type { AboutInfo } from '../settings/state.js'
import type { SettingsState } from '../settings/state.js'
import type { Row } from '../settings/model.js'

const row = (id: string): Row => about.rows.find((candidate) => candidate.id === id) as Row

const INFO: AboutInfo = { version: '1.0.0', electron: '44', chromium: '150', node: '24', platform: 'win32', userAgent: 'x', developerMode: false, updatesFromStore: false }

function state (over: Partial<AboutInfo>, isPrivate = false, failed = false, auto: object | null = null): SettingsState {
  return { about: { ...INFO, ...over }, profiles: { isPrivate }, updates: { words: () => '', available: () => null, failed: () => failed, auto: () => auto } } as unknown as SettingsState
}

describe('the update rows of About', () => {
  it('offer the switch and the check to a build that looks for itself', () => {
    expect(row('updates-check').visible?.(state({}))).toBe(true)
    expect(row('updates-now').visible?.(state({}))).toBe(true)
    expect(row('updates-store').visible?.(state({}))).toBe(false)
  })

  it('offer neither in a Store install, and say where updates come from instead', () => {
    const store = state({ updatesFromStore: true })
    expect(row('updates-check').visible?.(store)).toBe(false)
    expect(row('updates-now').visible?.(store)).toBe(false)
    expect(row('updates-store').visible?.(store)).toBe(true)
    expect((row('updates-store').control as { text: (s: SettingsState) => string }).text(store)).toContain('Microsoft Store')
  })

  it('keep the check out of a private window, as before', () => {
    expect(row('updates-now').visible?.(state({}, true))).toBe(false)
  })

  it('offer a report only beside a look that failed, and ask for it through the updates state', async () => {
    expect(row('updates-report').visible?.(state({}))).toBe(false)
    expect(row('updates-report').visible?.(state({}, false, true))).toBe(true)
    const report = vi.fn(async () => {})
    const control = row('updates-report').control as { type: string, label: string, run: (s: SettingsState) => Promise<void> }
    expect(control).toMatchObject({ type: 'action', label: 'Report this problem' })
    await control.run({ updates: { report } } as unknown as SettingsState)
    expect(report).toHaveBeenCalledTimes(1)
  })
})

describe('the automatic update rows of About', () => {
  const ids = ['updates-install', 'updates-github', 'updates-unavailable', 'updates-state', 'updates-restart']
  const shown = (s: SettingsState): string[] => ids.filter((id) => row(id).visible?.(s) === true)

  it('come in this order, above the check and its answer', () => {
    const order = about.rows.map((candidate) => candidate.id).filter((id) => id.startsWith('updates-'))
    expect(order.slice(0, 6)).toEqual(['updates-install', 'updates-unavailable', 'updates-check', 'updates-github', 'updates-state', 'updates-restart'])
  })

  it('offer the switches, and the state and a restart only when there is one', () => {
    expect(shown(state({}))).toEqual(['updates-install', 'updates-github'])
    expect(shown(state({}, false, false, { state: 'downloading', words: 'Downloading Orivon 0.3.0 (42%)' }))).toEqual(['updates-install', 'updates-github', 'updates-state'])
    expect(shown(state({}, false, false, { state: 'ready', words: 'ready' }))).toEqual(['updates-install', 'updates-github', 'updates-state', 'updates-restart'])
    expect(shown(state({}, false, false, { state: 'ready', words: 'ready', waiting: true }))).toEqual(['updates-install', 'updates-github', 'updates-state'])
  })

  it('say why a copy cannot update itself in place of the switches, and nothing in a Store install', () => {
    expect(shown(state({}, false, false, { state: 'idle', words: '', unavailable: 'why' }))).toEqual(['updates-unavailable'])
    expect(shown(state({ updatesFromStore: true }))).toEqual([])
  })
})
