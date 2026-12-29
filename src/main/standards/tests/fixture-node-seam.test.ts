import { afterEach, describe, expect, it, vi } from 'vitest'
import type { BuiltinEnvironment } from '../builtin-providers/environment.js'

const CODE = 'ETH_NET_0_1'
const environment: BuiltinEnvironment = { now: Date.now, partiesOf: () => ({ caller: 'internal:browser', internal: true }), routedApp: () => false }

function suiteNames (nodes: Readonly<Record<string, string>> | undefined): void {
  process.env['ORIVON_TEST_ETH_FIXTURES'] = '{}'
  if (nodes !== undefined) process.env['ORIVON_TEST_NODE_RPC'] = JSON.stringify(nodes)
}

async function provider (): Promise<{ readonly codes: readonly string[] } | undefined> {
  vi.resetModules()
  return (await import('../fixture-node.js')).fixtureNodeProvider(environment)
}

afterEach(() => {
  vi.unstubAllGlobals()
  delete process.env['ORIVON_TEST_ETH_FIXTURES']
  delete process.env['ORIVON_TEST_NODE_RPC']
  globalThis.__orivonDevEthFixtures = undefined
})

describe('the stand-in for a suite\'s nodes exists only where the developer flag is compiled in', () => {
  it('is none in an ordinary build, whatever the environment names', async () => {
    suiteNames({ [CODE]: 'http://127.0.0.1:18545' })
    await expect(provider()).resolves.toBeUndefined()
  })

  it('lists the codes the suite named in a test build', async () => {
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    suiteNames({ [CODE]: 'http://127.0.0.1:18545', GNOSIS_NET_0_1: 'http://127.0.0.1:18546' })
    await expect(provider()).resolves.toMatchObject({ codes: [CODE, 'GNOSIS_NET_0_1'] })
  })

  it('is none in a test build that lists no node, and refuses a list that is not loopback', async () => {
    vi.stubGlobal('__ORIVON_DEV_GRANT_ENABLED__', true)
    suiteNames(undefined)
    await expect(provider()).resolves.toBeUndefined()
    suiteNames({ [CODE]: 'https://rpc.example' })
    await expect(provider()).rejects.toThrow('ORIVON_TEST_NODE_RPC')
  })
})
