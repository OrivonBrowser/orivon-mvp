// The blocks a partition of the fixture node keeps pinned: every block under a pinned root that the node holds. An import's CAR may leave these out, as a node that takes a folder in
// parts does, and what a partition keeps in all is counted from them.
import * as dagPb from '@ipld/dag-pb'
import { CID } from 'multiformats/cid'

/**
 * @param {Iterable<string>} roots the content ids pinned in the partition
 * @param {Map<string, Uint8Array>} blocks the blocks the node holds
 * @returns {Set<string>} the content ids of the pinned blocks the node holds
 */
export function pinnedBlocks (roots, blocks) {
  const have = new Set()
  for (const root of roots) {
    const walk = [root]
    for (const cid of walk) {
      if (have.has(cid) || !blocks.has(cid)) continue
      have.add(cid)
      if (CID.parse(cid).code === dagPb.code) for (const link of dagPb.decode(blocks.get(cid)).Links) walk.push(link.Hash.toString())
    }
  }
  return have
}
