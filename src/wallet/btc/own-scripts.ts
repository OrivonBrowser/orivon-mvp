// The scripts a person owns for one Bitcoin request: what the sheet counts as the person's own, and what the answer to the
// request may sign. Pure over the keys an Account gives, so the wallet's sheet and the Crypto's check of an answer read one set.
import { hex } from '@scure/base'
import { scriptOfKey } from './btc-address.js'
import { btcPath, KIND_OF_PURPOSE, schemeOfPurpose, type BtcPath } from './btc-paths.js'

/** The compressed public key an Account holds at a path, asked with a scheme; null when it will not say. */
export type ReadKey = (scheme: string, path: string) => Promise<Uint8Array | null>

/**
 * The receive and the change script of `request`'s own index, and the receive script of each of `receiveIndexes`, in the request's
 * account and coin: the keys are read from the Account, never taken from a PSBT. A key the Account does not give leaves its script out.
 */
export async function ownScripts (request: BtcPath, readKey: ReadKey, receiveIndexes: readonly number[] = []): Promise<Uint8Array[]> {
  const kind = KIND_OF_PURPOSE[request.purpose]
  const scheme = schemeOfPurpose(request.purpose)
  const paths = [...([0, 1] as const).map((chain) => btcPath({ ...request, chain })), ...receiveIndexes.map((index) => btcPath({ ...request, chain: 0, index }))]
  const found = new Map<string, Uint8Array>()
  for (const path of paths) {
    const key = await readKey(scheme, path)
    const script = key === null ? null : scriptOfKey(key, kind)
    if (script !== null) found.set(hex.encode(script), script)
  }
  return [...found.values()]
}
