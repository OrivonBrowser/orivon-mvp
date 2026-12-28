// The scripts a person owns for one Bitcoin request: what the sheet counts as the person's own, and what the answer to the
// request may sign. Pure over the keys an Account gives, so the wallet's sheet and the Crypto's check of an answer read one set.
import { hex } from '@scure/base'
import { scriptOfKey } from './btc-address.js'
import { btcPath, KIND_OF_PURPOSE, schemeOfPurpose, type BtcPath } from './btc-paths.js'

/** The compressed public key an Account holds at a path, asked with a scheme; null when it will not say. */
export type ReadKey = (scheme: string, path: string) => Promise<Uint8Array | null>

/**
 * A key the wallet already asked the Account for in this call: the key it gave, null when it gave none, undefined when the wallet never asked. Reading it asks nobody, so a
 * check that reads keys this way cannot be refused by an Account, or fail because of one.
 */
export type PinnedKey = (scheme: string, path: string) => Uint8Array | null | undefined

/** One key a check reads: the scheme it is asked with and the path it is asked at. */
export interface KeyAsk {
  readonly scheme: string
  readonly path: string
}

/** The keys that make the scripts a request's person owns: the receive and the change key of its own index, and the receive key of each index it names. */
export function ownKeyAsks (request: BtcPath, receiveIndexes: readonly number[] = []): KeyAsk[] {
  const scheme = schemeOfPurpose(request.purpose)
  const paths = [...([0, 1] as const).map((chain) => btcPath({ ...request, chain })), ...receiveIndexes.map((index) => btcPath({ ...request, chain: 0, index }))]
  return paths.map((path) => ({ scheme, path }))
}

/**
 * The receive and the change script of `request`'s own index, and the receive script of each of `receiveIndexes`, in the request's
 * account and coin: the keys are read from the Account, never taken from a PSBT. A key the Account does not give leaves its script out.
 */
export async function ownScripts (request: BtcPath, readKey: ReadKey, receiveIndexes: readonly number[] = []): Promise<Uint8Array[]> {
  const kind = KIND_OF_PURPOSE[request.purpose]
  const found = new Map<string, Uint8Array>()
  for (const { scheme, path } of ownKeyAsks(request, receiveIndexes)) {
    const key = await readKey(scheme, path)
    const script = key === null ? null : scriptOfKey(key, kind)
    if (script !== null) found.set(hex.encode(script), script)
  }
  return [...found.values()]
}

/**
 * The scripts `ownScripts` found, read from the keys the wallet pinned and asking nobody: a key the Account gave no key for leaves its script out, as it left it out of the
 * sheet. Null when a key was never asked for, because then the set is not the one the person was shown and the request cannot be judged.
 */
export function pinnedScripts (request: BtcPath, pinned: PinnedKey, receiveIndexes: readonly number[] = []): Uint8Array[] | null {
  const kind = KIND_OF_PURPOSE[request.purpose]
  const found = new Map<string, Uint8Array>()
  for (const { scheme, path } of ownKeyAsks(request, receiveIndexes)) {
    const key = pinned(scheme, path)
    if (key === undefined) return null
    const script = key === null ? null : scriptOfKey(key, kind)
    if (script !== null) found.set(hex.encode(script), script)
  }
  return [...found.values()]
}
