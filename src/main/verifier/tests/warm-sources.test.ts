import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterEach, expect, it } from 'vitest'
import { addLocalNode, resetLocalNodes } from '../local-nodes.js'
import type { PageNode } from '../page-node.js'
import { startNode } from '../warm-sources.js'

afterEach(() => { resetLocalNodes() })

it('connects to a node\'s port once the node\'s page holds it, and not while it has yet to take it or cannot: another program may be the one that answers', async () => {
  let connections = 0
  const server = createServer((socket) => { connections += 1; socket.destroy() })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  let state: 'starting' | 'failed' | 'ready' = 'starting'
  const node = { state: () => ({ state }), endpoint: () => `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, refresh: () => false } as unknown as PageNode
  addLocalNode({ name: 'A node', node, row: 'row' })

  startNode('row')
  state = 'failed'
  startNode('row')
  await new Promise((resolve) => { setTimeout(resolve, 100) })
  expect(connections).toBe(0)
  state = 'ready'
  startNode('row')
  await expect.poll(() => connections).toBe(1)
  server.close()
})
