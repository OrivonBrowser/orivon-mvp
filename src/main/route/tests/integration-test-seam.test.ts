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
