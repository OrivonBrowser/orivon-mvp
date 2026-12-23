// What a PSBT says of the inputs the person owns: which receive indexes of the person's own it spends, and whether an input of the person's names a hash type the wallet signs none of. The
// wallet asks both of every Bitcoin request it is about to show, whichever Crypto built it, because both rest on keys only the Account gives and on indexes only the wallet knows.
import { hex } from '@scure/base'
import { scriptOfKey } from './btc-address.js'
import { parseBtcPath, sameAccount } from './btc-paths.js'
import { derivationsOf, readPsbt, signsHashType, viewInputs } from './psbt-inspect.js'

/**
 * The indexes of `allowed` that an input of the PSBT names the receive key of, in the account of `path`: all the signer is asked to sign beside the request's own index, once and in
 * order. None when the path is no Bitcoin one, the PSBT is unreadable, or no index is allowed.
 */
export function namedOwnIndexes (payload: Uint8Array, path: string, allowed: readonly number[]): number[] {
  const tx = readPsbt(payload)
  const requested = parseBtcPath(path)
  if (tx === null || requested === null || allowed.length === 0) return []
  const wanted = new Set(allowed)
  const named = new Set<number>()
  for (let at = 0; at < tx.inputsLength; at += 1) {
    const origins = derivationsOf(tx.getInput(at))
    for (const entry of [...origins.ecdsa, ...origins.taproot]) {
      const parts = parseBtcPath(entry.path)
      if (parts !== null && parts.chain === 0 && sameAccount(parts, requested) && wanted.has(parts.index)) named.add(parts.index)
    }
  }
  return [...named].sort((a, b) => a - b)
}

/**
 * Whether an input the wallet would sign for this request names a hash type it signs none of. Such an input pays to a script of the person's (`owns`) and lists the key origin of the
 * key that pays to it: the two things the signer and the judging of an answer both ask before a signature counts. An input without them is not the wallet's to sign, so the hash type it
 * names is the page's own.
 */
export function namesUnsignedHashType (payload: Uint8Array, owns: (script: Uint8Array) => boolean): boolean {
  const tx = readPsbt(payload)
  if (tx === null) return false
  return viewInputs(tx).some((view) => {
    const kind = view.kind
    if (view.script === null || (kind !== 'p2wpkh' && kind !== 'p2tr') || signsHashType(kind, view.sighashType)) return false
    if (!owns(view.script)) return false
    const script = hex.encode(view.script)
    const origins = derivationsOf(tx.getInput(view.index))
    return (kind === 'p2wpkh' ? origins.ecdsa : origins.taproot).some((entry) => {
      const paid = scriptOfKey(entry.publicKey, kind)
      return paid !== null && hex.encode(paid) === script
    })
  })
}
