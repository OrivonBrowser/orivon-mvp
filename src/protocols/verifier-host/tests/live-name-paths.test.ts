import { afterEach, describe, expect, it, vi } from 'vitest'
import { NAME_ROUTER } from '../../name-router.js'
import { createLiveNamePaths } from '../live-name-paths.js'
import { MAX_NAME_PATH_DOMAINS } from '../protocol.js'
import type { HostConfig } from '../protocol.js'
import { startHost } from '../service.js'
import type { HostDeps, RunningHost } from '../service.js'

const PATHS = { integration: ['orivon', 'orv'], engine: ['com'], other: 'engine', found: ['tunnelled'] } as const

describe('the live paths the host keeps', () => {
  it('start as the config gave them, and as the engine path for every name when it gave none', () => {
    expect(createLiveNamePaths(PATHS).current()).toEqual(PATHS)
    expect(createLiveNamePaths(undefined).current()).toEqual({ integration: [], engine: [], other: 'engine', found: [] })
  })

  it('are replaced whole by what main sends', () => {
    const live = createLiveNamePaths(PATHS)
    live.set({ integration: ['eth', 'orivon'], engine: [], other: 'integration', found: ['alt', 'tunnelled'] })
    expect(live.current()).toEqual({ integration: ['eth', 'orivon'], engine: [], other: 'integration', found: ['alt', 'tunnelled'] })
  })

  it('keep the paths they had when a message is not what main sends, and say so once for each', () => {
    const log = vi.fn()
    const live = createLiveNamePaths(PATHS, log)
    const bad: unknown[] = [undefined, null, 'orv', { integration: 'orv', engine: [], other: 'engine', found: [] }, { integration: ['orv'], engine: [3], other: 'engine', found: [] }, { integration: ['not a label'], engine: [], other: 'engine', found: [] }, { integration: [], engine: [], other: 'both', found: [] }, { integration: [], engine: [] }, { integration: Array.from({ length: MAX_NAME_PATH_DOMAINS + 1 }, (_, index) => `d${String(index)}`), engine: [], other: 'engine', found: [] },
      // The found domains are part of what main sends: paths without them, with a list that is none, or with a name that is no label, are not taken, so the ones held stay.
      { integration: ['orv'], engine: [], other: 'engine' }, { integration: ['orv'], engine: [], other: 'engine', found: 'tunnelled' }, { integration: ['orv'], engine: [], other: 'engine', found: ['a.b'] }, { integration: ['orv'], engine: [], other: 'engine', found: ['tunnelled', 5] }]
    for (const message of bad) live.set(message)
    expect(live.current()).toEqual(PATHS)
    expect(log).toHaveBeenCalledTimes(bad.length)
  })

  it('hold a copy: what a caller changes in what it was given or read changes nothing', () => {
    const given = { integration: ['orv'], engine: [] as string[], other: 'engine' as const, found: ['tunnelled'] }
    const live = createLiveNamePaths(given)
    given.integration.push('com')
    given.found.push('alt')
    expect(live.current().integration).toEqual(['orv'])
    expect(live.current().found).toEqual(['tunnelled'])
    expect(Object.isFrozen(live.current())).toBe(true)
  })
})

const running: RunningHost[] = []
afterEach(() => {
  for (const host of running.splice(0)) host.server.close()
  NAME_ROUTER.setPaths({ integration: [], engine: [], other: 'engine' })
})

function deps (): HostDeps {
  return {
    fetch: async () => await Promise.reject(new Error('no fetch in this test')),
    routedFetch: () => async () => await Promise.reject(new Error('no routed fetch in this test')),
    resolveHost: async () => await Promise.reject(new Error('no name is resolved in this test')),
    post: () => {},
    fixturesAllowed: true,
    directFetch: async () => await Promise.reject(new Error('no direct fetch in this test')),
    ccipFetch: async () => await Promise.reject(new Error('no CCIP fetch in this test')),
    recordFetch: async () => await Promise.reject(new Error('no record fetch in this test'))
  }
}

function config (overrides: Partial<HostConfig> = {}): HostConfig {
  return { port: 0, ccipDirect: false, dnsOverHttps: ['https://dns.example/q'], ...overrides }
}

describe('the verifier host and the name paths', () => {
  it('starts with the paths of its config and is told the next ones by the name-paths message', async () => {
    const host = await startHost(config({ namePaths: PATHS }), deps())
    running.push(host)
    expect(host.readNamePaths()).toEqual(PATHS)
    host.namePaths({ integration: ['eth', 'orivon', 'sol'], engine: ['com'], other: 'integration', found: [] })
    expect(host.readNamePaths()).toEqual({ integration: ['eth', 'orivon', 'sol'], engine: ['com'], other: 'integration', found: [] })
  })

  it('holds the domains found for a proxy in the name router every reader of the host asks, from its config and from each message, and drops them when told of none', async () => {
    const host = await startHost(config({ namePaths: PATHS }), deps())
    running.push(host)
    expect(NAME_ROUTER.foundDomainOf('shop.tunnelled')).toBe('.tunnelled')
    expect(NAME_ROUTER.foundDomainOf('shop.example')).toBeUndefined()
    host.namePaths({ integration: ['orivon'], engine: [], other: 'engine', found: ['alt'] })
    expect(NAME_ROUTER.foundDomainOf('shop.tunnelled')).toBeUndefined()
    expect(NAME_ROUTER.foundDomainOf('a.shop.ALT.')).toBe('.alt')
    host.namePaths({ integration: ['orivon'], engine: [], other: 'engine', found: [] })
    expect(NAME_ROUTER.foundDomainOf('shop.alt')).toBeUndefined()
  })

  it('has the engine path for every name until it is told', async () => {
    const host = await startHost(config(), deps())
    running.push(host)
    expect(host.readNamePaths()).toEqual({ integration: [], engine: [], other: 'engine', found: [] })
  })
})

describe('the forms of names in the paths main sends', () => {
  const form = { namespace: '.example', sign: '@', places: ['between'], row: 'https://a.example#names', by: 'Names' }
  const paths = { integration: ['example'], engine: [], other: 'engine', found: [] }

  it('holds them, and holds none when the message has none', () => {
    const live = createLiveNamePaths(undefined)
    live.set({ ...paths, forms: [form] })
    expect(live.current().forms).toEqual([form])
    live.set(paths)
    expect(live.current().forms).toBeUndefined()
  })

  it.each([
    ['no list', 'x'],
    ['a form that is no object', [1]],
    ['a namespace with no dot', [{ ...form, namespace: 'example' }]],
    ['a namespace of two labels', [{ ...form, namespace: '.a.b' }]],
    ['a sign that is a letter', [{ ...form, sign: 'a' }]],
    ['a place that is none', [{ ...form, places: ['around'] }]],
    ['places that stand for one host', [{ ...form, places: ['before', 'after'] }]],
    ['no row', [{ ...form, row: '' }]],
    ['no publisher name', [{ ...form, by: 7 }]]
  ])('keeps what it held when sent %s', (_name, forms) => {
    const live = createLiveNamePaths({ ...paths, forms: [form] })
    live.set({ ...paths, forms })
    expect(live.current().forms).toEqual([form])
  })
})
