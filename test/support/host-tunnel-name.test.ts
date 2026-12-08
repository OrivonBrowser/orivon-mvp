import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { isolationCredentials } from '../../src/broker/route/socks5.js'
import { integrationIdentityKey, integrationOf } from '../../src/main/route/integration-identity.js'
import { profileIsolationSecret } from '../../src/main/route/isolation-secret.js'
import { hostTunnelName } from './host-tunnel-name.js'

const profiles: string[] = []
afterEach(() => { for (const folder of profiles.splice(0)) rmSync(folder, { recursive: true, force: true }) })

/** A profile folder in the state a started browser leaves it: the secret of its proxy user names made, by the same call the browser makes. */
function startedProfile (): string {
  const folder = mkdtempSync(join(tmpdir(), 'orivon-host-name-'))
  profiles.push(folder)
  profileIsolationSecret(folder)
  return folder
}

const principalOf = (origin: string, declarationId: string): NonNullable<ReturnType<typeof integrationOf>> => {
  const parsed = integrationOf(integrationPrincipal(origin, declarationId) ?? '')
  if (parsed === undefined) throw new Error('not a principal')
  return parsed
}

describe('the name a host signs in to a tunnel under, as a spec reads it', () => {
  it('is the one the browser derives for the host: its identity key under the profile\'s secret', () => {
    const folder = startedProfile()
    const expected = isolationCredentials(undefined, profileIsolationSecret(folder))(integrationIdentityKey(principalOf('https://seal-probe.test', 'tunnelled'))).userId
    expect(hostTunnelName(folder, 'https://seal-probe.test', 'tunnelled')).toBe(expected)
    expect(expected).toMatch(/^[0-9a-f]{32}$/)
  })

  it('differs for each declaration and each origin, and for each profile', () => {
    const folder = startedProfile()
    const names = new Set([
      hostTunnelName(folder, 'https://seal-probe.test', 'tunnelled'),
      hostTunnelName(folder, 'https://seal-probe.test', 'other'),
      hostTunnelName(folder, 'https://another.test', 'tunnelled'),
      hostTunnelName(startedProfile(), 'https://seal-probe.test', 'tunnelled')
    ])
    expect(names.size).toBe(4)
  })

  it('names nobody for a profile the browser has not started on, and makes no secret there', () => {
    const folder = mkdtempSync(join(tmpdir(), 'orivon-host-name-'))
    profiles.push(folder)
    expect(() => hostTunnelName(folder, 'https://seal-probe.test', 'tunnelled')).toThrow(/holds no secret/)
    expect(existsSync(join(folder, 'verifier'))).toBe(false)
  })

  it('refuses what is not the principal of a host', () => {
    expect(() => hostTunnelName(startedProfile(), 'https://seal-probe.test', 'Not A Declaration')).toThrow(/not the principal/)
  })
})
