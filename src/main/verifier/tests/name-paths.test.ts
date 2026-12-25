import { describe, expect, it, vi } from 'vitest'
import type { FoundDomain } from '../../../protocols/found-domains.js'
import { NameRouter } from '../../../protocols/name-router.js'
import { LOCAL_NETWORK_TOP_LEVELS } from '../../../protocols/reserved-names.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import { followNamePaths, namePathsOf } from '../name-paths.js'

const integration = (id: string) => ({ kind: 'integration', id, state: 'on' }) as const
const engine = { kind: 'engine', id: 'engine', state: 'on' } as const

const record = (domain: string, state: 'on' | 'off' = 'on'): FoundDomain => ({ domain, carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state })

/** A record of found domains the test changes, as `FoundDomainsService` is: the list first, then every listener. */
function recordOf (initial: readonly FoundDomain[] = []) {
  let list = initial
  const listeners = new Set<() => void>()
  return {
    list: () => list,
    onChange: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    set: (next: readonly FoundDomain[]) => { list = next; for (const listener of [...listeners]) listener() }
  }
}

describe('the paths the verifier host is told', () => {
  it('are the router\'s three sets, and no found domain when no record is given', () => {
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [integration('a')] }, { key: '.com', rows: [engine] }, { key: '*', rows: [integration('x'), engine] }])
    expect(namePathsOf(router)).toEqual({ integration: ['orivon', 'orv'], engine: ['com', ...LOCAL_NETWORK_TOP_LEVELS].sort(), other: 'integration', found: [] })
  })

  it('name every domain of the record, on or off, without its dot', () => {
    const router = new NameRouter()
    expect(namePathsOf(router, recordOf([record('.tunnelled'), record('.alt', 'off')])).found).toEqual(['tunnelled', 'alt'])
  })

  it('are sent at each change of the router, in the shape the host reads, and at no other time', () => {
    const router = new NameRouter()
    const sent: ToHost[] = []
    const stop = followNamePaths(router, (message) => { sent.push(message) })
    expect(sent, 'nothing is sent before a change: a host started later is given the paths in its config').toEqual([])
    router.setGroups([{ key: '.orv', rows: [integration('a')] }])
    router.setGroups([{ key: '.orv', rows: [integration('b')] }])
    expect(sent).toEqual([{ type: 'name-paths', paths: { integration: ['orivon', 'orv'], engine: [], other: 'engine', found: [] } }])
    router.setGroups([])
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual({ type: 'name-paths', paths: { integration: ['orivon'], engine: [], other: 'engine', found: [] } })
    stop()
    router.setGroups([{ key: '.sol', rows: [integration('c')] }])
    expect(sent).toHaveLength(2)
  })

  it('are sent again at each change of the record of found domains, with the router as it stands, and once when both moved together', () => {
    const router = new NameRouter()
    const found = recordOf()
    const sent: ToHost[] = []
    // The router feeds from the record and was listening first, as it is in the browser: the host is told once, with the domain in both.
    found.onChange(() => { router.setGroups([{ key: '.tunnelled', rows: [engine] }]) })
    const stop = followNamePaths(router, (message) => { sent.push(message) }, found)
    found.set([record('.tunnelled')])
    const paths = (sent.at(-1) as Extract<ToHost, { type: 'name-paths' }>).paths
    expect(paths.found).toEqual(['tunnelled'])
    expect(sent.filter((message) => message.type === 'name-paths')).toHaveLength(1)
    // A record that moves nothing the router shows (a domain added whose group the registry already names) is still a change of what the host holds.
    found.set([record('.tunnelled'), record('.alt')])
    expect((sent.at(-1) as Extract<ToHost, { type: 'name-paths' }>).paths.found).toEqual(['tunnelled', 'alt'])
    expect(sent).toHaveLength(2)
    found.set([])
    expect((sent.at(-1) as Extract<ToHost, { type: 'name-paths' }>).paths.found).toEqual([])
    stop()
    found.set([record('.tunnelled')])
    expect(sent).toHaveLength(3)
  })

  it('say nothing when a change leaves the paths as they were last sent', () => {
    const router = new NameRouter()
    const found = recordOf()
    const send = vi.fn()
    followNamePaths(router, send, found)
    found.set([record('.tunnelled')])
    found.set([record('.tunnelled')])
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('are a copy: a message already sent is not changed by the next change', () => {
    const router = new NameRouter()
    const send = vi.fn()
    followNamePaths(router, send)
    router.setGroups([{ key: '.orv', rows: [integration('a')] }])
    const first = send.mock.calls[0]?.[0] as Extract<ToHost, { type: 'name-paths' }>
    router.setGroups([{ key: '.orv', rows: [integration('a')] }, { key: '.sol', rows: [integration('c')] }])
    expect(first.paths.integration).toEqual(['orivon', 'orv'])
  })
})
