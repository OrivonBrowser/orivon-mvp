import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { listedFiles } from '../../../../main/shipped-bundle/listed-files.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { assemblePacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { packet } from '../../packet.js'
import { SWARM_API_PORT, SWARM_ICON, SWARM_NODE_DECLARATION, SWARM_NODE_ENTRY, SWARM_NODE_SCRIPT_PATH, SWARM_PROTOCOL_DECLARATION, swarmManifest } from '../declaration.js'
import { SWARM_PACKET } from '../../listing.js'
import { SWARM_NODE_PAGE } from '../pages.js'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The bundle with stand-ins for the node's files, so the declaration is read as the browser reads any site's. */
const stand = (): Map<string, Uint8Array> => {
  const pages: Record<string, string> = { [`/${SWARM_NODE_ENTRY}`]: SWARM_NODE_PAGE, [SWARM_NODE_SCRIPT_PATH]: '//', '/swarm-node.js': '//', '/swarm-node.core.wasm': '\0', [`/${SWARM_ICON}`]: '\0' }
  return new Map([...Object.entries(pages).map(([path, text]) => [path, encode(text)] as const), ['/.well-known/orivon.json', encode(swarmManifest(Object.keys(pages).map((path) => path.slice(1))))]])
}

describe('the Swarm package\'s declaration', () => {
  it('is read by the browser as a network node that runs in a page on this computer, with the sockets and the chain it asks for', async () => {
    const read = await listedFiles(originOf(SWARM_PACKET), stand())
    if (!read.ok) throw new Error(read.reason)
    expect(read.manifest.id).toBe('orivon.swarm')
    expect(read.manifest.integrations?.map((each) => each.id)).toEqual(['swarm-node', 'swarm'])
    expect(SWARM_NODE_DECLARATION).toMatchObject({ type: 'network-node', hosting: 'page', local: true, background: true, codes: ['SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3'] })
    expect(SWARM_NODE_DECLARATION.uses?.map((use) => use.code)).toEqual(['GNOSIS_NET_0_1'])
    expect(SWARM_NODE_DECLARATION.capabilities?.net?.tcp?.connect).toContain(`localhost:${String(SWARM_API_PORT)}`)
    expect(SWARM_NODE_DECLARATION.capabilities?.secrets).toEqual({})
  })

  it('is drawn with the Swarm icon, the file core carries as its mark, so the node\'s row shows a mark and not the letter tile', () => {
    expect(SWARM_NODE_DECLARATION.icon).toBe(SWARM_ICON)
    // The reader's row stands in the load order, which draws each row with its integration's picture: the reader names the same file.
    expect(SWARM_PROTOCOL_DECLARATION.icon).toBe(SWARM_ICON)
    expect(readFileSync(`src/packages/swarm/${SWARM_ICON}`).equals(readFileSync('src/renderer/assets/integrations/swarm.png'))).toBe(true)
  })

  it('is listed by the build after IPFS and before web3, so the node is installed at a profile\'s first start', async () => {
    const { PREINSTALLED_PACKETS } = await import('../../../preinstalled.js')
    const names = PREINSTALLED_PACKETS.map((each) => each.name)
    expect(names).toContain(SWARM_PACKET.name)
    expect(names.indexOf('ipfs')).toBeLessThan(names.indexOf(SWARM_PACKET.name))
    expect(names.indexOf(SWARM_PACKET.name)).toBeLessThan(names.indexOf('web3'))
  })

  it.skipIf(!existsSync('resources/swarm-node/swarm-node.core.wasm'))('assembles into a site whose manifest lists the node\'s pinned files, the page\'s script and its picture', async () => {
    const built = await assemblePacket(SWARM_PACKET, packet, { [SWARM_NODE_SCRIPT_PATH]: '// the page script, bundled by the build\n' })
    expect([...built.files.keys()].sort()).toEqual(['/.well-known/orivon.json', '/icon.png', '/node.html', '/node.js', '/reader.html', '/swarm-node.LICENSE.txt', '/swarm-node.core.wasm', '/swarm-node.core2.wasm', '/swarm-node.core3.wasm', '/swarm-node.core4.wasm', '/swarm-node.js'])
    expect(built.site.ids).toEqual(['swarm-node', 'swarm'])
  })
})
