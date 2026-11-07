import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPFS_NODE_IDENTITY } from '../../../protocols/ipfs-node/protocol.js'
import type { LocalNodeManifest } from '../local-node-artifact.js'

const made = vi.hoisted(() => ({ controllers: [] as Array<{ hold: ReturnType<typeof vi.fn>, held: ReturnType<typeof vi.fn>, recycle: ReturnType<typeof vi.fn>, verifierIdle: ReturnType<typeof vi.fn> }> }))

vi.mock('../local-node-launch.js', () => ({
  createLocalNodeController: () => {
    const controller = { hold: vi.fn(), held: vi.fn(() => false), recycle: vi.fn(), verifierIdle: vi.fn() }
    made.controllers.push(controller)
    return controller
  }
}))

const { createLocalNodeSubsystem } = await import('../local-node-subsystem.js')

const MANIFEST: LocalNodeManifest = { name: 'ipfs-node', version: '0', files: [] } as unknown as LocalNodeManifest

beforeEach(() => { made.controllers.length = 0 })

describe('holding a node', () => {
  it('hands the hold, the recycle and the host\'s sleep to the node\'s controller', () => {
    const node = createLocalNodeSubsystem({ kind: IPFS_NODE_IDENTITY, manifest: MANIFEST })
    node.hold(true)
    node.recycle()
    node.verifierIdle()
    expect(made.controllers).toHaveLength(1)
    expect(made.controllers[0]?.hold).toHaveBeenCalledWith(true)
    expect(made.controllers[0]?.recycle).toHaveBeenCalledTimes(1)
    expect(made.controllers[0]?.verifierIdle).toHaveBeenCalledTimes(1)
  })

  it('makes no controller to release a hold nothing made, or to stop a node that never ran', () => {
    const node = createLocalNodeSubsystem({ kind: IPFS_NODE_IDENTITY, manifest: MANIFEST })
    node.hold(false)
    node.recycle()
    expect(node.held()).toBe(false)
    expect(made.controllers).toEqual([])
  })

  it('holds nothing in a test build that serves the node from a stand-in, which has no process to keep', () => {
    const node = createLocalNodeSubsystem({ kind: IPFS_NODE_IDENTITY, manifest: MANIFEST, standIn: () => ({ endpoint: 'http://127.0.0.1:9999' }) })
    node.hold(true)
    expect(node.held()).toBe(false)
    expect(made.controllers).toEqual([])
  })
})
