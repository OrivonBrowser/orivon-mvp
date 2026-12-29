// The one place a served type comes from the bytes: a root that is itself a
// file has no name to take an extension from. The signatures are those of the
// WHATWG MIME Sniffing standard, kept to HTML and to what Chromium shows by
// itself; bytes that hold nothing binary, or open with a UTF-16 byte order mark,
// are plain text, as that standard says, and nothing else is guessed.

const SIGNATURES = [
  '<!DOCTYPE HTML', '<HTML', '<HEAD', '<SCRIPT', '<IFRAME', '<H1', '<DIV', '<FONT', '<TABLE', '<A', '<STYLE',
  '<TITLE', '<B', '<BODY', '<BR', '<P'
].map((signature) => new TextEncoder().encode(signature))
const COMMENT = new TextEncoder().encode('<!--')

/** The bytes a sniff reads. An MP4 whose `ftyp` box does not end inside them is not recognised. */
export const SNIFF_BYTES = 512

const isWhitespace = (byte: number): boolean => byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d || byte === 0x20

function matchesAt (bytes: Uint8Array, at: number, signature: Uint8Array, needsTerminator: boolean): boolean {
  if (at + signature.length + (needsTerminator ? 1 : 0) > bytes.length) return false
  for (let i = 0; i < signature.length; i++) {
    let byte = bytes[at + i]!
    if (byte >= 0x61 && byte <= 0x7a) byte -= 0x20
    if (byte !== signature[i]) return false
  }
  if (!needsTerminator) return true
  const next = bytes[at + signature.length]!
  return next === 0x20 || next === 0x3e
}

/** True when `bytes` start like an HTML document: optional BOM and whitespace, then a known tag or a comment. */
export function looksLikeHtml (bytes: Uint8Array): boolean {
  let at = 0
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) at = 3
  while (at < bytes.length && isWhitespace(bytes[at]!)) at++
  if (matchesAt(bytes, at, COMMENT, false)) return true
  return SIGNATURES.some((signature) => matchesAt(bytes, at, signature, true))
}

interface Signature {
  readonly type: string
  readonly at: ReadonlyArray<readonly [offset: number, text: string]>
}

// Each `text` is one byte per character. No signature here opens with `<`, a BOM or whitespace, so none of these files
// can also be read as the HTML above, and every type listed is one that runs nothing under `nosniff`.
const SHOWN: readonly Signature[] = [
  { type: 'image/x-icon', at: [[0, '\x00\x00\x01\x00']] },
  { type: 'image/x-icon', at: [[0, '\x00\x00\x02\x00']] },
  { type: 'image/bmp', at: [[0, 'BM']] },
  { type: 'image/gif', at: [[0, 'GIF87a']] },
  { type: 'image/gif', at: [[0, 'GIF89a']] },
  { type: 'image/webp', at: [[0, 'RIFF'], [8, 'WEBPVP']] },
  { type: 'image/png', at: [[0, '\x89PNG\r\n\x1a\n']] },
  { type: 'image/jpeg', at: [[0, '\xff\xd8\xff']] },
  { type: 'audio/mpeg', at: [[0, 'ID3']] },
  { type: 'application/ogg', at: [[0, 'OggS\x00']] },
  // The standard's `audio/wave`, under the name a `.wav` file is served with.
  { type: 'audio/wav', at: [[0, 'RIFF'], [8, 'WAVE']] },
  { type: 'application/pdf', at: [[0, '%PDF-']] }
]

function holds (bytes: Uint8Array, offset: number, text: string): boolean {
  if (offset + text.length > bytes.length) return false
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false
  }
  return true
}

/** The standard's "signature for MP4": an `ftyp` box, whole within `bytes`, naming an `mp4` brand. */
function isMp4 (bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false
  const boxSize = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0)
  if (bytes.length < boxSize || boxSize % 4 !== 0 || !holds(bytes, 4, 'ftyp')) return false
  if (holds(bytes, 8, 'mp4')) return true
  for (let at = 16; at < boxSize; at += 4) {
    if (holds(bytes, at, 'mp4')) return true
  }
  return false
}

/** The standard's "signature for WebM": an EBML header whose DocType element, near the start, says `webm`. */
function isWebm (bytes: Uint8Array): boolean {
  if (!holds(bytes, 0, '\x1a\x45\xdf\xa3')) return false
  for (let i = 4; i < bytes.length && i < 38; i++) {
    if (!holds(bytes, i, '\x42\x82')) continue
    let at = i + 2
    if (at >= bytes.length) return false
    // The element's size is a variable-length integer, as long as its first byte's leading zeros plus one.
    at += Math.min(Math.clz32(bytes[at]!) - 23, 8)
    while (bytes[at] === 0) at++
    if (holds(bytes, at, 'webm')) return true
  }
  return false
}

/** The standard's "binary data byte": a control character no text holds, tab, line feed, form feed, carriage return and escape aside. */
const isBinary = (byte: number): boolean => byte <= 0x08 || byte === 0x0b || (byte >= 0x0e && byte <= 0x1a) || (byte >= 0x1c && byte <= 0x1f)

/** The type a nameless root is served with, or undefined to leave it `application/octet-stream`. HTML is asked first, and plain text last: SVG, XML and script are then text too, which `nosniff` runs none of. */
export function sniffRootType (bytes: Uint8Array): string | undefined {
  if (looksLikeHtml(bytes)) return 'text/html; charset=utf-8'
  const shown = SHOWN.find(({ at }) => at.every(([offset, text]) => holds(bytes, offset, text)))
  if (shown !== undefined) return shown.type
  if (isMp4(bytes)) return 'video/mp4'
  if (isWebm(bytes)) return 'video/webm'
  // UTF-16 text is half zero bytes: its byte order mark says it is text, as the standard has it.
  if (holds(bytes, 0, '\xff\xfe') || holds(bytes, 0, '\xfe\xff')) return 'text/plain; charset=utf-8'
  return bytes.some(isBinary) ? undefined : 'text/plain; charset=utf-8'
}
