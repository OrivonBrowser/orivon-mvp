import { describe, expect, it, vi } from 'vitest'
import { NameRouter } from '../../../protocols/name-router.js'
import type { ToHost } from '../../../protocols/verifier-host/protocol.js'
import { followNamePaths, namePathsOf } from '../name-paths.js'

const integration = (id: string) => ({ kind: 'integration', id, state: 'on' }) as const
const engine = { kind: 'engine', id: 'engine', state: 'on' } as const

describe('the paths the verifier host is told', () => {
  it('are the router\'s three sets', () => {
    const router = new NameRouter()
    router.setGroups([{ key: '.orv', rows: [integration('a')] }, { key: '.com', rows: [engine] }, { key: '*', rows: [integration('x'), engine] }])
    expect(namePathsOf(router)).toEqual({ integration: ['orivon', 'orv'], engine: ['com'], other: 'integration' })
  })

  it('are sent at each change of the router, in the shape the host reads, and at no other time', () => {
    const router = new NameRouter()
    const sent: ToHost[] = []
    const stop = followNamePaths(router, (message) => { sent.push(message) })
    expect(sent, 'nothing is sent before a change: a host started later is given the paths in its config').toEqual([])
    router.setGroups([{ key: '.orv', rows: [integration('a')] }])
    router.setGroups([{ key: '.orv', rows: [integration('b')] }])
    expect(sent).toEqual([{ type: 'name-paths', paths: { integration: ['orivon', 'orv'], engine: [], other: 'engine' } }])
    router.setGroups([])
    expect(sent).toHaveLength(2)
    expect(sent[1]).toEqual({ type: 'name-paths', paths: { integration: ['orivon'], engine: [], other: 'engine' } })
    stop()
    router.setGroups([{ key: '.sol', rows: [integration('c')] }])
    expect(sent).toHaveLength(2)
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
