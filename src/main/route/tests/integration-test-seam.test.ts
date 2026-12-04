import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

async function seam (enabled: boolean | undefined): Promise<typeof import('../integration-test-seam.js')> {
  vi.resetModules()
  if (enabled !== undefined) vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', enabled)
  return await import('../integration-test-seam.js')
}

describe('integrationLoopbackAllowed', () => {
  it('is off in an ordinary build, whatever the environment says', async () => {
    for (const flag of [undefined, false]) {
      expect((await seam(flag)).integrationLoopbackAllowed({ ORIVON_TEST_INTEGRATION_LOOPBACK: '1' })).toBe(false)
    }
  })

  it('is on in a test build only for the exact value 1', async () => {
    const { integrationLoopbackAllowed } = await seam(true)
    expect(integrationLoopbackAllowed({ ORIVON_TEST_INTEGRATION_LOOPBACK: '1' })).toBe(true)
    for (const value of [undefined, '', '0', 'true', 'yes', '11']) expect(integrationLoopbackAllowed({ ORIVON_TEST_INTEGRATION_LOOPBACK: value })).toBe(false)
  })
})

describe('integrationTestServers', () => {
  const both = { ORIVON_TEST_INTEGRATION_LOOPBACK: '1' }

  it('is off in an ordinary build, whatever the environment says', async () => {
    for (const flag of [undefined, false]) {
      expect((await seam(flag)).integrationTestServers({ ...both, ORIVON_TEST_INTEGRATION_SERVERS: '{"a.example:443":9443}' })).toBeUndefined()
    }
  })

  it('reads the port that stands in for each declared server, in a test build with the loopback switch on', async () => {
    const { integrationTestServers } = await seam(true)
    const map = integrationTestServers({ ...both, ORIVON_TEST_INTEGRATION_SERVERS: '{"mempool.space:443":40001,"blockstream.info:443":40002}' })
    expect(map?.get('mempool.space:443')).toBe(40001)
    expect(map?.get('blockstream.info:443')).toBe(40002)
    expect(map?.get('other.example:443')).toBeUndefined()
  })

  it('is absent without the loopback switch, since a stand-in is a loopback address, and when it names nothing', async () => {
    const { integrationTestServers } = await seam(true)
    expect(integrationTestServers({ ORIVON_TEST_INTEGRATION_SERVERS: '{"a.example:443":9443}' })).toBeUndefined()
    expect(integrationTestServers({ ...both, ORIVON_TEST_INTEGRATION_LOOPBACK: '0', ORIVON_TEST_INTEGRATION_SERVERS: '{"a.example:443":9443}' })).toBeUndefined()
    expect(integrationTestServers(both)).toBeUndefined()
    expect(integrationTestServers({ ...both, ORIVON_TEST_INTEGRATION_SERVERS: '' })).toBeUndefined()
  })

  it('throws for what is not a map of declared servers to loopback ports, so a mistyped switch never runs against the real server', async () => {
    const { integrationTestServers } = await seam(true)
    const bad = ['nope', '[]', '"a.example:443"', 'null', '{"a.example":9443}', '{"127.0.0.1:443":9443}', '{"A.example:443":9443}', '{"a.example:443":"9443"}', '{"a.example:443":0}', '{"a.example:443":65536}', '{"a.example:443":1.5}']
    for (const value of bad) expect(() => integrationTestServers({ ...both, ORIVON_TEST_INTEGRATION_SERVERS: value }), value).toThrow('ORIVON_TEST_INTEGRATION_SERVERS')
  })
})
