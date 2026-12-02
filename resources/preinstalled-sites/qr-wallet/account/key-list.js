// The paths this Account serves, in the grammar of its manifest's key lists, and what a stored key can serve under them. The browser
// refuses a path outside the lists before it asks; the host refuses it too, because a different wallet would not. `test/key-list.test.ts`
// holds KEY_LISTS equal to orivon.json and every answer here equal to the browser's own reading of the same lists.

export const ECDSA = 'secp256k1-ecdsa'
export const SCHNORR = 'secp256k1-schnorr'

/** The key lists of the manifest's two descriptors. */
export const KEY_LISTS = {
  [ECDSA]: [
    "m/44'/60'/0'/0/{0-*}",
    "m/44'/60'/0'/{0-*}",
    "m/84'/{0-1}'/0'/{0-1}/{0-*}",
    "m/49'/{0-1}'/0'/{0-1}/{0-*}",
    "m/44'/{0-1}'/0'/{0-1}/{0-*}",
    "m/86'/{0-1}'/0'/{0-1}/{0-*}"
  ],
  [SCHNORR]: ["m/86'/{0-1}'/0'/{0-1}/{0-*}"]
}

export const HARDENED = 2 ** 31
const MAX_PATH_TEXT = 1024
const MAX_DEPTH = 255
const INDEX = /^(0|[1-9][0-9]{0,9})$/
const RANGE = /^\{(0|[1-9][0-9]{0,9})-(0|[1-9][0-9]{0,9}|\*)\}('?)$/

/** @typedef {{ index: number, hardened: boolean }} Segment */

function indexOf (text) {
  if (!INDEX.test(text)) return null
  const value = Number(text)
  return value < HARDENED ? value : null
}

/**
 * A concrete path as segments: `m`, then decimal indexes below 2^31 with no leading zero, each with or without a trailing `'`.
 * @returns {Segment[] | null} null for anything else
 */
export function parsePath (text) {
  if (typeof text !== 'string' || text.length > MAX_PATH_TEXT) return null
  if (text === 'm') return []
  if (!text.startsWith('m/')) return null
  const parts = text.slice(2).split('/')
  if (parts.length > MAX_DEPTH) return null
  const segments = []
  for (const part of parts) {
    const hardened = part.endsWith("'")
    const index = indexOf(hardened ? part.slice(0, -1) : part)
    if (index === null) return null
    segments.push({ index, hardened })
  }
  return segments
}

/** One key-list entry as segments `{ lo, hi, hardened }`: a literal index, or `{a-b}` and `{a-*}`. The lists above use nothing else. */
function patternOf (text) {
  const parts = text.slice(2).split('/')
  return parts.map((part) => {
    const range = RANGE.exec(part)
    if (range !== null) return { lo: indexOf(range[1]), hi: range[2] === '*' ? HARDENED - 1 : indexOf(range[2]), hardened: range[3] === "'" }
    const hardened = part.endsWith("'")
    const index = indexOf(hardened ? part.slice(0, -1) : part)
    if (index === null) throw new Error(`key list entry ${text} is not in the grammar this host reads`)
    return { lo: index, hi: index, hardened }
  })
}

const PATTERNS = Object.fromEntries(Object.entries(KEY_LISTS).map(([scheme, list]) => [scheme, list.map(patternOf)]))
const fits = (pattern, segment) => pattern.hardened === segment.hardened && segment.index >= pattern.lo && segment.index <= pattern.hi

/** Whether `path` is one of the paths the scheme's key list names. */
export function servedPath (scheme, path) {
  const segments = parsePath(path)
  if (segments === null || !(scheme in PATTERNS)) return false
  return PATTERNS[scheme].some((pattern) => pattern.length === segments.length && pattern.every((part, at) => fits(part, segments[at])))
}

/**
 * Whether a key at `path` can serve some path of the scheme's list: `path` is that path or a leading part of it, and every step left
 * is unhardened, because a public key derives no hardened child.
 */
export function servedUnder (scheme, path) {
  const segments = parsePath(path)
  if (segments === null || !(scheme in PATTERNS)) return false
  return PATTERNS[scheme].some((pattern) => pattern.length >= segments.length &&
    segments.every((segment, at) => fits(pattern[at], segment)) && pattern.slice(segments.length).every((part) => !part.hardened))
}

/** What a key at an account-level path serves: `ethereum` (44'/60'), or the script kind of the Bitcoin purpose (BIP-44, 49, 84, 86). */
export function kindOf (path) {
  const segments = parsePath(path)
  if (segments === null || segments.length < 2 || !segments[0].hardened || !segments[1].hardened) return null
  const [purpose, coin] = segments
  if (purpose.index === 44 && coin.index === 60) return 'ethereum'
  if (coin.index !== 0 && coin.index !== 1) return null
  return { 44: 'pkh', 49: 'sh(wpkh)', 84: 'wpkh', 86: 'tr' }[purpose.index] ?? null
}

/** `segments` as the registry writes a path, `m/84'/0'/0'`. */
export function pathText (segments) {
  return ['m', ...segments.map(({ index, hardened }) => `${String(index)}${hardened ? "'" : ''}`)].join('/')
}
