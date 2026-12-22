// Which outputs of a request are the person's own, read from the keys the wallet asked the Account for and never from the transaction's own claims: each key pays to the script of the kind
// its path's purpose names. Pure.
import { hex } from '@scure/base'
import type { AnsweredKey } from '../../../wallet/crypto.js'
import { scriptOfKey } from '../../../wallet/btc/btc-address.js'
import { KIND_OF_PURPOSE, parseBtcPath } from '../../../wallet/btc/btc-paths.js'
import type { KeyAsk } from '../../../wallet/btc/own-scripts.js'

/** The hex of each script the given keys pay to. */
export function ownedScripts (keys: readonly AnsweredKey[]): ReadonlySet<string> {
  const found = new Set<string>()
  for (const { path, publicKey } of keys) {
    const parts = parseBtcPath(path)
    const script = parts === null ? null : scriptOfKey(publicKey, KIND_OF_PURPOSE[parts.purpose])
    if (script !== null) found.add(hex.encode(script))
  }
  return found
}

/** The key among `keys` that was asked for as `ask`, or undefined. */
export const keyOf = (keys: readonly AnsweredKey[], ask: KeyAsk): Uint8Array | undefined =>
  keys.find((key) => key.scheme === ask.scheme && key.path === ask.path)?.publicKey
