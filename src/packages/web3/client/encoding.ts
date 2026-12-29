// ERC-7618: a body that carries a Content-Encoding is served with the header and its bytes as they are; the browser's sandboxed
// network service undoes the encoding, never this client. All the client does is check the value names encodings a browser undoes,
// so that a page never reaches the person still compressed in a way nothing can read.

import { Web3Error } from './errors.js'
import { LIMITS } from './limits.js'

/** The encodings Chromium undoes. `identity` and an empty value mean none. */
const KNOWN = new Set(['gzip', 'deflate', 'br', 'zstd'])

/**
 * The Content-Encoding value to serve, lower-cased and trimmed, or undefined for none. A list names the encodings in the order they
 * were applied; one that is not known, or a list past `LIMITS.encodings`, is an `unsupported-encoding` error.
 */
export function checkContentEncoding (header: string | undefined): string | undefined {
  const names = (header ?? '').split(',').map((name) => name.trim().toLowerCase()).filter((name) => name !== '' && name !== 'identity')
  if (names.length === 0) return undefined
  if (names.length > LIMITS.encodings) throw new Web3Error('unsupported-encoding', { reason: 'too-many', limit: LIMITS.encodings })
  for (const name of names) {
    if (!KNOWN.has(name)) throw new Web3Error('unsupported-encoding', { encoding: name.slice(0, 32), reason: 'unknown' })
  }
  return names.join(', ')
}
