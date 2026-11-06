// Which rules read a file: by its name first, so a font or a video is never opened, then by its first bytes. Everything the scan does not
// open is counted, and the README names the extensions.

import { imageFormatOf } from './images.js'
import type { ImageFormat } from './images.js'

/** Media, fonts, archives and code that is not text: not opened. The scan reads text, and the photos named below. */
const NOT_OPENED = new Set([
  'gif', 'ico', 'bmp', 'tif', 'tiff', 'avif', 'mp3', 'mp4', 'm4a', 'm4v', 'webm', 'ogg', 'ogv', 'oga', 'opus', 'wav', 'flac', 'aac', 'mov', 'avi', 'mkv',
  'woff', 'woff2', 'ttf', 'otf', 'eot', 'wasm', 'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'rar', 'pdf', 'bin', 'dat', 'glb', 'psd'
])
const IMAGE = new Set(['jpg', 'jpeg', 'jpe', 'jfif', 'png', 'webp', 'heic', 'heif'])
/** Bytes looked at to tell a file with an unknown extension from text. */
const SNIFF_BYTES = 8192

export type FileClass = 'not-opened' | 'image' | 'unknown'

const extensionOf = (path: string): string => {
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? '' : name.slice(dot + 1).toLowerCase()
}

/** What the name alone says: a file the scan never opens, a photo, or neither. */
export function classOfName (path: string): FileClass {
  const extension = extensionOf(path)
  if (NOT_OPENED.has(extension)) return 'not-opened'
  return IMAGE.has(extension) ? 'image' : 'unknown'
}

export type Content =
  | { readonly kind: 'image', readonly format: ImageFormat }
  | { readonly kind: 'text', readonly text: string }
  | { readonly kind: 'binary' }

/** What the bytes are: a photo of a format the scan reads, text (decoded as UTF-8), or other binary. A NUL in the first bytes is binary. */
export function contentOf (bytes: Uint8Array): Content {
  const format = imageFormatOf(bytes)
  if (format !== undefined) return { kind: 'image', format }
  if (bytes.subarray(0, SNIFF_BYTES).includes(0)) return { kind: 'binary' }
  return { kind: 'text', text: new TextDecoder('utf-8').decode(bytes) }
}
