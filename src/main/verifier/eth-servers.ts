// The addresses the person's settings name for a chain's servers, read only so that one with a key in it is noted for the scrub before anything prints it. Which servers are asked, and that
// theirs replace Orivon's and are never added to them (ADR-0100), is the Helios package's (`src/packages/helios/integration/servers.ts`). Pure: the values come in, the secrets go out.

import { displayEndpoint, isWholeAddress, MASK, secretParts } from '../../protocols/servers/endpoint-mask.js'

/** The three settings of a chain, as the store holds them. The store has checked each, so a line is an address. */
export interface EthServerValues {
  readonly choice: 'orivon' | 'custom'
  /** `web3.ethRpcs` (`web3.gnosisRpcs`): one address a line. */
  readonly rpcs: string
  /** `web3.ethBeacon` (`web3.gnosisBeacon`): empty, or one address. */
  readonly beacon: string
}

const lines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

/**
 * Tells `note` every string that would give away a key in the person's own addresses, and what shows in its place: the address itself becomes its masked form, any other part becomes `••••`.
 * Orivon's own servers hold none, so a choice of them notes nothing.
 */
export function noteEthSecrets (values: EthServerValues, note: (secret: string, shown: string) => void): void {
  if (values.choice !== 'custom') return
  // The light client and the checkpoint check append their paths to the beacon address, so a trailing slash was never part of it.
  const beacon = values.beacon.trim().replace(/\/+$/, '')
  for (const url of [...lines(values.rpcs), ...(beacon === '' ? [] : [beacon])]) {
    for (const part of secretParts(url)) note(part, isWholeAddress(part, url) ? displayEndpoint(url) : MASK)
  }
}
