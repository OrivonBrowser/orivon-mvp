import { describe, expect, it, vi } from 'vitest'
import type { PageNode } from '../page-node.js'
import { followNode } from '../follow-node.js'

// What follows a local node: the shell is told of each change, and the host sleeps when the endpoint moves.

type State = ReturnType<PageNode['state']>

function fakeNode (initial: State): { node: PageNode, set: (state: State) => void, changed: () => void, moved: () => void } {
  let state = initial
  const onChange = new Set<() => void>()
  const onEndpoint = new Set<() => void>()
  const node = {
    state: () => state,
    onChange: (listener: () => void) => { onChange.add(listener); return () => { onChange.delete(listener) } },
    onEndpointChange: (listener: () => void) => { onEndpoint.add(listener); return () => { onEndpoint.delete(listener) } }
  } as unknown as PageNode
  return { node, set: (next) => { state = next }, changed: () => { for (const listener of onChange) listener() }, moved: () => { for (const listener of onEndpoint) listener() } }
}

describe('followNode', () => {
  it('lets the shell know on every change, and leaves the host awake', () => {
    const swarm = fakeNode({ state: 'off' })
    const host = { idle: vi.fn() }
    const changed = vi.fn()
    followNode(swarm.node, host, changed)
    swarm.set({ state: 'failed', reason: 'port taken' })
    swarm.changed()
    expect(changed).toHaveBeenCalledTimes(1)
    expect(host.idle).not.toHaveBeenCalled()
  })

  it('puts the host to sleep when a node\'s endpoint moves', () => {
    const ipfs = fakeNode({ state: 'off' })
    const host = { idle: vi.fn() }
    const changed = vi.fn()
    followNode(ipfs.node, host, changed)
    ipfs.moved()
    expect(host.idle).toHaveBeenCalledTimes(1)
    expect(changed).not.toHaveBeenCalled()
  })

  it('does nothing more for a node once the follow is stopped', () => {
    const swarm = fakeNode({ state: 'off' })
    const host = { idle: vi.fn() }
    const changed = vi.fn()
    const stop = followNode(swarm.node, host, changed)
    stop()
    swarm.changed()
    swarm.moved()
    expect(changed).not.toHaveBeenCalled()
    expect(host.idle).not.toHaveBeenCalled()
  })
})
