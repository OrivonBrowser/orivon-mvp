/**
 * Reads a spec's source as text for `app-behaviours.mjs`: which of its `it(` and `test(` calls are real tests, and
 * whether it switches a whole suite off. A call inside a comment, a string, a template or a regular expression is not a test.
 *
 * Imports nothing: a guard that depended on `src/` could be disabled by the change it catches.
 */

/** Words after which a `/` starts a regular expression, not a division. */
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'case', 'in', 'of', 'void', 'delete', 'throw', 'new', 'else', 'do', 'yield', 'await'])
/** Punctuation after which a `/` starts a regular expression. A `)`, `]` or `}` ends a value, so a `/` after one divides. */
const REGEX_AFTER_PUNCT = '(,=:[!&|?{};+-*%<>~^'

/**
 * Which characters of `source` are code: false inside a comment, a string, a template or a regular expression.
 * A quote or a backtick inside a regular expression (`/#([a-z]{16})"$/`) is not the start of a string, and a `${...}` expression
 * of a template is read as code, so a quote in it does not end the template.
 */
export function codeMask (source) {
  const mask = new Array(source.length).fill(true)
  const blank = (from, to) => { for (let k = from; k < to && k < mask.length; k++) mask[k] = false }

  /** The end (exclusive) of the template literal that opens at `at`. */
  const templateEnd = (at) => {
    let j = at + 1
    while (j < source.length && source[j] !== '`') {
      if (source[j] === '\\') j += 2
      else if (source[j] === '$' && source[j + 1] === '{') j = codeEnd(j + 2, true)
      else j++
    }
    return j + 1
  }

  /** The end (exclusive) of the regular expression that opens at `at`, or -1 when a `/` after `last` is a division, or the line ends first. */
  const regexEnd = (at, last) => {
    if (last !== '' && !REGEX_AFTER_PUNCT.includes(last) && !REGEX_AFTER_WORD.has(last)) return -1
    let j = at + 1
    let inClass = false
    while (j < source.length && source[j] !== '\n') {
      const c = source[j]
      if (c === '\\') j += 2
      else if (c === '[') { inClass = true; j++ } else if (c === ']') { inClass = false; j++ } else if (c === '/' && !inClass) {
        j++
        while (j < source.length && /[a-z]/.test(source[j])) j++
        return j
      } else j++
    }
    return -1
  }

  /** Scans code from `from`. In a template's `${`, it stops after the `}` that closes it. Returns where it stopped. */
  const codeEnd = (from, inExpression) => {
    let i = from
    let depth = 0
    let last = ''
    while (i < source.length) {
      const c = source[i]
      const next = source[i + 1]
      const regex = c === '/' && next !== '*' && next !== '/' ? regexEnd(i, last) : -1
      if (c === '/' && next === '*') {
        const end = source.indexOf('*/', i + 2)
        const to = end === -1 ? source.length : end + 2
        blank(i, to)
        i = to
      } else if (c === '/' && next === '/') {
        let to = i
        while (to < source.length && source[to] !== '\n') to++
        blank(i, to)
        i = to
      } else if (c === '`') {
        const to = templateEnd(i)
        blank(i, to)
        i = to
        last = '`'
      } else if (c === '\'' || c === '"') {
        let j = i + 1
        while (j < source.length && source[j] !== c && source[j] !== '\n') j += source[j] === '\\' ? 2 : 1
        blank(i, j + 1)
        i = j + 1
        last = c
      } else if (regex !== -1) {
        blank(i, regex)
        i = regex
        last = '/'
      } else if (/[\w$]/.test(c)) {
        let to = i
        while (to < source.length && /[\w$]/.test(source[to])) to++
        last = source.slice(i, to)
        i = to
      } else {
        if (inExpression && c === '{') depth++
        if (inExpression && c === '}' && depth-- === 0) return i + 1
        if (!/\s/.test(c)) last = c
        i++
      }
    }
    return i
  }

  codeEnd(0, false)
  return mask
}

/**
 * Every `it(` / `test(` call in a spec whose title is a literal, with the modifier chain between the
 * name and the call (`.skipIf(!X)`, `.skip`, ...) and the line the title sits on. A call inside a comment or
 * a string is not a test. `dynamic` is set for a template title that interpolates, which no one can read
 * a fixed id from.
 * @returns {Array<{ title: string, modifiers: string, line: number, dynamic: boolean }>}
 */
export function findTests (source) {
  const found = []
  const mask = codeMask(source)
  const head = /\b(?:it|test)((?:\.\w+(?:\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))?)*)\(\s*([\'"`])((?:(?!\2)[^\\]|\\.)*)\2/g
  for (const match of source.matchAll(head)) {
    if (!mask[match.index]) continue
    const titleAt = match.index + match[0].length - match[3].length - 1
    found.push({ title: match[3], modifiers: match[1], line: source.slice(0, titleAt).split('\n').length, dynamic: match[2] === '`' && match[3].includes('${') })
  }
  return found
}

/** A suite-level skip, todo or only turns off tests this guard cannot see one by one. */
export function findSuiteSwitches (source) {
  return [...source.matchAll(/\bdescribe\.(skip|todo|only|runIf|skipIf)\b/g)].map((m) => m[0])
}
