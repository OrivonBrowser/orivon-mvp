// Source maps: a `.map` file holds the original source of a built file, comments and all, and a `sourceMappingURL` comment points a visitor's
// browser at one. Either shows more of the site than the person previewed.

import type { Finding } from './types.js'

const MAP_FILE = /\.map$/i
const MAPPED_FILE = /\.(?:m?js|cjs|css)$/i
/** `//# sourceMappingURL=` and `/*# sourceMappingURL= *\/`, with the older `@` spelling. */
const COMMENT = /(?:\/\/|\/\*)[#@][ \t]*sourceMappingURL=([^\s*]*)/g
const INLINE = /^data:/i

/** The finding for a file that is itself a source map, by its name. */
export function sourceMapFile (path: string): Finding | undefined {
  return MAP_FILE.test(path) ? { kind: 'source-map', severity: 'block', path, reason: 'a source map file: it carries the original source of a built file' } : undefined
}

/** The findings for the `sourceMappingURL` comments of a script or a style sheet, one per line. */
export function sourceMapComments (text: string, path: string): readonly Finding[] {
  if (!MAPPED_FILE.test(path)) return []
  const found: Finding[] = []
  const seen = new Set<number>()
  for (const match of text.matchAll(COMMENT)) {
    const line = lineOf(text, match.index)
    if (seen.has(line)) continue
    seen.add(line)
    found.push({ kind: 'source-map', severity: 'block', path, line, reason: INLINE.test(match[1] ?? '') ? 'a source map inside the file, in a sourceMappingURL comment' : 'a sourceMappingURL comment that points a browser at a source map' })
  }
  return found
}

/** The 1-based line of the character at `index`. */
export function lineOf (text: string, index: number): number {
  let line = 1
  for (let at = text.indexOf('\n'); at !== -1 && at < index; at = text.indexOf('\n', at + 1)) line += 1
  return line
}
