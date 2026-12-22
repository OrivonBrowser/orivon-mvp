// The `capabilities` of an integration's declaration: the site manifest's own member, read by the site's own reader with the same refusals and
// limits, and then held to the rule of the declaration's type. An Account and a Crypto (`NETWORK_FREE_TYPES`) may declare no member that reaches
// a network (`NETWORK_CAPABILITIES`). An Account asks for USB devices and the camera here as any principal does (`devices.hid`, `media.camera`) and
// has no microphone or screen; that it also keeps no key where a network could reach it is held at install (`../../main/integrations/account-checks.ts`).

import { NETWORK_CAPABILITIES, NETWORK_FREE_TYPES } from '../../contracts/index.js'
import type { Capabilities, IntegrationType } from '../../contracts/index.js'
import { readCapabilities } from './capabilities.js'
import { present } from './integration-values.js'
import type { Fields } from './integration-values.js'
import { reject } from './manifest.js'

/** The declaration's `capabilities`, or undefined when it declares none. A refused member rejects the manifest, as it does a site's. */
export function readIntegrationCapabilities (entry: Fields, type: IntegrationType, path: string): Capabilities | undefined {
  const raw = present(entry, 'capabilities')
  if (raw === undefined) return undefined
  const field = `${path}.capabilities`
  const declared = readCapabilities(raw, field, { integration: true })
  if ((NETWORK_FREE_TYPES as readonly string[]).includes(type)) {
    const network = NETWORK_CAPABILITIES.find((kind) => declared[kind] !== undefined)
    if (network !== undefined) reject(`${field}.${network} is refused: a ${type} integration may declare no network member (${NETWORK_CAPABILITIES.join(', ')})`)
  }
  if (declared.native !== undefined && type !== 'network-node') reject(`${field}.native is refused: only a network node may name programs, and this is a ${type}`)
  if (type === 'account') {
    const media = declared.media
    if (media?.microphone !== undefined || media?.screen !== undefined) reject(`${field}.media is refused: an account integration may ask for the camera, and has no microphone or screen`)
  }
  return declared
}
