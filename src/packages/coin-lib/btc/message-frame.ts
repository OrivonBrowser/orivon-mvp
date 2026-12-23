// The bytes of a BIP-322 signing request, shared by the decoder that shows them and the handler that signs them.

const MAX_MESSAGE_BYTES = 65_536
const NEWLINE = 0x0a

/**
 * The bytes of a BIP-322 request: the address the signature is for, a line feed, then the message. The decoder reads
 * the same frame, so the address the person confirms is the one signed for.
 */
export function messagePayload (address: string, message: Uint8Array): Uint8Array {
  const head = new TextEncoder().encode(address)
  const out = new Uint8Array(head.length + 1 + message.length)
  out.set(head)
  out[head.length] = NEWLINE
  out.set(message, head.length + 1)
  return out
}

export interface MessageFrame {
  readonly address: string
  readonly message: Uint8Array
}

/** The address and message of a BIP-322 payload, or null when the bytes are not that frame. */
export function readMessagePayload (payload: Uint8Array): MessageFrame | null {
  const split = payload.indexOf(NEWLINE)
  if (split < 1 || payload.length - split - 1 > MAX_MESSAGE_BYTES) return null
  try {
    return { address: new TextDecoder('utf-8', { fatal: true }).decode(payload.subarray(0, split)), message: payload.subarray(split + 1) }
  } catch {
    return null
  }
}
