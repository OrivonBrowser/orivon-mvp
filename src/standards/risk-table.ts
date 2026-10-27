// The one table from what a person is asked to allow to a risk from 0 to 10: a capability kind with the patterns
// it names, and a group of a standard code with its section's floor. The consent prompts and every later surface
// that colours or counts a grant read this table, so no two of them can disagree about which grant is broad; the
// re-ask of broad grants reads it too and adds the kinds it names itself (`../main/consent/broad-grants.ts`).
// Whether a risk is shown softened is not decided here (`../main/consent/risk-scale.ts`).

import type { CapabilityKind, Pattern } from '../contracts/index.js'
import { isNonPublicAddressLiteral } from '../broker/policy/address.js'
import { normalizeHost } from '../broker/policy/canonical-host.js'
import { MAX_PATTERNS } from '../broker/policy/connect-preflight.js'
import { hostSpecKind, parsePattern, parsePortSpec } from '../broker/policy/connect-patterns.js'
import { effectiveRisk } from './floors.js'
import type { Section } from './floors.js'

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

/** What a `host:port` list reaches, read through the grammar the connect check itself uses; a pattern it cannot read reaches nothing. */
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
    if (kind === 'address-literal' && isNonPublicAddressLiteral(normalizeHost(parsed.host))) nonPublicAddress = true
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
 * that is not public and for a list too long to weigh. The camera, the microphone, the clipboard, a screen share and
 * the app's own folder stay below broad: the risk is the colour of a row, and which grants are asked about again for a
 * server's files is decided apart (`../main/consent/broad-grants.ts`).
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

/** Whether a risk is broad: the re-ask, and every surface that treats a broad grant apart, asks this. */
export function isBroadRisk (risk: number): boolean {
  return risk >= BROAD_RISK
}

/** The risk a group of a standard code is shown and asked at: what its module says, raised to its section's floor. */
export function codeGroupRisk (moduleRisk: number, section: Section): number {
  return effectiveRisk(moduleRisk, section)
}
