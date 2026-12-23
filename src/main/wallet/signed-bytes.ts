// The bytes the browser may put on a network by itself: what an Account's signature was finished into for one of the browser's own payments in this launch, and what the payments file
// held of the launches before. Only a digest of each is kept, under the coin it is of. Nothing a site had signed is ever here: a site sends its own, under its own grant.
import { createHash } from 'node:crypto'
import { PAYMENTS_PRINCIPAL } from '../../broker/policy/principal.js'
import type { PlainValue } from '../../wallet/crypto.js'
import type { ServedParties } from '../standards/standard-router.js'

export interface SignedBytes {
  /**
   * Takes the transaction in `result`, the answer of a signature its Crypto named a transaction of `code` (`sent` of `finish`), when the call `parties` made it in is one of the browser's own
   * payments. Any other is left out.
   */
  readonly finished: (code: string, result: PlainValue, parties: Pick<ServedParties, 'caller' | 'internal'> | undefined) => void
  /** Takes the transaction of a payment as the payments file held it at the launch, in lower-case hex. Only the code that reads that file calls it. */
  readonly readBack: (code: string, raw: string) => void
  readonly has: (code: string, transaction: Uint8Array) => boolean
}

const HEX = /^(?:[0-9a-f]{2})+$/

/** The bytes of lower-case hex text with nothing in front, the form a payment keeps its transaction in; undefined for anything else. */
export const bytesOfHex = (value: unknown): Uint8Array | undefined => typeof value === 'string' && HEX.test(value) ? Uint8Array.from(Buffer.from(value, 'hex')) : undefined

const keyOf = (code: string, transaction: Uint8Array): string => `${code}\n${createHash('sha256').update(transaction).digest('hex')}`

/** The byte strings an answer carries: itself, or its own members, as bytes or as hex text. Which member of an answer is the transaction is the coin's to know. */
function bytesIn (result: PlainValue): readonly Uint8Array[] {
  const members = typeof result === 'object' && result !== null && !Array.isArray(result) && !(result instanceof Uint8Array) ? Object.values(result as Record<string, PlainValue>) : [result]
  return members.flatMap((each) => {
    const bytes = each instanceof Uint8Array ? each : bytesOfHex(each)
    return bytes === undefined || bytes.length === 0 ? [] : [bytes]
  })
}

export function createSignedBytes (): SignedBytes {
  const known = new Set<string>()
  return {
    finished (code, result, parties) {
      if (parties?.internal !== true || parties.caller !== PAYMENTS_PRINCIPAL) return
      for (const bytes of bytesIn(result)) known.add(keyOf(code, bytes))
    },
    readBack (code, raw) {
      const bytes = bytesOfHex(raw)
      if (bytes !== undefined) known.add(keyOf(code, bytes))
    },
    has: (code, transaction) => known.has(keyOf(code, transaction))
  }
}

const made = new WeakMap<object, SignedBytes>()

/** The one record of this process, made the first time it is asked for. */
export function signedBytesOf (ctx: object): SignedBytes {
  const have = made.get(ctx) ?? createSignedBytes()
  made.set(ctx, have)
  return have
}
