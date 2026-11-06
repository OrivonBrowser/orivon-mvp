// A page as the text a person reads: markup reduced by `html-to-text`, a plain type kept as written, and every result cut to what one answer
// carries. The library only parses and formats: it runs no script, loads nothing and reads nothing from the network.
import { convert } from 'html-to-text'
import { Parser } from 'htmlparser2'
import { MAX_PAGE_TEXT } from './limits.js'

export type TextKind = 'html' | 'plain'

/** Markup the person cannot see, and markup that is not text: left out of the answer, since a page can hide a sentence for the model that no reader would ever see. */
const SKIPPED = [
  'script', 'style', 'noscript', 'template', 'svg', 'canvas', 'iframe', 'object', 'embed', 'audio', 'video', 'img', 'picture', 'map', 'input[type="hidden"]',
  '[hidden]', '[aria-hidden="true"]',
  '[style*="display:none"]', '[style*="display: none"]', '[style*="visibility:hidden"]', '[style*="visibility: hidden"]'
]

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6']

/** The markup is parsed to this size and breadth and no further, so a page built to make the parser work cannot hold the main process. */
const PARSE_LIMITS = { maxInputLength: 1_000_000, maxDepth: 200, maxChildNodes: 5000, maxBaseElements: 2 }

/** Deeper than this nests no page a person reads; what is past it is left out, since reading it costs more than the square of its depth. */
const MAX_NESTING = 256

const TOO_DEEP = new Error('nested too deep')

/** The markup up to the point it nests deeper than `MAX_NESTING` elements, found by the parser's own reading of which elements are open. */
export function cutDeep (markup: string): string {
  let depth = 0
  const parser = new Parser({
    onopentag () {
      depth += 1
      if (depth > MAX_NESTING) throw TOO_DEEP
    },
    onclosetag () { depth -= 1 }
  })
  try {
    parser.write(markup)
    parser.end()
    return markup
  } catch (error) {
    if (error !== TOO_DEEP) throw error
    return markup.slice(0, parser.startIndex)
  }
}

/** How a response of `contentType` is read, or undefined for one that is not text. */
export function textKind (contentType: string): TextKind | undefined {
  const type = (contentType.split(';')[0] ?? '').trim().toLowerCase()
  if (type === 'text/html' || type === 'application/xhtml+xml') return 'html'
  if (type.startsWith('image/')) return undefined
  if (type.startsWith('text/') || type === 'application/json' || type.endsWith('+json') || type === 'application/xml' || type.endsWith('+xml')) return 'plain'
  return undefined
}

/** A link as the address it leads to from `base`, or none for one that is not a web address (a script, a data URL, a mail address), whose words are kept and whose target is not. The library hands over an `href` with a leading `mailto:` already taken off, so the address is worked out from the attribute itself. */
function linkTo (base: string): (href: string, meta?: unknown, element?: { readonly attribs?: Readonly<Record<string, string>> }) => string {
  return (href, _meta, element) => {
    try {
      const url = new URL(element?.attribs?.href ?? href, base)
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : ''
    } catch {
      return ''
    }
  }
}

/** A page's markup as text. A relative link in it is written as the address it leads to from `base`, so a caller can read the page it points at. */
function htmlText (markup: string, base: string): string {
  return convert(cutDeep(markup), {
    wordwrap: false,
    limits: PARSE_LIMITS,
    baseElements: { selectors: ['title', 'body'], orderBy: 'selectors', returnDomByDefault: true },
    selectors: [
      ...SKIPPED.map((selector) => ({ selector, format: 'skip' })),
      ...HEADINGS.map((selector) => ({ selector, format: 'heading', options: { uppercase: false } })),
      { selector: 'a', options: { pathRewrite: linkTo(base), hideLinkHrefIfSameAsText: true, noAnchorUrl: true, linkBrackets: ['(', ')'] } }
    ]
  })
}

/** A half of a pair on its own, which no encoder of a text accepts. */
export const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu

/** Control characters out (a line break and a tab stay), line ends unified, runs of blank lines folded, and the string made well formed. */
function tidy (text: string): string {
  return text
    .replace(/\r\n?/gu, '\n')
    .replace(/[\p{Cc}‪-‮⁦-⁩]/gu, (char) => char === '\n' || char === '\t' ? char : '')
    .replace(/[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
    .replace(LONE_SURROGATE, '\ufffd')
}

export interface PageText {
  readonly text: string
  /** The text was longer than one answer carries. */
  readonly cut: boolean
}

/** Cuts `text` to `max` characters without splitting a pair. */
export function clipText (text: string, max = MAX_PAGE_TEXT): PageText {
  if (text.length <= max) return { text, cut: false }
  const end = /[\ud800-\udbff]/u.test(text.charAt(max - 1)) ? max - 1 : max
  return { text: text.slice(0, end), cut: true }
}

/** The text of a page read as `kind`, from the address `base` it came from. */
export function pageText (decoded: string, kind: TextKind, base: string): PageText {
  return clipText(tidy(kind === 'html' ? htmlText(decoded, base) : decoded))
}
