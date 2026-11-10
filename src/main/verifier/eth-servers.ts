// Which Ethereum servers the light client asks: Orivon's, or the ones the person named in Settings. Their servers replace
// Orivon's for the field they fill and are never added to them (ADR-0100). Gnosis Chain's light client takes its servers
// the same way, from its own three settings. Pure: the values come in, the servers go out.

import { DEFAULT_ENDPOINTS, GNOSIS_ENDPOINTS } from './endpoints.js'
import { displayEndpoint, isLocalLiteral, isWholeAddress, MASK, secretParts } from '../../protocols/verifier-host/light-client/endpoint-mask.js'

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

/** Whether a request would go to the same servers, in the same order: what decides that the host must start again. */
export function sameEthServers (a: EthServers, b: EthServers): boolean {
  return a.consensusRpc === b.consensusRpc && a.executionRpcs.length === b.executionRpcs.length && a.executionRpcs.every((url, index) => url === b.executionRpcs[index])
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

/** What a log line says of each chain: the client, and Orivon's servers for the field the person left empty. */
interface LineWords {
  readonly client: string
  readonly orivonExecution: string
  readonly orivonBeacon: string
}

function serversLine (servers: EthServers, words: LineWords): string | undefined {
  const { own } = servers
  if (!own.execution && !own.consensus) return undefined
  const yours = [
    ...(own.execution ? [servers.executionRpcs.map(displayEndpoint).join(', ')] : []),
    ...(own.consensus ? [`beacon ${displayEndpoint(servers.consensusRpc)}`] : [])
  ].join('; ')
  const orivons = !own.execution ? `; ${words.orivonExecution}` : !own.consensus ? `; ${words.orivonBeacon}` : ''
  return `${words.client} asks your own servers: ${yours}${orivons}`
}

/** The one line the main log gets each time the host starts with the person's servers; undefined while Orivon's are asked. */
export function ethServersLine (servers: EthServers): string | undefined {
  return serversLine(servers, { client: 'light client', orivonExecution: "Orivon's Ethereum servers", orivonBeacon: "Orivon's beacon server" })
}

/** The line the main log gets each time Gnosis Chain's light client starts with the person's servers; undefined while Orivon's are asked. */
export function gnosisServersLine (servers: EthServers): string | undefined {
  return serversLine(servers, { client: 'Gnosis light client', orivonExecution: "Orivon's Gnosis servers", orivonBeacon: "Orivon's Gnosis beacon server" })
}
