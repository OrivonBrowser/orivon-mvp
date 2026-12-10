// A folder as the tar archive the Swarm node's `/bzz` takes for a collection (`Swarm-Collection: true`): one regular file per entry, its path
// the entry's name, so the manifest the node builds holds exactly the folder's files. A ustar archive with fixed owner, mode and time, files in
// the order of their paths, so the same folder is the same bytes and so the same reference.

export interface TarFile {
  /** The path inside the folder, with no leading slash. */
  readonly path: string
  readonly bytes: Uint8Array
}

/** The index document a collection names, and the page it is served for a path it does not hold. */
export const INDEX_DOCUMENT = 'index.html'
export const ERROR_DOCUMENT = '404.html'

const BLOCK = 512
const NAME_BYTES = 100
const PREFIX_BYTES = 155
/** The longest path ustar can hold, split into a prefix and a name at a slash. */
export const MAX_PATH_BYTES = PREFIX_BYTES + 1 + NAME_BYTES
const encoder = new TextEncoder()
const DOT_SEGMENT = /(?:^|\/)\.\.?(?:\/|$)/
const NOT_A_PATH = /[\x00-\x1f\x7f\\]|\/\/|^\/|\/$/

/** Why `path` cannot be an entry of the archive, or undefined when it can. */
export function pathProblem (path: string): string | undefined {
  if (path === '') return 'a file with no name'
  if (NOT_A_PATH.test(path) || DOT_SEGMENT.test(path)) return 'a file whose path is not a plain relative path'
  return splitPath(encoder.encode(path)) === undefined ? `a file whose path is longer than ${String(MAX_PATH_BYTES)} bytes` : undefined
}

/** The prefix and name a path is written as, or undefined when no split at a slash fits both fields. */
function splitPath (path: Uint8Array): { readonly prefix: Uint8Array, readonly name: Uint8Array } | undefined {
  if (path.length <= NAME_BYTES) return { prefix: new Uint8Array(0), name: path }
  if (path.length > MAX_PATH_BYTES) return undefined
  for (let at = path.length - 1; at > 0; at--) {
    if (path[at] !== 0x2f) continue
    const [prefix, name] = [path.subarray(0, at), path.subarray(at + 1)]
    if (name.length <= NAME_BYTES && prefix.length <= PREFIX_BYTES && name.length > 0) return { prefix, name }
  }
  return undefined
}

function octal (value: number, width: number): Uint8Array {
  const text = value.toString(8).padStart(width - 1, '0')
  if (text.length > width - 1) throw new RangeError('a file too large for the archive header')
  return encoder.encode(`${text}\0`)
}

function header (path: Uint8Array, size: number): Uint8Array {
  const split = splitPath(path)
  if (split === undefined) throw new RangeError('a path too long for the archive')
  const block = new Uint8Array(BLOCK)
  block.set(split.name, 0)
  block.set(encoder.encode('0000644\0'), 100)
  block.set(encoder.encode('0000000\0'), 108)
  block.set(encoder.encode('0000000\0'), 116)
  block.set(octal(size, 12), 124)
  block.set(octal(0, 12), 136)
  block.fill(0x20, 148, 156)
  block[156] = 0x30
  block.set(encoder.encode('ustar\0'), 257)
  block.set(encoder.encode('00'), 263)
  block.set(encoder.encode('0000000\0'), 329)
  block.set(encoder.encode('0000000\0'), 337)
  block.set(split.prefix, 345)
  let sum = 0
  for (const byte of block) sum += byte
  block.set(encoder.encode(`${sum.toString(8).padStart(6, '0')}\0 `), 148)
  return block
}

const padded = (size: number): number => Math.ceil(size / BLOCK) * BLOCK

/** The size of the archive of files of these sizes: a header and the padded bytes of each, and two empty blocks at the end. */
export function tarLength (sizes: readonly number[]): number {
  return sizes.reduce((sum, size) => sum + BLOCK + padded(size), 0) + 2 * BLOCK
}

/** Whether the folder names the document a visitor is served for its root: `index.html` at the top. */
export const hasIndexDocument = (paths: readonly string[]): boolean => paths.includes(INDEX_DOCUMENT)
export const hasErrorDocument = (paths: readonly string[]): boolean => paths.includes(ERROR_DOCUMENT)

/** The archive of `files`. Throws a RangeError for a path that cannot be an entry or that two files share. */
export function tarOf (files: readonly TarFile[]): Uint8Array {
  const ordered = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  const out = new Uint8Array(tarLength(ordered.map((file) => file.bytes.length)))
  let at = 0
  let previous: string | undefined
  for (const file of ordered) {
    const problem = pathProblem(file.path)
    if (problem !== undefined) throw new RangeError(problem)
    if (file.path === previous) throw new RangeError('two files with one path')
    previous = file.path
    out.set(header(encoder.encode(file.path), file.bytes.length), at)
    out.set(file.bytes, at + BLOCK)
    at += BLOCK + padded(file.bytes.length)
  }
  return out
}
