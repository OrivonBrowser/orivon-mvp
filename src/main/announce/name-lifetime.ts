// The lifetime a page may ask for a name's record: a whole number of seconds up to a year, and the node's own default when it asks for none. A lifetime
// is the node's to keep, so only one a node declared it can make is asked of it: the default is never sent.

import { MAX_NAME_LIFETIME_SECONDS, NAME_LIFETIME_DEFAULT_SECONDS } from '../../protocols/verifier-host/keep-protocol.js'

/** The seconds the node is asked for, `undefined` when it is asked for none (the page named none, or named the default), or `'invalid'` for a lifetime no node is asked for. */
export function lifetimeAsked (asked: number | undefined): number | undefined | 'invalid' {
  if (asked === undefined || asked === NAME_LIFETIME_DEFAULT_SECONDS) return undefined
  return Number.isSafeInteger(asked) && asked >= 1 && asked <= MAX_NAME_LIFETIME_SECONDS ? asked : 'invalid'
}
