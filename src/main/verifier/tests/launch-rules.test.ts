import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { FOUND_DOMAINS_FILE } from '../../route/found-domains-store.js'
import { setLaunchRules } from '../launch-rules.js'

const HERMETIC = 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
const folders: string[] = []

afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

/** A profile folder, with the record of found domains in it when `found` is given as the file's text. */
function profile (found?: string): string {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-launch-rules-'))
  folders.push(folder)
  if (found !== undefined) writeFileSync(join(folder, FOUND_DOMAINS_FILE), found)
  return folder
}

const entry = (domain: string): object => ({ domain, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on' })
const recordOf = (...domains: string[]): string => JSON.stringify({ version: 1, found: domains.map(entry) })

function launch (existing = HERMETIC, userData = profile()): Map<string, string> {
  const switches = new Map<string, string>()
  const app = { getPath: () => userData, commandLine: { getSwitchValue: () => existing, appendSwitch: (name: string, value?: string) => { switches.set(name, value ?? '') } } }
  setLaunchRules(app as unknown as Parameters<typeof setLaunchRules>[0])
  return switches
}

describe('the rules a launch sets', () => {
  it('map every .localhost name to loopback and keep the rules the command line already carried, with no clause for a profile that has found no domain', () => {
    expect(launch().get('host-resolver-rules')).toBe(`MAP *.localhost 127.0.0.1,${HERMETIC}`)
  })

  it('refuse every name under each domain the profile\'s record holds, with and without the root dot, after the rules already given', () => {
    const rules = launch(HERMETIC, profile(recordOf('.tunnelled', '.alt'))).get('host-resolver-rules')
    expect(rules).toBe(`MAP *.localhost 127.0.0.1,${HERMETIC},MAP *.tunnelled ~NOTFOUND,MAP *.tunnelled. ~NOTFOUND,MAP *.alt ~NOTFOUND,MAP *.alt. ~NOTFOUND`)
  })

  it('refuse the names of a domain switched off as well, and name no onion clause', () => {
    const off = JSON.stringify({ version: 1, found: [{ ...entry('.tunnelled'), state: 'off' }] })
    const rules = launch(HERMETIC, profile(off)).get('host-resolver-rules') ?? ''
    expect(rules).toContain('MAP *.tunnelled ~NOTFOUND')
    expect(rules.toLowerCase()).not.toContain('onion')
  })

  it('leave a record this build cannot read, or a profile it cannot find, to the launch without a clause, and say so', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      expect(launch(HERMETIC, profile('not json')).get('host-resolver-rules')).toBe(`MAP *.localhost 127.0.0.1,${HERMETIC}`)
      const switches = new Map<string, string>()
      setLaunchRules({ getPath: () => { throw new Error('no profile yet') }, commandLine: { getSwitchValue: () => '', appendSwitch: (name: string, value?: string) => { switches.set(name, value ?? '') } } } as unknown as Parameters<typeof setLaunchRules>[0])
      expect(switches.get('host-resolver-rules')).toBe('MAP *.localhost 127.0.0.1')
      expect(error).toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })

  it('map no name a protocol or an installed resolver serves, whatever the profile holds: those reach the verifier through a front, decided at each request', () => {
    const rules = launch(HERMETIC, profile(recordOf('.tunnelled'))).get('host-resolver-rules') ?? ''
    for (const clause of rules.split(',')) {
      expect(clause, clause).not.toMatch(/\.(eth|orivon|orv|sol)\b/)
      expect(clause, clause).not.toMatch(/127\.0\.0\.1:\d/)
    }
    expect(rules).not.toContain('. ~NOTFOUND,MAP *.eth')
  })

  it('set the rules once and name no other switch when no developer names are given', () => {
    expect([...launch().keys()]).toEqual(['host-resolver-rules'])
  })

  it('leave an empty command line with the localhost clause alone', () => {
    expect(launch('').get('host-resolver-rules')).toBe('MAP *.localhost 127.0.0.1')
  })
})
