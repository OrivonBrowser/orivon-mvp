import { describe, expect, it } from 'vitest'
import { parseManifest } from '../../../../loader/manifest/manifest.js'
import { SWARM_GUI, SWARM_NODE_DECLARATION, SWARM_NODE_ID, SWARM_CHAIN_CODE, swarmManifest } from '../../integration/declaration.js'
import { packet } from '../../packet.js'
import { SWARM_GUI_SCRIPT_PATH } from '../paths.js'

describe('the node\'s session draws the package\'s page', () => {
  it('is the declaration the manifest names, which uses the chain\'s code and nothing of the Swarm codes the page itself provides', () => {
    expect(SWARM_NODE_DECLARATION.uses?.map((use) => use.code)).toEqual([SWARM_CHAIN_CODE])
    const read = parseManifest(JSON.parse(swarmManifest(['gui.js', SWARM_GUI])) as Record<string, unknown>)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.manifest.package?.guiHost).toBe(SWARM_NODE_ID)
    expect(read.manifest.package?.gui).toBe(SWARM_GUI)
  })

  it('names a declaration that runs a page of its own, which is not a dashboard nor an AI agent', () => {
    expect(SWARM_NODE_DECLARATION.type).toBe('network-node')
    expect(SWARM_NODE_DECLARATION.hosting).toBe('page')
    expect(SWARM_NODE_DECLARATION.entry).toBeDefined()
  })

  it('is bundled with its script, from the source the build reads, beside the node\'s and the reader\'s', () => {
    expect(packet.scripts[SWARM_GUI_SCRIPT_PATH]).toBe('src/packages/swarm/gui/gui.ts')
    expect(Object.keys(packet.scripts).sort()).toEqual(['/gui.js', '/node.js', '/reader.js'])
  })

  it('asks the person for no grant of its own: the page calls no code and holds no secret', () => {
    expect(SWARM_NODE_DECLARATION.capabilities?.secrets).toEqual({})
  })
})
