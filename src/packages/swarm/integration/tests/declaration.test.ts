import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { checkBind } from '../../../../broker/policy/bind.js'
import { askedConnectPattern } from '../../../../broker/policy/ask-connect.js'
import { checkConnect } from '../../../../broker/policy/connect.js'
import type { ConnectDecision } from '../../../../broker/policy/connect.js'
import { isDeclarableConnectPattern } from '../../../../broker/policy/connect-patterns.js'
import { RESERVED_PORTS } from '../../../../broker/policy/reserved-ports.js'
import { integrationWideningFrom } from '../../../../loader/update-route.js'
import { listedFiles } from '../../../../main/shipped-bundle/listed-files.js'
import { originOf } from '../../../../main/integrations/install-entry-points.js'
import { QUIET_PORTS } from '../../../../main/verifier/loopback-port.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { declarationHashOf } from '../../../../loader/manifest/integrations.js'
import type { InstallPlan, InstallPlanDeps } from '../../../../main/integrations/install-plan.js'
import { grantsOf } from '../../../../main/integrations/planned-grants.js'
import { planUpdate } from '../../../../main/integrations/update-plan.js'
import type { InstalledRow } from '../../../../main/integrations/update-plan.js'
import { createLiveRegistry } from '../../../../main/standards/live-registry.js'
import type { Integration } from '../../../../contracts/index.js'
import { assemblePacket } from '../../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { NODE_RESOLVERS, NODE_RESOLVER_PORT } from '../../../ipfs/node/declaration.js'
import { packet } from '../../packet.js'
import { BEE_DEFAULT_API_PORT, SWARM_API_PORT, SWARM_GUI, SWARM_ICON, SWARM_P2P_PORT, SWARM_RESOLVER_PATTERNS, SWARM_RESOLVER_PORT, SWARM_RESOLVERS, SWARM_UDP_PORTS, SWARM_NODE_DECLARATION, SWARM_NODE_ENTRY, SWARM_NODE_SCRIPT_PATH, SWARM_PROTOCOL_DECLARATION, SWARM_SUMMARY, swarmManifest } from '../declaration.js'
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

describe('the Swarm package\'s datagrams to a public resolver', () => {
  const net = SWARM_NODE_DECLARATION.capabilities?.net
  const declared = net?.udp?.send ?? []
  /** `udp.send` is held as `tcp.connect` is, one datagram at a time (`authorisedSend`): every address here is a literal, so no name is resolved and a resolver that is asked is a defect. */
  const noNames = async (): Promise<readonly string[]> => { throw new Error('a literal address is never resolved') }
  const decide = async (patterns: readonly string[], address: string, port: number): Promise<ConnectDecision> => await checkConnect(patterns, address, port, noNames)
  const reason = (decision: ConnectDecision): string | undefined => decision.allowed ? undefined : decision.reason

  it('names each of the two resolvers the node asks with port 53, beside the wildcard', () => {
    expect(SWARM_RESOLVERS).toEqual(['1.1.1.1', '1.0.0.1'])
    expect(SWARM_RESOLVER_PORT).toBe(53)
    expect(declared).toEqual(['*:*', '1.1.1.1:53', '1.0.0.1:53'])
    expect(declared).toEqual(expect.arrayContaining([...SWARM_RESOLVER_PATTERNS]))
  })

  it('asks the two resolvers the IPFS package\'s node asks, so one list is the answer for both nodes', () => {
    expect(SWARM_RESOLVERS).toEqual(NODE_RESOLVERS)
    expect(SWARM_RESOLVER_PORT).toBe(NODE_RESOLVER_PORT)
  })

  it('names them as a manifest may declare them', () => {
    for (const pattern of declared) expect(isDeclarableConnectPattern(pattern, 'udp.send'), pattern).toBe(true)
  })

  it('lets the broker send a datagram to each resolver at port 53, and to no other address at that port', async () => {
    for (const address of SWARM_RESOLVERS) {
      const decision = await decide(declared, address, 53)
      expect(decision.allowed, address).toBe(true)
      if (decision.allowed) expect(decision.addresses).toEqual([address])
    }
    for (const address of ['8.8.8.8', '8.8.4.4', '9.9.9.9', '1.1.1.2', '1.0.0.2', '208.67.222.222']) expect((await decide(declared, address, 53)).allowed, address).toBe(false)
  })

  it('opens no other reserved port, of a resolver or of any address, and names no reserved port by a wildcard', async () => {
    for (const port of [...RESERVED_PORTS].filter((each) => each !== 53)) {
      expect(reason(await decide(declared, '1.1.1.1', port)), `1.1.1.1:${String(port)}`).toBe('reserved-port')
      expect(reason(await decide(declared, '93.184.216.34', port)), `93.184.216.34:${String(port)}`).toBe('reserved-port')
    }
    for (const port of RESERVED_PORTS) expect(declared, String(port)).not.toContain(`*:${String(port)}`)
    expect(declared.filter((pattern) => pattern.startsWith('*'))).toEqual(['*:*'])
    // The wildcard still carries the ports that are no reserved port.
    expect((await decide(declared, '93.184.216.34', 6881)).allowed).toBe(true)
  })

  it('needs the naming: the wildcard alone is refused port 53, so the node\'s lookups would not leave', async () => {
    const wildcardOnly = declared.filter((pattern) => !SWARM_RESOLVER_PATTERNS.includes(pattern))
    expect(wildcardOnly).toEqual(['*:*'])
    for (const address of SWARM_RESOLVERS) expect(reason(await decide(wildcardOnly, address, 53)), address).toBe('reserved-port')
  })

  it('asks the person again where an installed copy that held only the wildcard is updated to it, as for any datagram grant that reaches further', () => {
    const wildcardOnly = { ...SWARM_NODE_DECLARATION, capabilities: { ...SWARM_NODE_DECLARATION.capabilities, net: { ...net, udp: { ...net?.udp, send: ['*:*'] } } } }
    expect(integrationWideningFrom(wildcardOnly, SWARM_NODE_DECLARATION)).toMatchObject({ id: 'swarm-node', capabilities: ['udp.send'] })
    expect(integrationWideningFrom(SWARM_NODE_DECLARATION, SWARM_NODE_DECLARATION)).toBeNull()
    expect(integrationWideningFrom(SWARM_NODE_DECLARATION, wildcardOnly)).toBeNull()
    // The question itself comes from the update's plan: the row of the datagram grant, asked of the person before the installed copy takes it.
    const origin = originOf(SWARM_PACKET)
    const principal = integrationPrincipal(origin, 'swarm-node') ?? ''
    const standards = { view: createLiveRegistry().view }
    const deps = { skipRunnableGate: true, integrations: { roomForRows: () => 100, holdsUnreadableId: () => false } } as unknown as Pick<InstallPlanDeps, 'skipRunnableGate' | 'integrations'>
    const held = (declaration: Integration): InstalledRow => ({ id: `${origin}#swarm-node`, principal, declaration, declarationHash: declarationHashOf(declaration) })
    const offered = { origin, root: undefined, items: [{ id: `${origin}#swarm-node`, principal, declaration: SWARM_NODE_DECLARATION, declarationHash: declarationHashOf(SWARM_NODE_DECLARATION), entries: [], grants: grantsOf(SWARM_NODE_DECLARATION, standards), uses: [], leftOff: [], files: [], refusals: [], asksNothing: false }] } as unknown as InstallPlan
    const asked = planUpdate(deps, [held(wildcardOnly)], offered)
    expect(asked.asks).toBe(true)
    expect(asked.items[0]?.kind).toBe('widened')
    expect(asked.items[0]?.grants.map((grant) => grant.capability)).toEqual(['udp.send'])
    expect(planUpdate(deps, [held(SWARM_NODE_DECLARATION)], offered).asks).toBe(false)
  })
})
