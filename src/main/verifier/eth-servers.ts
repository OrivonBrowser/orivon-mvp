// The servers the person's settings name for a chain, as the settings hold them, and the strings in their addresses that must stay out of every log and report.
// Their servers replace Orivon's for the field they fill and are never added to them (ADR-0100). The Helios package asks the servers; this only reads the settings
// so that an address with a key in it is noted for the scrub before anything prints it. Pure: the values come in, the servers go out.

import { DEFAULT_ENDPOINTS, GNOSIS_ENDPOINTS } from './endpoints.js'
import { displayEndpoint, isLocalLiteral, isWholeAddress, MASK, secretParts } from '../../protocols/servers/endpoint-mask.js'

/** The three settings of a chain, as the store holds them. The store has checked each, so a line is an address. */
export interface EthServerValues {
  readonly choice: 'orivon' | 'custom'
  /** `web3.ethRpcs` (`web3.gnosisRpcs`): one address a line. */
  readonly rpcs: string
  /** `web3.ethBeacon` (`web3.gnosisBeacon`): empty, or one address. */
  readonly beacon: string
}

export interface EthServers {
  readonly executionRpcs: readonly string[]
  readonly consensusRpc: string
  /** Of the two above, the ones on this computer or a home network: reached directly, never through a proxy or a tunnel. */
  readonly localEndpoints: readonly string[]
  /** Which field is the person's. A field they left empty stays Orivon's. */
  readonly own: { readonly execution: boolean, readonly consensus: boolean }
}

const lines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

function effectiveServers (values: EthServerValues, defaults: { readonly executionRpcs: readonly string[], readonly consensusRpc: string }): EthServers {
  const rpcs = values.choice === 'custom' ? lines(values.rpcs) : []
  // The light client and the checkpoint check append their paths to this address, so a trailing slash would double.
  const beacon = values.choice === 'custom' ? values.beacon.trim().replace(/\/+$/, '') : ''
  const executionRpcs = rpcs.length > 0 ? rpcs : defaults.executionRpcs
  const consensusRpc = beacon !== '' ? beacon : defaults.consensusRpc
  const localEndpoints = [...new Set([...executionRpcs, consensusRpc].filter((url) => isLocalLiteral(new URL(url).hostname)))]
  return { executionRpcs, consensusRpc, localEndpoints, own: { execution: rpcs.length > 0, consensus: beacon !== '' } }
}

export function effectiveEthServers (values: EthServerValues): EthServers {
  return effectiveServers(values, DEFAULT_ENDPOINTS)
}

/** Gnosis Chain's servers: Orivon's (`GNOSIS_ENDPOINTS`), or the person's `web3.gnosisServers`, `web3.gnosisRpcs` and `web3.gnosisBeacon`. */
export function effectiveGnosisServers (values: EthServerValues): EthServers {
  return effectiveServers(values, GNOSIS_ENDPOINTS)
}

/**
 * Tells `note` every string that would give away a key in the person's addresses, and what shows in its place: the address
 * itself becomes its masked form, any other part becomes `••••`. Orivon's own servers hold none.
 */
export function noteEthSecrets (servers: EthServers, note: (secret: string, shown: string) => void): void {
  const urls = [...(servers.own.execution ? servers.executionRpcs : []), ...(servers.own.consensus ? [servers.consensusRpc] : [])]
  for (const url of urls) {
    for (const part of secretParts(url)) note(part, isWholeAddress(part, url) ? displayEndpoint(url) : MASK)
  }
}
