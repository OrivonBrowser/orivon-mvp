// What a coin a site defines may ask an Account to sign. The site wrote the coin and the code that decodes what the person is shown, so it must
// not be able to ask for a signature that moves an official coin, whether or not a Crypto of that coin is installed at that moment: a digest only,
// of a type the browser can check the answer of, 32 bytes under the scheme that signs it, which an Account signs without reading, and at no key
// `coins.json` names for an official code. All of it is held here, before the sheet: a request the check of the answer would refuse must not reach an
// Account, which would be blamed for signing what it was given. Electron-free.
import { COIN_CODES, coinPayloadTypes, requiresOf } from '../../standards/coins/index.js'
import { DIGEST_BYTES, DIGEST_ECDSA, DIGEST_ECDSA_SCHEME, DIGEST_PAYLOAD_TYPES, DIGEST_SCHNORR_SCHEME } from '../../wallet/digest-check.js'
import type { SignRequest } from '../../wallet/account.js'
import { keyListMatches, parsePath } from '../../wallet/key-list.js'

/** Every subtree of an official code's keys, the ones it holds back included: they hold every address its Address lists derive and the keys of its swap refunds. */
const officialKeys = (): readonly string[] => COIN_CODES.flatMap((code) => {
  const requires = requiresOf(code)
  return requires === undefined ? [] : [...requires.keyList, ...(requires.reserved ?? [])]
})

/** Why the request may not go to an Account, in words the person can be shown, or undefined when it may. */
export function siteCoinRequestRefusal (request: Pick<SignRequest, 'scheme' | 'payloadType' | 'payload' | 'path'>): string | undefined {
  const { scheme, payloadType, payload, path } = request
  if (!DIGEST_PAYLOAD_TYPES.includes(payloadType) || coinPayloadTypes().includes(payloadType)) return `A coin a site defines cannot ask for a ${payloadType} signature: it may ask for a digest only.`
  if (payload.length !== DIGEST_BYTES) return `A coin a site defines cannot ask for a signature of ${String(payload.length)} bytes: a digest is ${String(DIGEST_BYTES)} bytes.`
  const needed = payloadType === DIGEST_ECDSA ? DIGEST_ECDSA_SCHEME : DIGEST_SCHNORR_SCHEME
  if (scheme !== needed) return `A coin a site defines cannot sign a ${payloadType} with ${scheme}: it is signed with ${needed}.`
  if (parsePath(path) === null || path === 'm') return `A coin a site defines cannot sign at ${path}: that is not a key path.`
  if (keyListMatches(officialKeys(), path)) return `A coin a site defines cannot sign at ${path}: that key belongs to a coin Orivon supports itself.`
  return undefined
}
