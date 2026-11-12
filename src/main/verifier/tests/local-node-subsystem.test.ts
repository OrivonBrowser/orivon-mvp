import { describe, expect, it } from 'vitest'
import { IPFS_NODE_IDENTITY } from '../../../protocols/ipfs-node/protocol.js'
import type { LocalNodeManifest } from '../local-node-artifact.js'
import { createLocalNodeSubsystem } from '../local-node-subsystem.js'

const MANIFEST: LocalNodeManifest = { name: 'ipfs-node', version: '0', files: [] } as unknown as LocalNodeManifest

describe('a local node subsystem with a stand-in', () => {
  it('is ready at the stand-in\'s endpoint at once, and starts nothing', async () => {
    const node = createLocalNodeSubsystem({ kind: IPFS_NODE_IDENTITY, manifest: MANIFEST, standIn: () => ({ endpoint: 'http://127.0.0.1:9999' }) })
    expect(await node.ensure()).toMatchObject({ state: 'ready' })
    expect(node.state()).toMatchObject({ state: 'ready' })
    expect(node.endpoint()).toBe('http://127.0.0.1:9999')
  })

  it('is the ordinary node while the stand-in is absent: off until something asks, at its own port', () => {
    const node = createLocalNodeSubsystem({ kind: IPFS_NODE_IDENTITY, manifest: MANIFEST, standIn: () => undefined })
    expect(node.state()).toEqual({ state: 'off' })
    expect(node.endpoint()).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/)
  })

  describe('that starts', () => {
    const started = (starts: boolean): { node: ReturnType<typeof createLocalNodeSubsystem>, reads: () => number } => {
      let reads = 0
      const node = createLocalNodeSubsystem({ kind: IPFS_NODE_IDENTITY, manifest: MANIFEST, standIn: () => ({ endpoint: 'http://127.0.0.1:9999', ...(starts && { starts: true as const }) }), options: () => { reads += 1; return {} } })
      return { node, reads: () => reads }
    }

    it('reads the options of a start once for an ask, and again at each restart and each recycle, as the node it stands for does', async () => {
      const { node, reads } = started(true)
      await node.ensure()
      await node.ensure()
      expect(reads()).toBe(1)
      await node.restart()
      expect(reads()).toBe(2)
      node.recycle()
      expect(reads()).toBe(3)
    })

    it('reads nothing when the stand-in is not given to start, as before', async () => {
      const { node, reads } = started(false)
      await node.ensure()
      await node.restart()
      node.recycle()
      expect(reads()).toBe(0)
    })
  })
})
