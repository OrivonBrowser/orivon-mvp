// The relay a node publishes through, as the person writes it: one libp2p address, `<address>/p2p/<relay id>`, where `<address>` is
// `/ip4|ip6|dns4|dns6/<host>/tcp/<port>`. The node refuses a malformed one at its start, which would stop it from reading too, so the
// address is checked here, by the node's own rules plus the host's (a relay is reached over the public network or not at all), before
// it can reach the node's arguments.

import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import { isPublicUnicast } from '../../../broker/policy/address.js'

/** Longest relay address a setting holds. */
export const MAX_RELAY_ADDRESS = 300
/** The option the person's relay reaches the node's kind by: empty or absent means no relay, so the node does not publish. */
export const RELAY_OPTION = 'publishRelay'
/** The option that says the person switched announcing off: the node then starts without `--publish`, whatever relay is set. Absent means on. */
export const KEEP_ANNOUNCED_OPTION = 'keepAnnounced'

const IDENTITY = 0x00
const SHA2_256 = 0x12
/** libp2p inlines a public key in the id only when the key is this short. */
const MAX_IDENTITY_BYTES = 42
const DNS_LABEL = /^[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/u
const PORT = /^[1-9][0-9]{0,4}$/u

/** Whether `text` is the base58 form of a peer id: a SHA-256 multihash, or a short key inlined as an identity multihash. */
function isPeerId (text: string): boolean {
  let digest: Digest.Digest<number, number>
  try {
    digest = Digest.decode(base58btc.decode(`z${text}`))
  } catch {
    return false
  }
  if (digest.code === SHA2_256) return digest.size === 32
  return digest.code === IDENTITY && digest.size >= 1 && digest.size <= MAX_IDENTITY_BYTES
}

function isPublicDnsName (host: string): boolean {
  const name = host.endsWith('.') ? host.slice(0, -1) : host
  const labels = name.split('.')
  if (name.length === 0 || name.length > 253 || !labels.every((label) => DNS_LABEL.test(label))) return false
  const lower = name.toLowerCase()
  return lower !== 'localhost' && !lower.endsWith('.localhost')
}

/** Why `text` is not a relay address the node can hold a place on, or undefined when it is one. */
export function relayAddressProblem (text: string): string | undefined {
  if (text.length > MAX_RELAY_ADDRESS) return 'The address is too long.'
  const parts = text.split('/')
  // A leading slash makes the first part empty: ['', protocol, host, 'tcp', port, 'p2p', id].
  if (parts.length !== 7 || parts[0] !== '' || parts[3] !== 'tcp' || parts[5] !== 'p2p') {
    return 'Write it as /ip4/<address>/tcp/<port>/p2p/<relay id>, with dns4 or ip6 in place of ip4 if you need one.'
  }
  const [, protocol, host = '', , port = '', , id = ''] = parts
  if (!PORT.test(port) || Number(port) > 65_535) return 'The port is not a number from 1 to 65535.'
  if (protocol === 'ip4' || protocol === 'ip6') {
    const family = protocol === 'ip4' ? /^[0-9.]+$/u : /^[0-9A-Fa-f:.]+$/u
    if (!family.test(host) || !isPublicUnicast(host)) return 'A relay must be on a public address.'
  } else if (protocol === 'dns4' || protocol === 'dns6') {
    if (!isPublicDnsName(host)) return 'A relay must be on a public address.'
  } else {
    return 'The address must start with /ip4, /ip6, /dns4 or /dns6.'
  }
  return isPeerId(id) ? undefined : 'The relay id after /p2p/ is not a peer id.'
}

/** True for a relay address, and for the empty text that means none: what the setting accepts. */
export function isEmptyOrRelayAddress (text: string): boolean {
  return text === '' || relayAddressProblem(text) === undefined
}

/** The option for `relay`, or none when it is empty or not an address: a setting edited by hand never reaches the node's arguments unchecked. */
export function relayOptions (relay: string): Readonly<Record<string, string>> {
  return relay !== '' && relayAddressProblem(relay) === undefined ? { [RELAY_OPTION]: relay } : {}
}

/** The option for the person's switch for keeping published sites announced: nothing while it is on, and the word that stops the node's publishing while it is off. */
export function keepAnnouncedOptions (on: boolean): Readonly<Record<string, string>> {
  return on ? {} : { [KEEP_ANNOUNCED_OPTION]: '0' }
}
