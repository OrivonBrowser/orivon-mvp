import { describe, expect, it } from 'vitest'
import { setLaunchRules } from '../launch-rules.js'

const HERMETIC = 'MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
/** The clauses `composeResolverRules` puts last, after whatever the command line already carried: every onion name is not found. */
const ONION = ['MAP *.onion ~NOTFOUND', 'MAP *.onion. ~NOTFOUND', 'MAP onion ~NOTFOUND']

function launch (existing = HERMETIC): Map<string, string> {
  const switches = new Map<string, string>()
  const app = { commandLine: { getSwitchValue: () => existing, appendSwitch: (name: string, value?: string) => { switches.set(name, value ?? '') } } }
  setLaunchRules(app as unknown as Parameters<typeof setLaunchRules>[0])
  return switches
}

describe('the rules a launch sets', () => {
  it('map every .localhost name to loopback, keep the rules the command line already carried, and refuse every onion name last', () => {
    expect(launch().get('host-resolver-rules')).toBe(`MAP *.localhost 127.0.0.1,${HERMETIC},${ONION.join(',')}`)
  })

  it('map no name a protocol or an installed resolver serves, whatever the profile holds: those reach the verifier through a front, decided at each request', () => {
    const rules = launch().get('host-resolver-rules') ?? ''
    for (const clause of rules.split(',')) {
      expect(clause, clause).not.toMatch(/\.(eth|orivon|orv|sol)\b/)
      expect(clause, clause).not.toMatch(/127\.0\.0\.1:\d/)
    }
    expect(rules).not.toContain('. ~NOTFOUND,MAP *.')
  })

  it('set the rules once and name no other switch when no developer names are given', () => {
    expect([...launch().keys()]).toEqual(['host-resolver-rules'])
  })

  it('leave an empty command line with the localhost and onion clauses alone', () => {
    expect(launch('').get('host-resolver-rules')).toBe(`MAP *.localhost 127.0.0.1,${ONION.join(',')}`)
  })
})
