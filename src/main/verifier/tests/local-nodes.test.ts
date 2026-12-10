import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { addLocalNode, configureLocalNodes, followLocalNodes, lentEndpointNames, lentEndpointRows, localNodeChoicesFlipped, localNodeInputs, localNodes, refreshLocalNodes, resetLocalNodes } from '../local-nodes.js'
import { createPageNode, declaredNodeOf } from '../page-node.js'
import type { EthTestSeam } from '../test-seam.js'

afterEach(() => { resetLocalNodes() })

const ROW = { id: 'a#n@x', key: 'NODE_0_1', type: 'network-node', state: 'on', order: 1, name: 'A node', principal: 'p', declaration: { type: 'network-node', capabilities: { net: { tcp: { listen: { local: ['24242'] } } } } } } as unknown as IntegrationEntry
const nodeOf = (): ReturnType<typeof createPageNode> => createPageNode({ node: () => declaredNodeOf(localNodeInputs.entries(), 'NODE_0_1'), missing: 'not installed', holder: (principal, port) => localNodeInputs.holder(principal, port) })
const SEAM = { fixtures: {}, dnsOverHttps: undefined } as EthTestSeam

describe('the list of local nodes', () => {
  it('follows the nodes known now and each one added later, and a follower removed hears no more', () => {
    const first = nodeOf()
    addLocalNode({ name: 'first', node: first })
    const heard: string[] = []
    const stop = followLocalNodes((name) => { heard.push(name) })
    addLocalNode({ name: 'second', node: nodeOf() })
    stop()
    addLocalNode({ name: 'third', node: nodeOf() })
    expect(heard).toEqual(['first', 'second'])
    expect([...localNodes.keys()]).toEqual(['first', 'second', 'third'])
  })

  it('reads every node again when the rows or the port holders it is given change, and says whether any answer changed', () => {
    const node = nodeOf()
    addLocalNode({ name: 'a', node })
    expect(node.state()).toEqual({ state: 'off', reason: 'not installed' })
    const heard = vi.fn()
    node.onChange(heard)
    configureLocalNodes({ entries: () => [ROW] })
    expect(node.state()).toEqual({ state: 'ready', peers: 0 })
    expect(heard).toHaveBeenCalledTimes(1)
    expect(refreshLocalNodes()).toBe(false)
    configureLocalNodes({ holder: () => 'nobody' })
    expect(node.state()).toEqual({ state: 'starting' })
    expect(localNodeInputs.entries()).toEqual([ROW])
  })

  it('asks every node that keeps a choice whether it flipped, and answers once for a flip of any', () => {
    let flipped = false
    addLocalNode({ name: 'a', node: nodeOf(), choiceFlipped: () => flipped })
    addLocalNode({ name: 'b', node: nodeOf() })
    expect(localNodeChoicesFlipped()).toBe(false)
    flipped = true
    expect(localNodeChoicesFlipped()).toBe(true)
  })

  it('gives the popover a row for each node that has one, with where it listens, and none where the build runs no node', () => {
    configureLocalNodes({ entries: () => [ROW] })
    addLocalNode({ name: 'a', node: nodeOf(), endpointRow: 'A node, on this computer', endpointName: "Orivon's A node" })
    addLocalNode({ name: 'b', node: nodeOf() })
    expect(lentEndpointRows(undefined)).toEqual([{ label: 'A node, on this computer', urls: ['http://127.0.0.1:24242'] }])
    expect(lentEndpointRows(SEAM)).toEqual([{ label: 'A node, on this computer', urls: [] }])
    expect(lentEndpointNames()).toEqual({ 'http://127.0.0.1:24242': "Orivon's A node" })
  })

  it('tells the followers of a node once, however often the same node is added', () => {
    const node = nodeOf()
    const heard = vi.fn()
    followLocalNodes(heard)
    addLocalNode({ name: 'a', node })
    addLocalNode({ name: 'a', node })
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('replaces a node added again under the same name', () => {
    const one = nodeOf()
    const two = nodeOf()
    addLocalNode({ name: 'a', node: one })
    addLocalNode({ name: 'a', node: two })
    expect(localNodes.get('a')).toBe(two)
  })
})
