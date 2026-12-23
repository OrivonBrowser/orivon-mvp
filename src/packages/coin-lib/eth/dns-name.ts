// A DNS wire-format name (the way ENS spells a name inside a `bytes`) read into a dotted name. Pure, and with no imports: a Web3 Score
// provider's `show` hint names the parameters it applies to (docs/architecture/web3-score-provider.md section Functions).

/** The whole name, its length bytes and the ending zero included. */
export const MAX_DNS_NAME_BYTES = 255
export const MAX_DNS_LABEL_BYTES = 63
const DOT = 0x2e
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function labelText (bytes: Uint8Array): string | undefined {
  if (bytes.includes(DOT)) return undefined
  try {
    return UTF8.decode(bytes)
  } catch {
    return undefined
  }
}

/**
 * The dotted name `wire` holds, or undefined when it is not one: labels of 1 to 63 bytes in at most 255 bytes, ended by one zero byte with
 * nothing after it. A label that is not UTF-8 text, or holds a dot (which the dotted form could not tell from two labels), is refused too.
 * A name of no label is the root, the empty text. The text is the data's own, unclean: a caller draws it as it draws any site's text.
 */
export function readDnsName (wire: Uint8Array): string | undefined {
  if (wire.length === 0 || wire.length > MAX_DNS_NAME_BYTES) return undefined
  const labels: string[] = []
  let at = 0
  for (;;) {
    const size = wire[at]
    if (size === undefined) return undefined
    if (size === 0) return at === wire.length - 1 ? labels.join('.') : undefined
    if (size > MAX_DNS_LABEL_BYTES || at + 1 + size >= wire.length) return undefined
    const label = labelText(wire.subarray(at + 1, at + 1 + size))
    if (label === undefined) return undefined
    labels.push(label)
    at += 1 + size
  }
}
