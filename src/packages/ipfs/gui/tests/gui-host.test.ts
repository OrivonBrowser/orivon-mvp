import { describe, expect, it } from 'vitest'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import { ipfsManifest } from '../../manifest.js'
import { IPFS_NODE_DECLARATION, IPFS_NODE_DECLARATION_ID, NODE_USES_PINNING } from '../../node/declaration.js'
import { PINNING_CODE } from '../../pinning/declaration.js'

describe('the node\'s session draws the package\'s page', () => {
  it('is the declaration the manifest names, and it uses the code the page calls with its grants and nothing else of it', () => {
    expect(NODE_USES_PINNING).toBe(PINNING_CODE)
    expect(IPFS_NODE_DECLARATION.uses).toEqual([{ code: PINNING_CODE, why: expect.stringContaining('pinning service') as string }])
    const read = parseManifest(JSON.parse(ipfsManifest(['gui.js'])) as Record<string, unknown>)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.manifest.package?.guiHost).toBe(IPFS_NODE_DECLARATION_ID)
    expect(read.manifest.package?.gui).toBe('gui.html')
  })
})
