// The one table from what a person is asked to allow to a risk from 0 to 10: a capability kind with the patterns
// it names, a group of a standard code with its section's floor, and the grant of an integration. The consent
// prompts and every later surface that colours or counts a grant read this table, so no two of them can disagree
// about which grant is broad; the re-ask of broad grants reads it too and adds the kinds it names itself
// (`../main/consent/broad-grants.ts`). Whether a risk is shown softened is not decided here (`../main/consent/risk-scale.ts`).

import type { CapabilityKind, IntegrationType, Pattern } from '../contracts/index.js'
import { isNonPublicAddressLiteral } from '../broker/policy/address.js'
import { normalizeHost } from '../broker/policy/canonical-host.js'
import { MAX_PATTERNS } from '../broker/policy/connect-preflight.js'
import { LOCALHOST, hostSpecKind, parsePattern, parsePortSpec } from '../broker/policy/connect-patterns.js'
import { effectiveRisk } from './floors.js'
import type { Section } from './floors.js'
import type { NetReach } from './net-need.js'

/** The risk from which a grant is broad: it reaches what a person keeps, is or runs, or reaches without a limit. */
export const BROAD_RISK = 8

/** Hosts a connect grant may name before the list is too long to weigh one by one: half of what a manifest may declare. */
const MANY_HOSTS = MAX_PATTERNS / 2
/** Hosts from which a list of named hosts stops reading as a short, curated one. */
const SEVERAL_HOSTS = 16

const ONE_HOST_ONE_PORT = 2
const ONE_HOST_MANY_PORTS = 4
const FEW_HOSTS = 4
const MANY_NAMED_HOSTS = 6

interface ConnectBreadth {
  readonly hosts: number
  readonly onlySinglePorts: boolean
  readonly anyPublicAddress: boolean
  readonly nonPublicAddress: boolean
}

function isSinglePort (spec: string): boolean {
  const parsed = parsePortSpec(spec)
  return parsed !== null && parsed !== 'any' && parsed.lo === parsed.hi
}

/**
 * What a `host:port` list reaches, read through the grammar the connect check itself uses; a pattern it cannot read reaches nothing.
 * The name `localhost` reaches this device as the loopback literals do, in whatever spelling `hostMatches` reads as it.
 */
function connectBreadth (patterns: readonly Pattern[]): ConnectBreadth {
  const named = new Set<string>()
  let onlySinglePorts = true
  let anyPublicAddress = false
  let nonPublicAddress = false
  for (const pattern of patterns) {
    const parsed = parsePattern(pattern)
    if (parsed === null) continue
    const kind = hostSpecKind(parsed.host)
    if (kind === 'authorises-nothing') continue
    if (kind === 'any-public-unicast') anyPublicAddress = true
    else named.add(parsed.host)
    const host = normalizeHost(parsed.host)
    if (host === LOCALHOST || (kind === 'address-literal' && isNonPublicAddressLiteral(host))) nonPublicAddress = true
    if (!isSinglePort(parsed.port)) onlySinglePorts = false
  }
  return { hosts: named.size, onlySinglePorts, anyPublicAddress, nonPublicAddress }
}

function connectRisk (patterns: readonly Pattern[]): number {
  const breadth = connectBreadth(patterns)
  if (breadth.anyPublicAddress || breadth.nonPublicAddress || breadth.hosts >= MANY_HOSTS) return BROAD_RISK
  if (breadth.hosts === 0) return 0
  if (breadth.hosts >= SEVERAL_HOSTS) return MANY_NAMED_HOSTS
  if (breadth.hosts === 1) return breadth.onlySinglePorts ? ONE_HOST_ONE_PORT : ONE_HOST_MANY_PORTS
  return FEW_HOSTS
}

/**
 * The risk of a capability grant. A kind that reaches what a person keeps (a key, an identity, a device), runs code
 * as another site, shows another site's page for the app to read, or opens a door into the device is broad whatever it
 * names; a connect kind grows with the hosts and ports it names and is broad for any public address, for an address
 * that is not public and for a list too long to weigh. The camera, the microphone, the clipboard, a screen share, the
 * app's own folder and a read of any public address with no cookies (`fetch`, the risk of `WEB_FETCH_0_1`'s read) stay
 * below broad: the risk is the colour of a row, and which grants are asked about again for a server's files is decided
 * apart (`../main/consent/broad-grants.ts`).
 */
export function capabilityRisk (kind: CapabilityKind, patterns: readonly Pattern[]): number {
  switch (kind) {
    case 'tcp.connect':
    case 'https.connect':
    case 'udp.send':
      return connectRisk(patterns)
    case 'tcp.listen.local':
    case 'tcp.listen.network':
    case 'udp.bind.local':
    case 'udp.bind.network':
    case 'web.context':
    case 'web.embed':
    case 'secrets':
    case 'id':
    case 'devices.hid':
      return BROAD_RISK
    case 'media.camera':
    case 'media.microphone':
    case 'clipboard.read':
    case 'fetch':
      return 5
    case 'media.screen':
      return 4
    case 'fs':
      return 3
    case 'trust.score':
      return 2
    default: {
      const exhaustive: never = kind
      throw new Error(`risk-table: unhandled capability kind ${JSON.stringify(exhaustive)}`)
    }
  }
}

/** The risk of a code no module describes: nothing about it is known, so it is middling (medium on the scale), the same for every such code on every surface that asks about it. */
export const UNDESCRIBED_CODE_RISK = 5

/** Whether a risk is broad: the re-ask, and every surface that treats a broad grant apart, asks this. */
export function isBroadRisk (risk: number): boolean {
  return risk >= BROAD_RISK
}

/** The risk a group of a standard code is shown and asked at: what its module says, raised to its section's floor. */
export function codeGroupRisk (moduleRisk: number, section: Section): number {
  return effectiveRisk(moduleRisk, section)
}

/** How far an extension reaches: every site, or the sites it lists. */
export type ExtensionReach = 'all-sites' | 'listed-sites'

/** One integration grant as the install prompt and Settings show it: a risk, and the words for what it lets the integration do. */
export interface IntegrationGrantRow {
  readonly risk: number
  readonly words: string
}

/** The id of the grant to keep running with no tab of the site open; the grant of the type itself carries the type's name. */
export const BACKGROUND_GRANT_ID = 'background'

export const BACKGROUND_EXECUTION: IntegrationGrantRow = { risk: 6, words: 'Runs while the browser runs' }

/** The id of the grant to share bandwidth and storage with the network, asked beside the grant of the type when a network node's code defines the group `share`. */
export const SHARE_GRANT_ID = 'share'

/** The words of that grant; its risk is the group's own, raised to the floor of its section. */
export const RESOURCE_SHARING_WORDS = 'Shares your bandwidth and storage with the network'

/** The id of the grant to answer the browser's own calls, asked beside the grant of the type when a network node provides a code only the browser calls. */
export const BROWSER_CALLS_GRANT_ID = 'browser-calls'

/** The words of that grant; the line under them is what the modules of the codes it covers say the node learns. */
export const BROWSER_CALLS_WORDS = 'Answers your browser\'s own payments'

/**
 * The grant to answer the browser's own calls: the risk of a payment integration, since what the node answers is what a payment carries
 * (the invoice, the destination, a refund key), raised to the highest group of the codes it covers. Provisional, as every type row is.
 */
export function browserCallsRow (groupRisks: readonly number[]): IntegrationGrantRow {
  return { risk: Math.max(TYPE_ROWS.payment.risk, ...groupRisks), words: BROWSER_CALLS_WORDS }
}

/** The id of the grant to use the USB devices an Account declares; it is asked beside the grant of the type and switched on its own. */
export const HID_GRANT_ID = 'hid'

/** The makers a person can look up by their USB vendor id, so the row names them; any other vendor is named by its id alone. */
const USB_VENDORS: Readonly<Record<number, string>> = { 0x2c97: 'Ledger', 0x534c: 'SatoshiLabs', 0x1050: 'Yubico' }
const MAX_VENDORS_NAMED = 4

/**
 * The grant to use USB devices, for an Account that declares `filters`: a device is a thing a person keeps, so the risk is the table's
 * broad one whatever the filters say. The row names the vendors, the one thing in a filter a person can look up.
 */
export function hidAccessRow (filters: ReadonlyArray<{ readonly vendorId: number, readonly productId?: number }>): IntegrationGrantRow {
  const vendors = [...new Set(filters.map((filter) => filter.vendorId))]
  const named = vendors.slice(0, MAX_VENDORS_NAMED).map((id) => {
    const hex = id.toString(16).padStart(4, '0')
    const maker = USB_VENDORS[id]
    return maker === undefined ? `vendor ${hex}` : `${maker} (vendor ${hex})`
  })
  const more = vendors.length > MAX_VENDORS_NAMED ? ` and ${String(vendors.length - MAX_VENDORS_NAMED)} more` : ''
  return { risk: BROAD_RISK, words: named.length === 0 ? 'Use USB devices' : `Use USB devices that match: ${named.join(', ')}${more}` }
}

/** The id of the grant to use the camera in an Account's panel; it is asked beside the grant of the type and switched on its own. */
export const CAMERA_GRANT_ID = 'camera'

/** The grant to use the camera, for an Account that declares it: the risk an app's camera row has, since the camera is the same device whoever asks. */
export function cameraAccessRow (): IntegrationGrantRow {
  return { risk: capabilityRisk('media.camera', []), words: 'Use the camera in its panel' }
}

/**
 * Provisional until the first integration of each type is installed from a real site; the account, crypto, address-list and payment rows are refined here.
 * The AI agent is high and not broad: its own grant is the ability to ask, and everything it does outside its storage is a call to a code, under that
 * code's group rows at their own risk, with no network of its own. It sits above the types the browser carries out for (a payment, a resolver) because
 * it reads what the person says and decides which calls to make, and below the types that hold keys, carry every request or decide what is signed.
 */
const TYPE_ROWS: Readonly<Record<IntegrationType, IntegrationGrantRow>> = {
  account: { risk: 10, words: 'Holds your keys and signs for you' },
  crypto: { risk: BROAD_RISK, words: 'Runs the rules of a coin for every site' },
  'address-list': { risk: 5, words: 'Chooses the addresses your sites see' },
  payment: { risk: 6, words: 'Carries out payments for you' },
  'network-node': { risk: 5, words: 'Connects to the network on its own' },
  tunnel: { risk: 9, words: 'Carries the traffic of the sites you send through it' },
  'name-resolution': { risk: 6, words: 'Looks up the records of names' },
  'data-gathering': { risk: 5, words: 'Fetches the files of sites from the network on its own' },
  'web3-score': { risk: 6, words: 'Judges every site you visit' },
  extension: { risk: 9, words: 'Reads and changes every site you visit' },
  library: { risk: 1, words: 'Shares code between sites and holds no data of its own' },
  standard: { risk: 7, words: 'Defines what a standard code means' },
  catalogue: { risk: 2, words: 'Suggests integrations to your browser' },
  dashboard: { risk: 10, words: 'Replaces your new tab page' },
  search: { risk: 4, words: 'Receives what you type in the address bar' },
  'link-scheme': { risk: 4, words: 'Opens the links of the schemes it lists' },
  'ai-agent': { risk: 7, words: 'Acts for you through the standards you let it use' },
  // Provisional wording. Above a data source (5): its bytes are the page itself, and Orivon checks their shape and never their truth.
  protocol: { risk: 6, words: 'Serves the pages of the address schemes it lists, with no check by Orivon of what it sends' }
}

const LISTED_EXTENSION_ROW: IntegrationGrantRow = { risk: 5, words: 'Reads and changes the sites it lists' }

/** The grant of an integration type. `reach` matters only to an extension, and an unstated one reads as every site. */
export function integrationGrantRow (type: IntegrationType, reach: ExtensionReach = 'all-sites'): IntegrationGrantRow {
  return type === 'extension' && reach === 'listed-sites' ? LISTED_EXTENSION_ROW : TYPE_ROWS[type]
}

export function integrationGrantRisk (type: IntegrationType, reach: ExtensionReach = 'all-sites'): number {
  return integrationGrantRow(type, reach).risk
}

/**
 * The grant of a name resolver. One that lists `NAMES_0_3` may answer a name with the address of a server, so its row says that a name can be sent to
 * a server it chooses: that is what the person decides on, and the risk is the type's, because the site's own certificate is still checked. One that lists
 * `NAMES_PAY_0_1` says which account a name is paid to, and `NAMES_OWNER_0_1` which account controls it, which its row says too; the risk stays the type's, as a payment facilitator's does.
 */
export function nameResolutionRow (codes: readonly string[] | undefined): IntegrationGrantRow {
  const own = TYPE_ROWS['name-resolution']
  const adds = [
    ...(codes?.includes('NAMES_0_3') === true ? ['can send a name to a server it chooses'] : []),
    ...(codes?.includes('NAMES_PAY_0_1') === true ? ['says which account a name is paid to'] : []),
    ...(codes?.includes('NAMES_OWNER_0_1') === true ? ['says which account controls a name'] : [])
  ]
  if (adds.length === 0) return own
  const last = adds.pop() as string
  return { risk: own.risk, words: `${own.words}${adds.map((add) => `, ${add}`).join('')}, and ${last}` }
}

const MAX_ROUTES_NAMED = 4

/**
 * The most address schemes one protocol declaration may list: the install question names every one of them, as `scheme://` and at
 * most 31 characters each, so eight fill about four lines of it, and each scheme an app or another integration already holds is asked about
 * alone as well, so a longer list would be a long run of questions. AI-chosen: a protocol serves one to three, until one needs more.
 */
export const MAX_PROTOCOL_SCHEMES = 8

/** The grant of a payment integration, which names the routes it offers (`swap ETH to USDC`) because those are what it will be asked to quote and carry out. */
export function paymentRoutesRow (routes: readonly string[]): IntegrationGrantRow {
  const named = routes.slice(0, MAX_ROUTES_NAMED)
  const more = routes.length > MAX_ROUTES_NAMED ? ` and ${String(routes.length - MAX_ROUTES_NAMED)} more` : ''
  return { risk: TYPE_ROWS.payment.risk, words: named.length === 0 ? TYPE_ROWS.payment.words : `Offers payment routes: ${named.join(', ')}${more}` }
}

/**
 * The grant of one server a protocol integration declares in `net`: a named server it sends the names and paths of the addresses opened through it to,
 * which is why it sits below the type's own row. Provisional until a real protocol declares one it needs.
 */
export function netServerRow (server: string): IntegrationGrantRow {
  return { risk: 5, words: `Connects to ${server}` }
}

/**
 * The grant of a network node, a tunnel or data gathering, after how far its declaration reaches: the type's own row with no `net` (any public server),
 * the same words followed by where it may go with a list, and with an empty one the row that says it connects to no server. The risk is the type's in
 * every case, so a list never makes a grant look lighter than the type's.
 */
export function egressTypeRow (type: IntegrationType, reach: NetReach): IntegrationGrantRow {
  const own = integrationGrantRow(type)
  if (reach === 'any') return own
  return reach === 'none' ? { risk: own.risk, words: 'Reaches no server; answers through the codes it uses' } : { risk: own.risk, words: `${own.words}, only to the servers named below` }
}

/** What the row of a protocol says about the servers it reaches, after what it serves: the install question and Settings both close the row with it. */
const PROTOCOL_REACH_WORDS: Readonly<Record<NetReach, string>> = {
  any: 'and connects to any public server on the internet',
  named: 'and connects only to the servers named below',
  none: 'and connects to no server'
}

/**
 * The grant of a link scheme that opens payments, which names the schemes whose links it reads: it sees the whole text of each link of them the person follows, on any page, and what it answers
 * is what the payment sheet asks the person to pay, so the row says so. Risk 6, the payment integration's: it carries out nothing, but it decides what a link asks. Provisional; the owner may move it.
 */
export function paymentLinksRow (schemes: readonly string[]): IntegrationGrantRow {
  const named = schemes.map((scheme) => `${scheme}:`)
  const last = named.pop()
  const list = last === undefined ? 'links' : `${named.length > 0 ? `${named.join(', ')} and ` : ''}${last} links`
  return { risk: TYPE_ROWS.payment.risk, words: `Reads ${list} on any page and asks you to pay what they say` }
}

/** The grant of a protocol integration, which names every scheme it serves (`web3://`): the person decides which addresses it answers for, so none is left to a count. Provisional wording. */
export function protocolSchemesRow (schemes: readonly string[], reach: NetReach = 'any'): IntegrationGrantRow {
  const named = schemes.map((scheme) => `${scheme}://`)
  const last = named.pop()
  const list = last === undefined ? '' : named.length > 0 ? `${named.join(', ')} and ${last}` : last
  const serves = list === '' ? TYPE_ROWS.protocol.words : `Serves the pages of ${list} addresses in your browser, with no check by Orivon of what it sends`
  return { risk: TYPE_ROWS.protocol.risk, words: `${serves}, ${PROTOCOL_REACH_WORDS[reach]}` }
}
