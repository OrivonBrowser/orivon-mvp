// The text of `search_files`: a plain string, or a regular expression held to a shape whose cost cannot run away, searched across the files with
// bounds on the pattern, on what is read of a line, on the text and time spent, and on the matches shown.
import { MAX_HIT_CHARS, MAX_PATTERN_CHARS, MAX_PATTERN_OPEN_REPEATS, MAX_PATTERN_REPEATS, MAX_PATTERN_SPREAD, MAX_PATTERN_SPREAD_OPEN, MAX_REPEAT_COUNT, MAX_SEARCH_CHARS, MAX_SEARCH_LINE_CHARS, MAX_SEARCH_MS, MAX_SEARCH_RESULTS } from './bounds.js'
import type { Words } from './read.js'

export type PatternRefusal =
  | 'empty' | 'too-long' | 'backreference' | 'lookaround' | 'named-group' | 'nested-repeat' | 'too-many-repeats' | 'too-many-open-repeats' | 'big-repeat' | 'too-many-ways' | 'invalid'

export type PatternCheck =
  | { readonly ok: true, readonly regex: RegExp }
  | { readonly ok: false, readonly reason: PatternRefusal, readonly words: string }

const WORDS: Readonly<Record<PatternRefusal, string>> = {
  empty: 'The pattern is empty.',
  'too-long': `A pattern may have at most ${String(MAX_PATTERN_CHARS)} characters.`,
  backreference: 'A pattern may not use a backreference such as \\1.',
  lookaround: 'A pattern may not use a look-ahead or a look-behind.',
  'named-group': 'A pattern may not use a named group.',
  'nested-repeat': 'A pattern may not repeat or choose inside a group that is itself repeated, such as (a+)+ or (a|b)*.',
  'too-many-repeats': `A pattern may repeat at most ${String(MAX_PATTERN_REPEATS)} times in all (* + ? and {n,m} each count).`,
  'too-many-open-repeats': `A pattern may use * + or {n,} at most ${String(MAX_PATTERN_OPEN_REPEATS)} times.`,
  'big-repeat': `A count in {n,m} may be at most ${String(MAX_REPEAT_COUNT)}.`,
  'too-many-ways': `The counts and choices of a pattern may multiply to at most ${String(MAX_PATTERN_SPREAD)} ways, and to ${String(MAX_PATTERN_SPREAD_OPEN)} with ${String(MAX_PATTERN_OPEN_REPEATS)} of * + or {n,}: use smaller counts, such as {0,20}, or fewer of them.`,
  invalid: 'The pattern is not a regular expression this search can read.'
}

const refuse = (reason: PatternRefusal): PatternCheck => ({ ok: false, reason, words: WORDS[reason] })

interface Frame {
  repeats: boolean
  chooses: boolean
  /** The alternatives of the group after its first. */
  bars: number
}

const COUNT = /^\{(\d+)(,(\d*))?\}/

/** The end of the character class that starts at `start`, or -1 when it never ends. */
function classEnd (source: string, start: number): number {
  let at = start + 1
  if (source[at] === '^') at += 1
  while (at < source.length) {
    if (source[at] === '\\') at += 2
    else if (source[at] === ']') return at
    else at += 1
  }
  return -1
}

/** The group `(?` at `at` opens: a plain `(?:` group, or the reason it is refused. */
function groupKind (source: string, at: number): 'plain' | 'lookaround' | 'named-group' | 'invalid' {
  const kind = source[at + 2]
  if (kind === ':') return 'plain'
  if (kind === '=' || kind === '!') return 'lookaround'
  if (kind === '<') return source[at + 3] === '=' || source[at + 3] === '!' ? 'lookaround' : 'named-group'
  return 'invalid'
}

/**
 * A pattern is read here before the engine sees it, because the engine has no time limit: no backreference, no look-around, no group that
 * repeats or chooses inside a repeat, a small number of repeats and a bound on the ways they and the choices multiply to, so what is left
 * costs a few powers of the length of a line at most, and lines are cut short (`MAX_SEARCH_LINE_CHARS`).
 */
export function compilePattern (source: string, ignoreCase: boolean): PatternCheck {
  if (source === '') return refuse('empty')
  if (source.length > MAX_PATTERN_CHARS) return refuse('too-long')
  const stack: Frame[] = [{ repeats: false, chooses: false, bars: 0 }]
  let repeats = 0
  let open = 0
  let spread = 1
  let closed: Frame | undefined
  let at = 0
  while (at < source.length) {
    const char = source[at] as string
    const before = closed
    closed = undefined
    if (char === '\\') {
      const next = source[at + 1]
      if (next === undefined) return refuse('invalid')
      if (/[1-9k]/.test(next)) return refuse('backreference')
      at += 2
    } else if (char === '[') {
      const end = classEnd(source, at)
      if (end === -1) return refuse('invalid')
      at = end + 1
    } else if (char === '(') {
      if (source[at + 1] === '?') {
        const kind = groupKind(source, at)
        if (kind !== 'plain') return refuse(kind)
        at += 3
      } else {
        at += 1
      }
      stack.push({ repeats: false, chooses: false, bars: 0 })
    } else if (char === ')') {
      const frame = stack.pop()
      const parent = stack[stack.length - 1]
      if (frame === undefined || parent === undefined) return refuse('invalid')
      parent.repeats ||= frame.repeats
      parent.chooses ||= frame.chooses
      spread *= frame.bars + 1
      closed = frame
      at += 1
    } else if (char === '|') {
      const frame = stack[stack.length - 1]
      if (frame !== undefined) { frame.chooses = true; frame.bars += 1 }
      at += 1
    } else if (char === '*' || char === '+' || char === '?' || char === '{') {
      let unbounded = char === '*' || char === '+'
      let length = 1
      // `?` takes what it follows or does not.
      let ways = char === '?' ? 2 : 1
      if (char === '{') {
        const counted = COUNT.exec(source.slice(at))
        if (counted === null) { at += 1; continue }
        const [text, low, comma, high] = counted
        length = text.length
        unbounded = comma !== undefined && high === ''
        if (Number(low) > MAX_REPEAT_COUNT || (high !== undefined && high !== '' && Number(high) > MAX_REPEAT_COUNT)) return refuse('big-repeat')
        if (!unbounded && high !== undefined) ways = Math.max(1, Number(high) - Number(low) + 1)
      }
      if (before !== undefined && (before.repeats || before.chooses) && (unbounded || char === '{')) return refuse('nested-repeat')
      repeats += 1
      if (unbounded) open += 1
      spread *= ways
      const frame = stack[stack.length - 1]
      if (frame !== undefined) frame.repeats = true
      at += length
      if (source[at] === '?') at += 1
    } else {
      at += 1
    }
  }
  if (stack.length !== 1) return refuse('invalid')
  if (repeats > MAX_PATTERN_REPEATS) return refuse('too-many-repeats')
  if (open > MAX_PATTERN_OPEN_REPEATS) return refuse('too-many-open-repeats')
  if (spread > (open < MAX_PATTERN_OPEN_REPEATS ? MAX_PATTERN_SPREAD : MAX_PATTERN_SPREAD_OPEN)) return refuse('too-many-ways')
  try {
    return { ok: true, regex: new RegExp(source, ignoreCase ? 'i' : '') }
  } catch {
    return refuse('invalid')
  }
}

export interface SearchFile {
  readonly path: string
  readonly text: string
}

export interface SearchOptions {
  readonly pattern: string
  /** True when `pattern` is a regular expression; false when it is text to find as it stands. */
  readonly regex: boolean
  readonly ignoreCase: boolean
  readonly now: () => number
}

const plural = (count: number, word: string): string => `${String(count)} ${word}${count === 1 ? '' : 's'}`

/** How `text` is matched: the pattern's test on the first characters of a line. */
function matcherOf (options: SearchOptions): ((line: string) => boolean) | Words {
  if (options.pattern === '') return { ok: false, words: WORDS.empty }
  if (options.regex) {
    const compiled = compilePattern(options.pattern, options.ignoreCase)
    if (!compiled.ok) return { ok: false, words: compiled.words }
    return (line) => compiled.regex.test(line)
  }
  if (options.pattern.length > MAX_PATTERN_CHARS) return { ok: false, words: WORDS['too-long'] }
  const wanted = options.ignoreCase ? options.pattern.toLowerCase() : options.pattern
  return (line) => (options.ignoreCase ? line.toLowerCase() : line).includes(wanted)
}

const shownLine = (line: string): string => {
  const trimmed = line.trim()
  return trimmed.length > MAX_HIT_CHARS ? `${trimmed.slice(0, MAX_HIT_CHARS)}...` : trimmed
}

/** Searches `files` by path for `options.pattern`; the matches by file and line, as many as one answer shows. */
export function searchFiles (files: readonly SearchFile[], options: SearchOptions): Words {
  const matcher = matcherOf(options)
  if (typeof matcher !== 'function') return matcher
  const ordered = [...files].sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0)
  const hits: string[] = []
  const filesWithHits = new Set<string>()
  const began = options.now()
  let scanned = 0
  let searched = 0
  let cutLines = false
  let more = false
  const late = (): boolean => options.now() - began >= MAX_SEARCH_MS
  files: for (const file of ordered) {
    if (scanned >= MAX_SEARCH_CHARS || late()) break
    searched += 1
    const lines = file.text.split('\n')
    for (let index = 0; index < lines.length; index += 1) {
      // Looked at between lines as well: one large file of slow lines would otherwise run on.
      if (index > 0 && late()) { searched -= 1; break files }
      const line = lines[index] as string
      const part = line.length > MAX_SEARCH_LINE_CHARS ? line.slice(0, MAX_SEARCH_LINE_CHARS) : line
      if (part.length < line.length) cutLines = true
      scanned += line.length + 1
      if (!matcher(part)) continue
      if (hits.length >= MAX_SEARCH_RESULTS) { more = true; break files }
      hits.push(`${file.path}:${String(index + 1)}: ${shownLine(line)}`)
      filesWithHits.add(file.path)
    }
  }
  const notes = [
    ...(searched < ordered.length ? [`Searched ${String(searched)} of ${String(ordered.length)} files: the search stops at ${String(MAX_SEARCH_CHARS / (1024 * 1024))} MiB of text or ${String(MAX_SEARCH_MS / 1000)} seconds, and the rest were not searched.`] : []),
    ...(cutLines ? [`Only the first ${String(MAX_SEARCH_LINE_CHARS)} characters of each line are searched.`] : [])
  ]
  if (hits.length === 0) return { ok: true, words: [`No match in ${plural(ordered.length, 'file')}.`, ...notes].join('\n') }
  const head = more
    ? `More than ${String(MAX_SEARCH_RESULTS)} matches; the first ${String(MAX_SEARCH_RESULTS)} are shown. Narrow the search.`
    : `${plural(hits.length, 'match').replace('matchs', 'matches')} in ${String(filesWithHits.size)} of ${plural(ordered.length, 'file')}:`
  return { ok: true, words: [head, ...hits, ...notes].join('\n') }
}
