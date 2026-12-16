// What a page held in EthFS is, once its stored text is read the way the web uploader writes it. An `eth://` address names a File by its
// pointer and carries no filename, so nothing says how the text is wrapped: it is read by what it is.

import { decodeBase64, gunzipBounded } from './encoding.js'
import { DEFAULT_LIMITS } from './limits.js'
import { EthfsRefused } from './refused.js'
import { SNIFF_BYTES, looksLikeHtml } from '../../../../protocols/resolution/sniff.js'

const GZIP_MAGIC = [0x1f, 0x8b]

/**
 * The file `stored` holds: base64 undone when the whole text is base64 in its one spelling, then gunzipped when what is left begins
 * as a gzip member. Any other text is the file's own bytes. Text that is entirely base64 is therefore always read as base64: a
 * publisher who wants raw bytes stores something that is not.
 */
export function fileOfStored (stored: Uint8Array, maxBytes: number = DEFAULT_LIMITS.maxDecodedBytes): Uint8Array {
  let unwrapped = stored
  try {
    unwrapped = decodeBase64(stored)
  } catch (error) {
    if (!(error instanceof EthfsRefused) || error.reason !== 'bad-encoding') throw error
  }
  return unwrapped.length >= GZIP_MAGIC.length && GZIP_MAGIC.every((byte, index) => unwrapped[index] === byte) ? gunzipBounded(unwrapped, maxBytes) : unwrapped
}

/** The media type of a file that has no name to take one from: HTML when it starts like a page, and nothing else is guessed. */
export function contentTypeOfFile (file: Uint8Array): string | undefined {
  return looksLikeHtml(file.subarray(0, SNIFF_BYTES)) ? 'text/html; charset=utf-8' : undefined
}
