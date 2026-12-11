import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkBind } from '../../../../broker/policy/bind.js'
import { askedConnectPattern } from '../../../../broker/policy/ask-connect.js'
import { checkConnect } from '../../../../broker/policy/connect.js'
import { listedFiles } from '../../../../main/shipped-bundle/listed-files.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { QUIET_PORTS } from '../../../../main/verifier/loopback-port.js'
import { assemblePacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { packet } from '../../packet.js'
import { BEE_DEFAULT_API_PORT, SWARM_API_PORT, SWARM_GUI, SWARM_ICON, SWARM_P2P_PORT, SWARM_UDP_PORTS, SWARM_NODE_DECLARATION, SWARM_NODE_ENTRY, SWARM_NODE_SCRIPT_PATH, SWARM_PROTOCOL_DECLARATION, SWARM_SUMMARY, swarmManifest } from '../declaration.js'
import { SWARM_PACKET } from '../../listing.js'
import { SWARM_GUI_PAGE } from '../../gui/page.js'
import { SWARM_NODE_PAGE } from '../pages.js'

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)

/** The bundle with stand-ins for the node's files, so the declaration is read as the browser reads any site's. */
const stand = (): Map<string, Uint8Array> => {
  const pages: Record<string, string> = { [`/${SWARM_NODE_ENTRY}`]: SWARM_NODE_PAGE, [SWARM_NODE_SCRIPT_PATH]: '//', '/swarm-node.js': '//', '/swarm-node.core.wasm': '\0', [`/${SWARM_ICON}`]: '\0', [`/${SWARM_GUI}`]: SWARM_GUI_PAGE }
  return new Map([...Object.entries(pages).map(([path, text]) => [path, encode(text)] as const), ['/.well-known/orivon.json', encode(swarmManifest(Object.keys(pages).map((path) => path.slice(1))))]])
}

describe('the Swarm package\'s declaration', () => {
  it('is read by the browser as a network node that runs in a page on this computer, with the sockets and the chain it asks for', async () => {
    const read = await listedFiles(originOf(SWARM_PACKET), stand())
    if (!read.ok) throw new Error(read.reason)
    expect(read.manifest.id).toBe('orivon.swarm')
    expect(read.manifest.integrations?.map((each) => each.id)).toEqual(['swarm-node', 'swarm'])
    // The card of the package on the shelf is drawn from this block alone, and the page it names is a file the manifest lists, drawn in the session of the node's declaration.
    expect(read.manifest.package).toEqual({ summary: SWARM_SUMMARY, gui: SWARM_GUI, guiHost: 'swarm-node' })
    expect(read.manifest.assets).toContain(SWARM_GUI)
    expect(SWARM_NODE_DECLARATION).toMatchObject({ type: 'network-node', hosting: 'page', local: true, background: true, codes: ['SWARM_0_1', 'SWARM_0_2', 'SWARM_0_3', 'SWARM_0_4'] })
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
    expect([...built.files.keys()].sort()).toEqual(['/.well-known/orivon.json', '/gui.html', '/icon.png', '/node.html', '/node.js', '/reader.html', '/swarm-node.LICENSE.txt', '/swarm-node.core.wasm', '/swarm-node.core2.wasm', '/swarm-node.core3.wasm', '/swarm-node.core4.wasm', '/swarm-node.js'])
    expect(built.site.ids).toEqual(['swarm-node', 'swarm'])
  })
})

describe('the Swarm package\'s sockets', () => {
  const net = SWARM_NODE_DECLARATION.capabilities?.net

  it('asks to listen on loopback, on its API port and its peers\' port, and on no network port', () => {
    expect(net?.tcp?.listen).toEqual({ local: [`${String(SWARM_API_PORT)}-${String(SWARM_P2P_PORT)}`] })
    const local = net?.tcp?.listen?.local ?? []
    for (const port of [SWARM_API_PORT, SWARM_P2P_PORT]) expect(checkBind(local, port).allowed, String(port)).toBe(true)
    for (const port of [22, 80, 8080, SWARM_API_PORT - 1, SWARM_P2P_PORT + 1]) expect(checkBind(local, port).allowed, String(port)).toBe(false)
  })

  it('holds no port a Swarm node takes by default, so a Bee the person runs keeps its own', () => {
    // Bee's defaults: the API, the peers and, before Bee 2.0, the debug API.
    const beeDefaults = [1633, 1634, 1635]
    expect(BEE_DEFAULT_API_PORT).toBe(1633)
    for (const port of [SWARM_API_PORT, SWARM_P2P_PORT]) {
      expect(beeDefaults, String(port)).not.toContain(port)
      // Nor a port the first Bee of a cluster of local nodes takes (`1633 + 10000 * n`).
      expect(port % 10_000, String(port)).not.toBe(1633)
      expect(port % 10_000, String(port)).not.toBe(1634)
      // Nor one the browser draws at random for its own loopback servers at every start, nor one an operating system hands to an outgoing connection.
      expect(port, String(port)).toBeLessThan(QUIET_PORTS.first)
    }
    expect(SWARM_API_PORT).toBeLessThan(SWARM_P2P_PORT)
    const local = net?.tcp?.listen?.local ?? []
    for (const port of beeDefaults) expect(checkBind(local, port).allowed, String(port)).toBe(false)
  })

  it('dials its own node and a Bee at its default port on this computer, and no other port of it without asking', async () => {
    const connect = net?.tcp?.connect ?? []
    expect(connect).toEqual(['*:*', `localhost:${String(SWARM_API_PORT)}`, `localhost:${String(BEE_DEFAULT_API_PORT)}`])
    expect(net?.tcp?.askConnect).toBe(true)
    const noNames = async (): Promise<readonly string[]> => ['127.0.0.1']
    for (const port of [SWARM_API_PORT, BEE_DEFAULT_API_PORT]) {
      expect((await checkConnect(connect, 'localhost', port, noNames)).allowed, String(port)).toBe(true)
      expect(askedConnectPattern(connect, 'localhost', port), String(port)).toBeNull()
    }
    for (const port of [1634, 1635, SWARM_P2P_PORT, 1700, 8080]) {
      expect((await checkConnect(connect, 'localhost', port, noNames)).allowed, String(port)).toBe(false)
      expect(askedConnectPattern(connect, 'localhost', port), String(port)).toBe(`localhost:${String(port)}`)
    }
  })

  it('has the reader dial the browser\'s own node alone, never the Bee of the person', async () => {
    expect(SWARM_PROTOCOL_DECLARATION.capabilities?.net?.tcp?.connect).toEqual([`localhost:${String(SWARM_API_PORT)}`])
  })

  it('binds datagram sockets only in the range its resolver replies are given in, never a fixed well-known port', () => {
    expect(net?.udp?.bind).toEqual({ local: [SWARM_UDP_PORTS], network: [SWARM_UDP_PORTS] })
    const ranges = net?.udp?.bind?.network ?? []
    for (const port of [53, 123, 5353, 8080, 49_151]) expect(checkBind(ranges, port).allowed, String(port)).toBe(false)
    expect(checkBind(ranges, 49_152).allowed).toBe(true)
  })
})
