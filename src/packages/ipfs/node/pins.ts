// The node build this package runs, as the build pins it: the CID it was fetched by, what it can do, and the size and hash of each file. The page checks every file
// it loads against these, and the packet carries the files.
import manifest from '../../../../resources/ipfs-node/ipfs-node.json'
import type { PinnedFile } from '../../../protocols/local-node/protocol.js'

export interface NodePins {
  readonly cid: string
  readonly name: string
  readonly features: readonly string[]
  readonly files: readonly PinnedFile[]
}

export const NODE_PINS: NodePins = manifest
