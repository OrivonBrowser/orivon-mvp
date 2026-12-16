import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { addLocalNode, configureLocalNodes, followLocalNodes, lentEndpointNames, lentEndpointRows, localNodeChoicesFlipped, localNodeEndpoint, localNodeInputs, localNodeStandsIn, eachLocalNode, refreshLocalNodes, resetLocalNodes } from '../local-nodes.js'
import { createPageNode, declaredNodeOf, NOWHERE } from '../page-node.js'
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
    expect(eachLocalNode()).toHaveLength(3)
    expect(eachLocalNode()[0]).toBe(first)
    expect(localNodeEndpoint('fourth'), 'a name no node is known under').toBe(NOWHERE)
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
    expect(lentEndpointNames(undefined)).toEqual({ 'http://127.0.0.1:24242': "Orivon's A node" })
    expect(lentEndpointNames(SEAM)).toEqual({})
  })

  it('says whether a test build stands a server in for any node known now, and nothing more of the stand-in', () => {
    expect(localNodeStandsIn(), 'no node is known').toBe(false)
    addLocalNode({ name: 'a', node: nodeOf() })
    expect(localNodeStandsIn(), 'a node with none').toBe(false)
    let named = false
    addLocalNode({ name: 'b', node: createPageNode({ node: () => undefined, missing: 'not installed', standIn: () => named ? { endpoint: 'http://127.0.0.1:5555' } : undefined }) })
    expect(localNodeStandsIn(), 'a stand-in not named yet').toBe(false)
    named = true
    expect(localNodeStandsIn(), 'one of the nodes has a stand-in').toBe(true)
    resetLocalNodes()
    expect(localNodeStandsIn(), 'forgotten with the nodes').toBe(false)
  })

  it('tells the followers of a node once, however often the same node is added', () => {
    const node = nodeOf()
    const heard = vi.fn()
    followLocalNodes(heard)
    addLocalNode({ name: 'a', node })
    addLocalNode({ name: 'a', node })
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('replaces a node added again under the same name, and moves its followers to the new one', () => {
    const one = nodeOf()
    const two = nodeOf()
    const followed: string[] = []
    const stopped: string[] = []
    followLocalNodes((name, node) => {
      followed.push(`${name}:${node === one ? 'one' : 'two'}`)
      return () => { stopped.push(`${name}:${node === one ? 'one' : 'two'}`) }
    })
    addLocalNode({ name: 'a', node: one })
    addLocalNode({ name: 'a', node: one })
    addLocalNode({ name: 'a', node: two })
    expect(eachLocalNode()).toHaveLength(1)
    expect(eachLocalNode()[0]).toBe(two)
    expect(followed).toEqual(['a:one', 'a:two'])
    expect(stopped).toEqual(['a:one'])
  })

  it('stops what a follower holds for each node when the follower is removed', () => {
    const stopped: string[] = []
    addLocalNode({ name: 'a', node: nodeOf() })
    const remove = followLocalNodes((name) => () => { stopped.push(name) })
    addLocalNode({ name: 'b', node: nodeOf() })
    remove()
    expect(stopped.sort()).toEqual(['a', 'b'])
    addLocalNode({ name: 'c', node: nodeOf() })
    expect(stopped).toHaveLength(2)
  })
})
