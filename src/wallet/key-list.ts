// The one grammar a derivation path is read in: an Account's `keyList` patterns, an Address list's template and the
// concrete paths a request names. Every reader of a path in the wallet goes through here.
//
//   path      m/44'/60'/0'/0/5            decimal indexes below 2^31, a trailing ' for hardened
//   pattern   m/44'/60'/0'/0/{0-*}        {a-b} and {a-*} are one segment; {*} as the last segment spans one or more
//                                         segments of either kind; {0-*}' ranges over hardened indexes
//   template  m/44'/60'/0'/0/{i}          exactly one {i} or {i}', read as {0-*} or {0-*}'

/** The most characters an Address list's path template may have, whoever says it: the list's answer, its manifest or the build. */
export const MAX_TEMPLATE = 256

/** The first hardened index. An unhardened index at or above it is refused, never read as the hardened index it aliases. */
export const HARDENED = 2 ** 31

/** Most segments below `m`. */
export const MAX_DEPTH = 255

const MAX_PATH_TEXT = 4096
const MAX_PATTERN_TEXT = 256
const INDEX = /^(?:0|[1-9][0-9]{0,9})$/
const RANGE = /^\{(0|[1-9][0-9]{0,9})-(0|[1-9][0-9]{0,9}|\*)\}('?)$/
const SLOT = /^\{i\}('?)$/

export interface PathSegment {
  readonly index: number
  readonly hardened: boolean
}

/** Indexes `lo` to `hi` of one kind; a literal segment has `lo === hi`. */
export interface PatternSegment {
  readonly lo: number
  readonly hi: number
  readonly hardened: boolean
}

/** The leading segments, then `open` when the pattern ends in `{*}`. */
export interface KeyPattern {
  readonly fixed: readonly PatternSegment[]
  readonly open: boolean
}

/** A pattern with one place for the index, which `pathForIndex` fills. */
export interface PathTemplate {
  readonly pattern: KeyPattern
  /** Where the index goes among `pattern.fixed`. */
  readonly slot: number
}

function readIndex (text: string): number | null {
  if (!INDEX.test(text)) return null
  const value = Number(text)
  return value < HARDENED ? value : null
}

/** The parts after `m`, or null when the text does not start with it or goes past the bounds. */
function partsOf (text: unknown, limit: number): string[] | null {
  if (typeof text !== 'string' || text.length > limit) return null
  if (text === 'm') return []
  if (!text.startsWith('m/')) return null
  const parts = text.slice(2).split('/')
  return parts.length <= MAX_DEPTH ? parts : null
}

function readLiteral (part: string): PathSegment | null {
  const hardened = part.endsWith('\'')
  const index = readIndex(hardened ? part.slice(0, -1) : part)
  return index === null ? null : { index, hardened }
}

/** A concrete path as segments; null for anything that is not exactly one. */
export function parsePath (text: string): readonly PathSegment[] | null {
  const parts = partsOf(text, MAX_PATH_TEXT)
  if (parts === null) return null
  const segments: PathSegment[] = []
  for (const part of parts) {
    const segment = readLiteral(part)
    if (segment === null) return null
    segments.push(segment)
  }
  return segments
}

function readPatternSegment (part: string): PatternSegment | null {
  const range = RANGE.exec(part)
  if (range !== null) {
    const lo = readIndex(range[1] ?? '')
    const hi = range[2] === '*' ? HARDENED - 1 : readIndex(range[2] ?? '')
    if (lo === null || hi === null || lo > hi) return null
    return { lo, hi, hardened: range[3] === '\'' }
  }
  const literal = readLiteral(part)
  return literal === null ? null : { lo: literal.index, hi: literal.index, hardened: literal.hardened }
}

/** A key-list entry as a pattern; null when it is not well-formed, which makes it match nothing. */
export function parseKeyPattern (text: string): KeyPattern | null {
  const parts = partsOf(text, MAX_PATTERN_TEXT)
  if (parts === null) return null
  const open = parts[parts.length - 1] === '{*}'
  const fixed: PatternSegment[] = []
  for (const part of open ? parts.slice(0, -1) : parts) {
    const segment = readPatternSegment(part)
    if (segment === null) return null
    fixed.push(segment)
  }
  return { fixed, open }
}

/** An Address list's path template; null unless exactly one segment is `{i}` or `{i}'` and the rest are literal. */
export function parseTemplate (text: string): PathTemplate | null {
  const parts = partsOf(text, MAX_PATTERN_TEXT)
  if (parts === null) return null
  const fixed: PatternSegment[] = []
  let slot = -1
  for (const part of parts) {
    const marker = SLOT.exec(part)
    if (marker !== null) {
      if (slot !== -1) return null
      slot = fixed.length
      fixed.push({ lo: 0, hi: HARDENED - 1, hardened: marker[1] === '\'' })
      continue
    }
    const literal = readLiteral(part)
    if (literal === null) return null
    fixed.push({ lo: literal.index, hi: literal.index, hardened: literal.hardened })
  }
  return slot === -1 ? null : { pattern: { fixed, open: false }, slot }
}

/** The path a template gives an index; null for an index outside 0 to 2^31 - 1. */
export function pathForIndex (template: PathTemplate, index: number): string | null {
  if (!Number.isInteger(index) || index < 0 || index >= HARDENED) return null
  const parts = template.pattern.fixed.map((segment, at) => `${at === template.slot ? index : segment.lo}${segment.hardened ? '\'' : ''}`)
  return ['m', ...parts].join('/')
}

/** The index at which a template gives `path`, or null when it gives it at none. */
export function indexOnTemplate (template: PathTemplate, path: string): number | null {
  const at = parsePath(path)?.[template.slot]?.index
  return at !== undefined && pathForIndex(template, at) === path ? at : null
}

function segmentMatches (pattern: PatternSegment, segment: PathSegment): boolean {
  return pattern.hardened === segment.hardened && segment.index >= pattern.lo && segment.index <= pattern.hi
}

/** Whether `path` is one of the paths any pattern of `keyList` names. A pattern or a path that is not well-formed names nothing. */
export function keyListMatches (keyList: readonly string[], path: string): boolean {
  const segments = parsePath(path)
  if (segments === null) return false
  return keyList.some((text) => {
    const pattern = parseKeyPattern(text)
    if (pattern === null) return false
    const fits = pattern.open ? segments.length > pattern.fixed.length : segments.length === pattern.fixed.length
    return fits && pattern.fixed.every((part, at) => segmentMatches(part, segments[at] as PathSegment))
  })
}

function segmentWithin (inner: PatternSegment, outer: PatternSegment): boolean {
  return inner.hardened === outer.hardened && inner.lo >= outer.lo && inner.hi <= outer.hi
}

/** Whether every path `inner` names is also named by `outer`. */
export function patternWithin (inner: KeyPattern, outer: KeyPattern): boolean {
  const reach = inner.fixed.length
  if (outer.open ? (inner.open ? reach < outer.fixed.length : reach <= outer.fixed.length) : (inner.open || reach !== outer.fixed.length)) return false
  return outer.fixed.every((part, at) => {
    const other = inner.fixed[at]
    return other !== undefined && segmentWithin(other, part)
  })
}

/** Whether `inner` sits inside one pattern of `keyList`. It is not split across several: a union that covers it still answers false. */
export function keyListCovers (keyList: readonly string[], inner: KeyPattern): boolean {
  return keyList.some((text) => {
    const outer = parseKeyPattern(text)
    return outer !== null && patternWithin(inner, outer)
  })
}

/**
 * Whether two templates can hand different indexes one path: some `i` and `j`, not equal, with the first template at `i`
 * the same path as the second at `j`. A single counter per code gives every group its own index, so two lists that meet
 * only where their indexes are equal never give two groups one address, and two that meet anywhere else do.
 */
export function templatesCollide (a: PathTemplate, b: PathTemplate): boolean {
  const left = a.pattern.fixed
  const right = b.pattern.fixed
  if (left.length !== right.length) return false
  let first: number | undefined
  let second: number | undefined
  for (let at = 0; at < left.length; at++) {
    const x = left[at] as PatternSegment
    const y = right[at] as PatternSegment
    if (x.hardened !== y.hardened) return false
    const xSlot = at === a.slot
    const ySlot = at === b.slot
    if (xSlot && ySlot) continue
    if (xSlot) first = y.lo
    else if (ySlot) second = x.lo
    else if (x.lo !== y.lo) return false
  }
  // Slots in the same place read the same index on both; slots apart each name the other's literal.
  return first !== undefined && second !== undefined && first !== second
}

function patternsOverlap (a: KeyPattern, b: KeyPattern): boolean {
  const sameLength = a.open
    ? b.open || b.fixed.length > a.fixed.length
    : b.open ? a.fixed.length > b.fixed.length : a.fixed.length === b.fixed.length
  if (!sameLength) return false
  const common = Math.min(a.fixed.length, b.fixed.length)
  for (let at = 0; at < common; at++) {
    const left = a.fixed[at] as PatternSegment
    const right = b.fixed[at] as PatternSegment
    if (left.hardened !== right.hardened || Math.max(left.lo, right.lo) > Math.min(left.hi, right.hi)) return false
  }
  return true
}

/** Whether some path is named by a pattern of each list. */
export function keyListsOverlap (a: readonly string[], b: readonly string[]): boolean {
  const right = b.map(parseKeyPattern).filter((pattern): pattern is KeyPattern => pattern !== null)
  return a.some((text) => {
    const left = parseKeyPattern(text)
    return left !== null && right.some((other) => patternsOverlap(left, other))
  })
}
