// How the package declares the IPFS reader: a `protocol` integration in the manifest of the package's bundle, declared as any site that serves an address scheme declares
// itself. It serves `ipfs://` and `ipns://`, and `ipfskept://` for the copies of a kept folder a site opens (`kept-mount.ts`), brings the two rows of "Load sites from" that read IPFS content, and reaches the node on loopback and the gateways it names as
// patterns. Imported by the build (which writes the manifest) and by the reader's page.
import type { NameGateway, ProtocolIntegration } from '../../../contracts/index.js'
import { IPFS_ICON, NODE_API_PORT, NODE_ENDPOINT } from '../node/declaration.js'
import { KEPT_SCHEME } from './kept-address.js'

export { NODE_ENDPOINT }

export const IPFS_DECLARATION_ID = 'ipfs'
export const IPFS_READER_NAME = 'IPFS'
export const IPFS_SCHEMES = ['ipfs', 'ipns', KEPT_SCHEME] as const
/** The record type its rows load: a record whose pointer names IPFS content, a DNSLink value or an IPNS name. */
export const IPFS_RECORD = 'ipfs'

/** The row that reads from the node on this computer, and the row that reads from public gateways: the ids `CallRow.own` carries into a call. */
export const NODE_ROW = 'node'
export const GATEWAYS_ROW = 'gateways'

export const READER_ENTRY = 'reader.html'
/** The one script of the reader's page, as the path it is served at. */
export const READER_SCRIPT_PATH = '/reader.js'


/** The public gateways, asked in this order while all are healthy: each is trusted for availability only, since every block is hashed against its address. *Provisional*: the order of measured speed. */
export const GATEWAYS: readonly string[] = ['https://ipfs.orbitor.dev', 'https://ipfs.filebase.io', 'https://trustless-gateway.link']
/** The services asked for an IPNS record after the node or the gateways have none; the record's signature is checked either way. */
export const NAME_SERVICES: readonly string[] = ['https://name.web3.storage']

const patternOf = (origin: string): string => `${new URL(origin).hostname}:443`
/** The gateways as the patterns a declaration reaches them by, for each declaration of the package that reads them. */
export const GATEWAY_PATTERNS: readonly string[] = GATEWAYS.map(patternOf)

/** The lookup services the node may ask for who holds a site, by host name: `DELEGATED_ROUTERS` (`../node/config.ts`) names the addresses, and a unit holds the two lists together. */
export const LOOKUP_SERVICE_HOSTS: readonly string[] = ['delegated-ipfs.dev', 'cid.contact']

/** The web hosts any browser opens an address of each scheme at, as a subdomain per content address or key: the link a person copies is written with them (`ProtocolIntegration.gateways`). */
export const LINK_GATEWAYS: readonly NameGateway[] = [{ host: 'ipfs.dweb.link', namespace: 'ipfs:' }, { host: 'ipns.dweb.link', namespace: 'ipns:' }]

export const IPFS_DECLARATION: ProtocolIntegration = {
  type: 'protocol',
  id: IPFS_DECLARATION_ID,
  name: IPFS_READER_NAME,
  hosting: 'page',
  entry: READER_ENTRY,
  // The picture of the package, the file the node names too: the reader's rows (the node's and the gateways') are drawn with the mark of the load order they stood under, not a letter tile.
  icon: IPFS_ICON,
  schemes: [...IPFS_SCHEMES],
  // A name under a top-level domain the browser serves (`ipfs://site.eth`) opens that name's own site: the reader is never asked for it.
  followsNames: true,
  // What a typed address's page reports of itself is held to the forms of the record type that names IPFS content: `cid:<the root>`.
  identity: IPFS_RECORD,
  loadingScreen: { title: 'Loading from IPFS', detail: 'Every block is checked against its content address before it is shown.' },
  // Where a link copied from an address of each scheme points for a reader whose browser is not Orivon. Links only: Orivon opens nothing at these hosts and the reader reaches none of them.
  gateways: LINK_GATEWAYS,
  loadRows: [
    {
      id: NODE_ROW,
      record: IPFS_RECORD,
      place: 'early',
      mode: 'on',
      source: "Orivon's IPFS node",
      note: `verified; the IPFS peers, and the lookup services ${LOOKUP_SERVICE_HOSTS.join(' and ')} while you allow them, see which content you open`,
      offer: "Load from Orivon's IPFS node once"
    },
    {
      id: GATEWAYS_ROW,
      record: IPFS_RECORD,
      place: 'late',
      mode: 'ask',
      source: 'Public gateways',
      note: 'verified; the gateways see which sites you open',
      offer: 'Load through public gateways once',
      yes: 'you loaded this page through public gateways after your node could not serve it',
      // Its reads go to the gateways over the route of the load and never to the node, so a website on a tunnel of its own may be read through it whatever the nodes do.
      networkOnly: true
    }
  ],
  // A source another integration brings with a server of its own (`data-gathering`, record `ipfs`) is read by this one, through the fetch the browser fences to that server.
  readsEndpoints: [IPFS_RECORD],
  capabilities: {
    net: {
      tcp: { connect: [`localhost:${String(NODE_API_PORT)}`] },
      https: { connect: [...GATEWAYS, ...NAME_SERVICES].map(patternOf) }
    }
  }
}
