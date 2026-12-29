// A grant that reaches public addresses alone must not say what else a name resolves to: a name with only addresses
// the app may not reach is answered as one that does not exist.

import { fail } from '../errors.js'
import { classifyAddress } from '../policy/address.js'
import { normalizeHost } from '../policy/canonical-host.js'
import { isLoopbackTarget } from '../policy/connect-routed.js'
import type { ConnectDenialReason } from '../policy/connect.js'
import type { OrivonError } from '../../contracts/index.js'

/** The code Chromium's resolver gives a name that does not exist (../../main/privacy/chromium-resolver.ts). */
export const NAME_NOT_FOUND = 'net::ERR_NAME_NOT_RESOLVED'

/** In the words the resolver uses for a missing name, so the two read the same. */
export function nameNotFound (host: string): OrivonError {
  return fail('unreachable', `could not resolve ${normalizeHost(host)}`, undefined, NAME_NOT_FOUND)
}

/** The refusals `checkConnect` reaches only after it has resolved a name. */
const AFTER_RESOLVING: ReadonlySet<ConnectDenialReason> = new Set(['no-pattern-match', 'empty-resolution', 'too-many-answers', 'bad-answer', 'own-address'])

/** Whether a refusal tells something of what `host` resolves to. An address or `localhost`, which the app names itself, does not. */
export function refusedForItsAddresses (host: string, reason: ConnectDenialReason): boolean {
  return AFTER_RESOLVING.has(reason) && !isLoopbackTarget(host) && classifyAddress(normalizeHost(host)) === 'unparseable'
}
