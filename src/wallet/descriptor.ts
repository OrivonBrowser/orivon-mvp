// What an Account says it can do, checked beyond the shape the manifest reader already enforced. The type is the
// contract's `AccountDescriptor`; there is no second one here.

import type { AccountDescriptor } from '../contracts/index.js'
import { parseStandardCode } from '../broker/policy/standard-code.js'
import { CIPHER_SCHEME } from './account.js'
import { parseKeyPattern } from './key-list.js'

export type { AccountAlgorithm, AccountContext, AccountDescriptor, AccountKey } from '../contracts/index.js'

const WORD = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
const MAX_CAPABILITIES = 32
const MAX_PATTERNS = 32
const MAX_PAYLOAD = 2 ** 30
const HOLDERS: readonly string[] = ['here', 'device', 'elsewhere']

export type DescriptorProblem =
  | 'bad-algorithm'
  | 'bad-key-list'
  | 'bad-holder'
  | 'transport-without-elsewhere'
  | 'elsewhere-without-transport'
  | 'transport-not-network'
  | 'bad-payload-size'

/** Whether a standard code is a network code: its name ends in the `NET` segment (`BTC_NET_0_1`, `NOSTR_NET_0_1`). */
export function isNetworkCode (code: string): boolean {
  const parsed = parseStandardCode(code)
  const segments = parsed?.name.split('_') ?? []
  return segments.length > 1 && segments[segments.length - 1] === 'NET'
}

/**
 * The first thing wrong with a descriptor, or null. A key held somewhere else names the one network code it reaches
 * the key through; a key held here or on a device names none, because an Account that holds keys has no network.
 */
export function descriptorProblem (descriptor: AccountDescriptor): DescriptorProblem | null {
  const { algorithm, key, context } = descriptor
  if (!WORD.test(algorithm.mode) || !WORD.test(algorithm.scheme) || algorithm.capabilities.length > MAX_CAPABILITIES ||
    !algorithm.capabilities.every((capability) => WORD.test(capability))) return 'bad-algorithm'
  if (key.keyList.length > MAX_PATTERNS || !key.keyList.every((pattern) => parseKeyPattern(pattern) !== null)) return 'bad-key-list'
  if (!HOLDERS.includes(key.held)) return 'bad-holder'
  if (key.transport !== undefined && key.held !== 'elsewhere') return 'transport-without-elsewhere'
  if (key.transport === undefined && key.held === 'elsewhere') return 'elsewhere-without-transport'
  if (key.transport !== undefined && !isNetworkCode(key.transport)) return 'transport-not-network'
  if (!Number.isInteger(context.maxPayloadSize) || context.maxPayloadSize < 1 || context.maxPayloadSize > MAX_PAYLOAD) return 'bad-payload-size'
  return null
}

/** Whether the descriptor lists the cipher scheme as a capability, which is the only thing that makes an Account answer `accountCipher`. */
export function offersCipher (descriptor: AccountDescriptor): boolean {
  return descriptor.algorithm.capabilities.includes(CIPHER_SCHEME)
}
