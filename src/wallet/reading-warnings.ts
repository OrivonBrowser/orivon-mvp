// What the browser's own reading of a signing request warns of, in one table by payload type. A decoder declares the
// warnings it gives for its payload types when it loads, and the screening reads the table by the request's type,
// so the screening names no coin and a new coin adds one declaration beside its decoder. The sheet draws these as
// the browser's cautions, whatever an installed Crypto says of the same request.
import type { BtcDecoderContext } from './btc/btc-decoder.js'

/** What only the wallet knows when a request is read. A reader takes the part its payload type needs and ignores the rest. */
export interface ReadingScope {
  readonly btc?: BtcDecoderContext
}

/** The warnings of one payload, each once and as a plain sentence; none for a payload that has nothing to warn of. */
export type ReadingWarnings = (payload: Uint8Array, scope: ReadingScope) => readonly string[]

const byPayloadType = new Map<string, ReadingWarnings>()

/** Declares the warnings of `read` for each of `payloadTypes`; throws when a type already has them, so two decoders never claim one type. */
export function declareReadingWarnings (payloadTypes: readonly string[], read: ReadingWarnings): void {
  for (const payloadType of payloadTypes) {
    if (byPayloadType.has(payloadType)) throw new Error(`reading warnings for ${JSON.stringify(payloadType)} are already declared`)
    byPayloadType.set(payloadType, read)
  }
}

/** The warnings of the browser's reading of `payload` as a request of `payloadType`: none for a type that declared none, and none when its reader throws. */
export function readingWarningsOf (payloadType: string, payload: Uint8Array, scope: ReadingScope): readonly string[] {
  const read = byPayloadType.get(payloadType)
  if (read === undefined) return []
  try {
    return read(payload, scope)
  } catch {
    return []
  }
}
