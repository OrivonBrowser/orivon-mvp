import { describe, expect, it } from 'vitest'
import { describeRun, MAX_SWITCHES, switchNames } from '../run-facts.js'
import type { RunFacts } from '../run-facts.js'

const facts: RunFacts = {
  version: '0.4.2',
  commit: '3f9a1c2d',
  channel: 'appimage',
  platform: 'linux',
  arch: 'x64',
  osRelease: '6.8.0-45-generic',
  electron: '44.7.0',
  chromium: '142.0.7444.0',
  packaged: true,
  isPrivate: false,
  switches: []
}

describe('describeRun', () => {
  it('states the version, build, channel, system, Electron and Chromium, packaging and session on one line', () => {
    const line = describeRun(facts)
    expect(line).toBe('orivon 0.4.2 (build 3f9a1c2d) | channel appimage | linux x64 6.8.0-45-generic | electron 44.7.0, chromium 142.0.7444.0 | packaged | regular session | no ORIVON_ switches')
    expect(line).not.toContain('\n')
  })

  it('says when the run is not packaged and when it is a private session', () => {
    const line = describeRun({ ...facts, packaged: false, isPrivate: true, channel: 'source' })
    expect(line).toContain('channel source')
    expect(line).toContain('not packaged')
    expect(line).toContain('private session')
  })

  it('lists the switches that were set', () => {
    expect(describeRun({ ...facts, switches: ['ORIVON_PROFILE', 'ORIVON_TELEMETRY'] })).toContain('ORIVON_ switches ORIVON_PROFILE ORIVON_TELEMETRY')
  })

  it('lists no more than the most, and says how many it left out', () => {
    const switches = Array.from({ length: MAX_SWITCHES + 4 }, (_, i) => `ORIVON_S${String(i).padStart(2, '0')}`)
    const line = describeRun({ ...facts, switches })
    expect(line).toContain(`ORIVON_S${String(MAX_SWITCHES - 1)}`)
    expect(line).not.toContain(`ORIVON_S${String(MAX_SWITCHES)}`)
    expect(line).toContain('and 4 more')
  })
})

describe('switchNames', () => {
  it('returns the names of the ORIVON_ variables that are set, sorted, and never a value', () => {
    const names = switchNames({ ORIVON_TELEMETRY: 'off', ORIVON_DEV_ORIGINS: '1', ORIVON_KEY: '', PATH: '/usr/bin', HOME: '/home/jane', ORIVON_UNSET: undefined })
    expect(names).toEqual(['ORIVON_DEV_ORIGINS', 'ORIVON_KEY', 'ORIVON_TELEMETRY'])
    expect(describeRun({ ...facts, switches: names })).not.toMatch(/off|\/home|\/usr/)
  })

  it('leaves out a variable whose name is not one of Orivon\'s switches', () => {
    expect(switchNames({ ORIVON: '1', orivon_lower: '1', 'ORIVON_with space': '1', ORIVONX_A: '1', ELECTRON_ORIVON_A: '1' })).toEqual([])
  })
})
