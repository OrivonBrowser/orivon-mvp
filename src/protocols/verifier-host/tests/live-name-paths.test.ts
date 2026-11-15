import { afterEach, describe, expect, it, vi } from 'vitest'
import { createLiveNamePaths } from '../live-name-paths.js'
import { MAX_NAME_PATH_DOMAINS } from '../protocol.js'
import type { HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const PATHS = { integration: ['orivon', 'orv'], engine: ['com'], other: 'engine' } as const

describe('the live paths the host keeps', () => {
  it('start as the config gave them, and as the engine path for every name when it gave none', () => {
    expect(createLiveNamePaths(PATHS).current()).toEqual(PATHS)
    expect(createLiveNamePaths(undefined).current()).toEqual({ integration: [], engine: [], other: 'engine' })
  })

  it('are replaced whole by what main sends', () => {
    const live = createLiveNamePaths(PATHS)
    live.set({ integration: ['eth', 'orivon'], engine: [], other: 'integration' })
    expect(live.current()).toEqual({ integration: ['eth', 'orivon'], engine: [], other: 'integration' })
  })

  it('keep the paths they had when a message is not what main sends, and say so once for each', () => {
    const log = vi.fn()
    const live = createLiveNamePaths(PATHS, log)
    const bad: unknown[] = [undefined, null, 'orv', { integration: 'orv', engine: [], other: 'engine' }, { integration: ['orv'], engine: [3], other: 'engine' }, { integration: ['not a label'], engine: [], other: 'engine' }, { integration: [], engine: [], other: 'both' }, { integration: [], engine: [] }, { integration: Array.from({ length: MAX_NAME_PATH_DOMAINS + 1 }, (_, index) => `d${String(index)}`), engine: [], other: 'engine' }]
    for (const message of bad) live.set(message)
    expect(live.current()).toEqual(PATHS)
    expect(log).toHaveBeenCalledTimes(bad.length)
  })

  it('hold a copy: what a caller changes in what it was given or read changes nothing', () => {
    const given = { integration: ['orv'], engine: [] as string[], other: 'engine' as const }
    const live = createLiveNamePaths(given)
    given.integration.push('com')
    expect(live.current().integration).toEqual(['orv'])
    expect(Object.isFrozen(live.current())).toBe(true)
  })
})

const running: RunningHost[] = []
afterEach(() => { for (const host of running.splice(0)) host.server.close() })

function deps (): HostDeps {
  return {
    fetch: async () => await Promise.reject(new Error('no fetch in this test')),
    routedFetch: () => async () => await Promise.reject(new Error('no routed fetch in this test')),
    resolveHost: async () => await Promise.reject(new Error('no name is resolved in this test')),
    post: () => {},
    startLightClient: () => { throw new Error('no light client in this test') },
    fixturesAllowed: true,
    directFetch: async () => await Promise.reject(new Error('no direct fetch in this test')),
    ccipFetch: async () => await Promise.reject(new Error('no CCIP fetch in this test')),
    recordFetch: async () => await Promise.reject(new Error('no record fetch in this test'))
  }
}

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, lightClient: undefined, gateways: ['https://a.gateway'], unproxiedGateways: [], ccipDirect: false, ipnsNameServices: [], dnsOverHttps: ['https://dns.example/q'], ipnsSequences: {}, swarmEndpoints: [], swarmFeedIndexes: {}, ...overrides }
}

describe('the verifier host and the name paths', () => {
  it('starts with the paths of its config and is told the next ones by the name-paths message', async () => {
    const host = await startHost(config({ namePaths: PATHS }), deps())
    running.push(host)
    expect(host.readNamePaths()).toEqual(PATHS)
    host.namePaths({ integration: ['eth', 'orivon', 'sol'], engine: ['com'], other: 'integration' })
    expect(host.readNamePaths()).toEqual({ integration: ['eth', 'orivon', 'sol'], engine: ['com'], other: 'integration' })
  })

  it('has the engine path for every name until it is told', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(host.readNamePaths()).toEqual({ integration: [], engine: [], other: 'engine' })
  })
})
