// Whether bytes are a serialized Bitcoin transaction, read structurally: a version, one or more inputs, one or more outputs, the witnesses when the transaction has them, a
// lock time, and not a byte more or less. It judges the form and nothing else (no script, no signature, no amount), so no transaction a network accepts is refused. The node
// asks it before a broadcast, so what cannot be a transaction is refused here and never sent to a server.

const VERSION_BYTES = 4
const OUTPOINT_BYTES = 36
const SEQUENCE_BYTES = 4
const AMOUNT_BYTES = 8
const LOCK_TIME_BYTES = 4

export function isSerializedTransaction (bytes: Uint8Array): boolean {
  let at = 0
  const take = (count: number): boolean => {
    if (at + count > bytes.length) return false
    at += count
    return true
  }
  /** A length or a count: one byte, or a marker byte and then 2, 4 or 8 bytes, least significant first. */
  const compactSize = (): number | undefined => {
    const first = bytes[at]
    if (first === undefined) return undefined
    at += 1
    if (first < 0xfd) return first
    const width = first === 0xfd ? 2 : first === 0xfe ? 4 : 8
    if (at + width > bytes.length) return undefined
    let value = 0
    for (let place = width - 1; place >= 0; place--) value = value * 256 + (bytes[at + place] as number)
    at += width
    return Number.isSafeInteger(value) ? value : undefined
  }
  const takeSized = (): boolean => {
    const length = compactSize()
    return length !== undefined && take(length)
  }
  if (!take(VERSION_BYTES)) return false
  const witnesses = bytes[at] === 0 && bytes[at + 1] === 1
  if (witnesses) at += 2
  const inputs = compactSize()
  if (inputs === undefined || inputs === 0) return false
  for (let input = 0; input < inputs; input++) if (!take(OUTPOINT_BYTES) || !takeSized() || !take(SEQUENCE_BYTES)) return false
  const outputs = compactSize()
  if (outputs === undefined || outputs === 0) return false
  for (let output = 0; output < outputs; output++) if (!take(AMOUNT_BYTES) || !takeSized()) return false
  if (witnesses) {
    for (let input = 0; input < inputs; input++) {
      const items = compactSize()
      if (items === undefined) return false
      for (let item = 0; item < items; item++) if (!takeSized()) return false
    }
  }
  return take(LOCK_TIME_BYTES) && at === bytes.length
}
