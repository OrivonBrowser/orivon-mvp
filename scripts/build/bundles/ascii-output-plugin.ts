import type { Plugin, Rollup } from 'vite'

/**
 * Writes every character outside ASCII in an output chunk as an escape, and fails the build if one is left. V8 keeps a
 * source text as one byte a character only while every character is Latin-1, so a single ellipsis or curly quote makes
 * the whole script two bytes a character and slower to load at every start. Only the characters themselves change:
 * line numbers, names and layout stay as the bundler wrote them.
 */

const NON_ASCII = /[\u0080-\u{10ffff}]/u
const NON_ASCII_CHARACTERS = /[\u0080-\u{10ffff}]/gu

type Kind = 'string' | 'regex' | 'unicodeRegex' | 'template' | 'taggedTemplate' | 'identifier'

interface Span { readonly start: number, readonly end: number, readonly kind: Kind }

interface Node {
  readonly type: string
  readonly start: number
  readonly end: number
  readonly value?: unknown
  readonly regex?: { readonly flags: string }
  readonly quasi?: unknown
}

/** The spans of `program` where a character is part of what the code means; anywhere else it is a comment or white space. */
function meaningfulSpans (program: unknown): Span[] {
  const spans: Span[] = []
  const tagged = new Set<unknown>()
  const pending: unknown[] = [program]
  while (pending.length > 0) {
    const value = pending.pop()
    if (typeof value !== 'object' || value === null) continue
    if (Array.isArray(value)) {
      for (const item of value) pending.push(item)
      continue
    }
    const node = value as Node
    const add = (kind: Kind): void => { spans.push({ start: node.start, end: node.end, kind }) }
    if (node.type === 'TaggedTemplateExpression') tagged.add(node.quasi)
    // A tag reads the text as written (`raw`), which an escape would change.
    if (node.type === 'TemplateLiteral') {
      const kind = tagged.has(node) ? 'taggedTemplate' : 'template'
      for (const quasi of (node as unknown as { quasis: Node[] }).quasis) spans.push({ start: quasi.start, end: quasi.end, kind })
    }
    if (node.type === 'Identifier' || node.type === 'PrivateIdentifier') add('identifier')
    if (node.type === 'Literal') {
      if (node.regex !== undefined) add(/[uv]/u.test(node.regex.flags) ? 'unicodeRegex' : 'regex')
      else if (typeof node.value === 'string') add('string')
    }
    for (const child of Object.values(node)) pending.push(child)
  }
  return spans.sort((a, b) => a.start - b.start)
}

const hex = (unit: number): string => unit.toString(16).padStart(4, '0')

/** `character` as the text that stands for it in a span of `kind`, without the leading backslash. */
function escapeBody (character: string, kind: Kind): string {
  const point = character.codePointAt(0) ?? 0
  // Under the u and v flags, and in a name, a character above U+FFFF is one escape and never a surrogate pair.
  if (point > 0xffff && (kind === 'unicodeRegex' || kind === 'identifier')) return `u{${point.toString(16)}}`
  return character.split('').map((unit) => `u${hex(unit.charCodeAt(0))}`).join('\\')
}

function outsideMeaning (character: string): string {
  if (character === '\u2028' || character === '\u2029') return '\n'
  return /\s/u.test(character) ? ' ' : '?'
}

function around (code: string, index: number): string {
  return JSON.stringify(code.slice(Math.max(0, index - 40), index + 40))
}

/** `code` in ASCII alone, meaning what it meant. `parse` gives its syntax tree; `file` names it in an error. */
export function asciiSource (code: string, parse: (source: string) => unknown, file: string): string {
  const spans = meaningfulSpans(parse(code))
  let next = 0
  return code.replace(NON_ASCII_CHARACTERS, (character: string, index: number) => {
    while (next < spans.length && (spans[next] as Span).end <= index) next += 1
    const span = spans[next]
    if (span === undefined || span.start > index) return outsideMeaning(character)
    if (span.kind === 'taggedTemplate') {
      throw new Error(`${file} has a character outside ASCII in a tagged template, whose raw text an escape would change: ${around(code, index)}`)
    }
    let backslashes = 0
    while (code[index - 1 - backslashes] === '\\') backslashes += 1
    const escaped = backslashes % 2 === 1
    // A backslash before a line or paragraph separator continues the line, and before any other character means that character.
    if (escaped && (character === '\u2028' || character === '\u2029')) return '\n'
    return `${escaped ? '' : '\\'}${escapeBody(character, span.kind)}`
  })
}

export function asciiOutput (): Plugin {
  return {
    name: 'orivon:ascii-output',
    // On the finished chunks: Vite's own esbuild pass runs after every plugin's renderChunk and prints characters as themselves again.
    generateBundle: {
      order: 'post',
      handler (_options, bundle: Rollup.OutputBundle) {
        for (const output of Object.values(bundle)) {
          if (output.type !== 'chunk' || !NON_ASCII.test(output.code)) continue
          output.code = asciiSource(output.code, (source) => this.parse(source), output.fileName)
        }
      }
    },
    // What is on its way to disk, so a later step that writes a character back fails the build.
    writeBundle (_options, bundle: Rollup.OutputBundle) {
      for (const output of Object.values(bundle)) {
        if (output.type !== 'chunk') continue
        const at = output.code.search(NON_ASCII)
        if (at !== -1) this.error(`${output.fileName} has a character outside ASCII: ${around(output.code, at)}`)
      }
    }
  }
}
