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

describe('integrationTestServers', () => {
  it('is off in an ordinary build, whatever the environment says', async () => {
    for (const flag of [undefined, false]) {
      expect((await seam(flag)).integrationTestServers({ ORIVON_TEST_INTEGRATION_SERVERS: '{"a.example:443":9443}' })).toBeUndefined()
    }
  })

  it('reads the port that stands in for each named server, in a test build', async () => {
    const { integrationTestServers } = await seam(true)
    const map = integrationTestServers({ ORIVON_TEST_INTEGRATION_SERVERS: '{"mempool.space:443":40001,"blockstream.info:443":40002}' })
    expect(map?.get('mempool.space:443')).toBe(40001)
    expect(map?.get('blockstream.info:443')).toBe(40002)
    expect(map?.get('other.example:443')).toBeUndefined()
  })

  it('reads a port that stands in for a node on this computer, named localhost', async () => {
    const { integrationTestServers } = await seam(true)
    expect(integrationTestServers({ ORIVON_TEST_INTEGRATION_SERVERS: '{"localhost:24451":40003}' })?.get('localhost:24451')).toBe(40003)
    for (const value of ['{"localhost":40003}', '{"localhost:0":40003}', '{"Localhost:24451":40003}', '{"localhost.:24451":40003}']) {
      expect(() => integrationTestServers({ ORIVON_TEST_INTEGRATION_SERVERS: value }), value).toThrow('ORIVON_TEST_INTEGRATION_SERVERS')
    }
  })

  it('is absent when the variable is unset or empty', async () => {
    const { integrationTestServers } = await seam(true)
    expect(integrationTestServers({})).toBeUndefined()
    expect(integrationTestServers({ ORIVON_TEST_INTEGRATION_SERVERS: '' })).toBeUndefined()
  })

  it('throws for what is not a map of declared servers to loopback ports, so a mistyped switch never runs against the real server', async () => {
    const { integrationTestServers } = await seam(true)
    const bad = ['nope', '[]', '"a.example:443"', 'null', '{"a.example":9443}', '{"127.0.0.1:443":9443}', '{"A.example:443":9443}', '{"a.example:443":"9443"}', '{"a.example:443":0}', '{"a.example:443":65536}', '{"a.example:443":1.5}']
    for (const value of bad) expect(() => integrationTestServers({ ORIVON_TEST_INTEGRATION_SERVERS: value }), value).toThrow('ORIVON_TEST_INTEGRATION_SERVERS')
  })
})
