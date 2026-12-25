// What the IPFS package's own specs share for a node that is a page holding a loopback port: the core door's fixture node (`test/integrations/node-port-listing.ts`), answering the IPFS code as a node that
// holds nothing, in one packet with the build's own IPFS reader, so the reader and the node are of one origin, as the package offers them. The node's port is the one its declaration lists in `tcp.listen.local`,
// and its page relays each connection it accepts to the stand-in the spec runs on another port.
import { IPFS_DECLARATION, IPFS_DECLARATION_ID, READER_ENTRY, READER_SCRIPT_PATH } from '../integration/declaration.js'
import { IPFS_PACKET } from '../listing.js'
import { IPFS_ICON } from '../node/declaration.js'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { listFixtureNode } from '../../../../test/integrations/node-port-listing.js'
import type { Listing } from '../../../../test/integrations/preinstalled-support.js'

/** The script that makes the fixture node's page provide `IPFS_0_1` as a node that holds nothing, which is what the install's tests of the code ask of it: a content id that is none is `invalid`, and the list of pins is empty. */
const IPFS_HOLDS_NOTHING = `;(() => {
  const refuse = (code, message) => Object.assign(new Error(message), { code })
  const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,})$/
  /** A content id this node holds nothing of: \`invalid\` when it is no content id, \`unavailable\` when it is one. */
  const holdsNothing = (_context, cid) => { throw refuse(typeof cid === 'string' && CID.test(cid) ? 'unavailable' : 'invalid', 'this node holds no content') }
  window.orivonIntegration.provide('IPFS_0_1', {
    get: holdsNothing,
    stat: holdsNothing,
    add: () => { throw refuse('unavailable', 'this node keeps no files') },
    pin: holdsNothing,
    unpin: async () => false,
    pins: async () => []
  })
})()
`

/** The files of the build's IPFS reader, made once: bundling the package is the build's own work. */
let readerFilesOfBuild: Promise<Record<string, string>> | undefined

async function builtReaderFiles (): Promise<Record<string, string>> {
  const [built] = await builtPackets(process.cwd(), { packets: [{ ...IPFS_PACKET, ids: [IPFS_DECLARATION_ID] }], sites: [] })
  const text = (path: string): string => {
    const bytes = built?.files.get(path)
    if (bytes === undefined) throw new Error(`the build's IPFS packet has no ${path}`)
    return new TextDecoder().decode(bytes)
  }
  // The reader's declaration names the package's picture, so the packet that carries the declaration carries the file: an install refuses a declared icon the packet lacks.
  return { [READER_ENTRY]: text(`/${READER_ENTRY}`), [READER_SCRIPT_PATH.slice(1)]: text(READER_SCRIPT_PATH), [IPFS_ICON]: text(`/${IPFS_ICON}`) }
}

/** The reader's declaration as the package makes it, naming the node at `port` in its one loopback `tcp.connect` pattern, as the package's names the port its node holds. */
const readerDeclaration = (port: number) => ({ ...IPFS_DECLARATION, capabilities: { net: { ...IPFS_DECLARATION.capabilities?.net, tcp: { connect: [`localhost:${String(port)}`] } } } })

/**
 * The listing a launch is given: a node whose page holds `port` and relays each connection to the server at `standIn`, answering the IPFS code, with the build's IPFS reader (its page, its script and its
 * declaration, which reaches the node's port) in the same packet, and no other packet or site. `hold: 'when-told'`: the node's page takes the port once `takeFixturePort` tells it to.
 */
export async function listIpfsNodeAndReader (port: number, standIn: number, hold: true | 'when-told' = true): Promise<Listing> {
  const files = await (readerFilesOfBuild ??= builtReaderFiles())
  return await listFixtureNode(port, {
    standIn,
    hold,
    node: { code: 'IPFS_0_1', script: IPFS_HOLDS_NOTHING, name: 'IPFS node fixture' },
    companion: { files, integration: readerDeclaration(port) }
  })
}
