import { normalize } from 'viem/ens'
import { ResolutionError } from '../../../protocols/resolution/records.js'

/** A URL host: already lowercase ASCII, as the URL parser leaves it. */
const ASCII_HOST = /^[\x21-\x7e]+$/

/**
 * The name a `.wei` host stands for, refused before any request when there is none. ENSIP-15 normalisation must leave the host unchanged, so one origin always
 * means one name (the contract itself only lower-cases ASCII, and leaves ENSIP-15 to whoever asks).
 */
export function weiNameFromHost (host: string): string {
  const name = host.endsWith('.') ? host.slice(0, -1) : host
  if (!name.endsWith('.wei') || name === '.wei') throw new ResolutionError('invalid-name', `${host} is not a .wei name`)
  if (!ASCII_HOST.test(name)) throw new ResolutionError('invalid-name', `${host} is not a URL host`)
  // An IDN host reaches here as punycode, and how Chromium's IDNA mapping lines up with ENSIP-15 is not settled, so those names are refused.
  if (name.split('.').some((label) => label.startsWith('xn--'))) {
    throw new ResolutionError('invalid-name', `${host} is an internationalised name, which this build does not resolve`)
  }
  let normalised: string
  try {
    normalised = normalize(name)
  } catch (error) {
    throw new ResolutionError('invalid-name', `${host} is not a valid name: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (normalised !== name) throw new ResolutionError('invalid-name', `${host} is not in ENS normal form (${normalised})`)
  return name
}
