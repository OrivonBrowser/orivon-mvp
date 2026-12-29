// Runs the behaviour vectors of ETH_0_1 against any implementation of its Crypto. The vectors are signed by one key, so
// the adapter stands in for the rest of the wallet: an Account that signs what a Crypto prepares with that key, and a
// network that answers the chain and nothing else. A Crypto that needs more of the network than that fails its vector.
import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import type { ConformanceInvoke } from '../../../standards/conformance.js'
import type { CryptoOperation, CoreCrypto, CryptoRefusal, PlainValue } from '../../../wallet/crypto.js'
import { ETH_SCHEME, isEthPayloadType } from '../sign-payloads/eth.js'
import { signEthPayload } from '../sign-payloads/eth-sign.js'
import type { EthNetCall } from './eth-code.js'

/** The path of the one address the vectors sign with. */
export const CONFORMANCE_PATH = 'm/44\'/60\'/0\'/0/0'
/** The chain the vectors run on. */
export const CONFORMANCE_CHAIN = 1

/** The key of the vectors: the keccak-256 of the text "cow", a key published in the libraries' own test suites. */
export const conformanceKey = (): Uint8Array => keccak_256(new TextEncoder().encode('cow'))

/** The network of the run: it answers the chain and refuses every other read. */
export const conformanceNet: EthNetCall = async (fn) => {
  if (fn === 'chainId') return CONFORMANCE_CHAIN
  throw Object.assign(new Error(`the conformance network does not answer ${fn}`), { code: 'unavailable' })
}

const SIGNING = new Set(['signMessage', 'signTypedData', 'signTransaction'])

function rejection (reason: CryptoRefusal): Error {
  const code = reason === 'bad-arguments' || reason === 'unsupported-operation' || reason === 'sighash' ? 'invalid' : 'unavailable'
  return Object.assign(new Error(`refused: ${reason}`), { code })
}

/**
 * Calls of the ETH_0_1 functions on the Crypto `make` builds over the run's network. The Crypto is given the key at
 * `CONFORMANCE_PATH` by an Account that signs whatever payload it prepares, with the scheme the Crypto requires.
 */
export function ethConformanceInvoke (make: (net: EthNetCall) => CoreCrypto): ConformanceInvoke {
  const crypto = make(conformanceNet)
  const key = conformanceKey()
  const publicKey = secp256k1.getPublicKey(key, true)
  const source = async (): Promise<{ accountId: string, path: string, scheme: string, address: string }> => {
    const address = await crypto.addressFromKey(publicKey, { path: CONFORMANCE_PATH })
    if (address === null) throw rejection('failed')
    return { accountId: 'conformance', path: CONFORMANCE_PATH, scheme: crypto.requires.scheme, address }
  }
  return async (fn, args) => {
    if (fn === 'getAddresses') return [(await source()).address]
    if (fn === 'chainId') return conformanceNet('chainId', [])
    if (!SIGNING.has(fn)) throw rejection('unsupported-operation')
    const operation: CryptoOperation = { name: fn, args: args as readonly PlainValue[] }
    const from = await source()
    const prepared = await crypto.prepare(operation, from)
    if (!prepared.ok) throw rejection(prepared.reason)
    const { request } = prepared
    const signature = request.scheme === ETH_SCHEME && isEthPayloadType(request.payloadType) ? signEthPayload(request.payloadType, request.payload, key) : null
    if (signature === null) throw rejection('failed')
    const finished = await crypto.finish(operation, prepared.carry, signature)
    if (!finished.ok) throw rejection(finished.reason)
    return finished.result
  }
}
