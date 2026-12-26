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

/** The markup is parsed to this size and breadth and no further, and `cutDeep` bounds the product of depth and breadth, so a page built to make the parser work cannot hold the main process. */
const PARSE_LIMITS = { maxInputLength: 1_000_000, maxDepth: 200, maxChildNodes: 5000, maxBaseElements: 2 }

/** Deeper than this nests no page a person reads; what is past it is left out, since reading it costs more than the square of its depth. */
const MAX_NESTING = 256

/**
 * Elements that write something before every line inside them (`> ` for a quote, a bullet or a number for a list item), so the library's output for
 * a block grows with how many of them are open around it, and with nothing that bounds the sum of the bounds above.
 */
const QUOTING = new Set(['blockquote', 'ul', 'ol'])

/**
 * The most a page may spend on quoting before the rest of it is left out: each element and each run of text counts the number of quoting elements open
 * around it. An honest page stays far under (a thread with a 12-deep chain of quotes and 3,000 replies costs a tenth of it, a 3-deep menu of 30,000
 * links a third), and the shapes that took the library 8 s and 600 MB on a page of under 1 MB are cut after a fraction of a second.
 * Provisional: it is measured on the library's output of today, and an honest page it cuts is what would move it.
 */
export const MAX_QUOTING_WORK = 800_000

const CUT = new Error('past what a page is read for')

/** The markup as far as it was read, and whether the rest was left out. */
export interface CutMarkup {
  readonly markup: string
  readonly cut: boolean
}

/**
 * The markup up to the point it nests deeper than `MAX_NESTING` elements or spends more than `MAX_QUOTING_WORK` on quoting, found by the parser's own
 * reading of which elements are open.
 */
export function cutDeep (markup: string): CutMarkup {
  let depth = 0
  let quoting = 0
  let work = 0
  const opened: boolean[] = []
  const spend = (): void => {
    work += quoting
    if (work > MAX_QUOTING_WORK) throw CUT
  }
  const parser = new Parser({
    onopentag (name) {
      depth += 1
      if (depth > MAX_NESTING) throw CUT
      const quotes = QUOTING.has(name)
      opened.push(quotes)
      if (quotes) quoting += 1
      spend()
    },
    onclosetag () {
      depth -= 1
      if (opened.pop() === true) quoting -= 1
    },
    ontext (text) {
      if (/\S/u.test(text)) spend()
    }
  })
  try {
    parser.write(markup)
    parser.end()
    return { markup, cut: false }
  } catch (error) {
    if (error !== CUT) throw error
    return { markup: markup.slice(0, parser.startIndex), cut: true }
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

/** The most a page's link addresses may add to its text: past it the words stay and the addresses are left out. A short relative link is written as its whole address, so a page of them outgrows its own size many times over. */
const MAX_LINK_TEXT = MAX_PAGE_TEXT * 2

/** A link as the address it leads to from `base`, or none for one that is not a web address (a script, a data URL, a mail address), whose words are kept and whose target is not. The library hands over an `href` with a leading `mailto:` already taken off, so the address is worked out from the attribute itself. */
function linkTo (base: string, written: { left: number, cut: boolean }): (href: string, meta?: unknown, element?: { readonly attribs?: Readonly<Record<string, string>> }) => string {
  return (href, _meta, element) => {
    if (written.left <= 0) {
      written.cut = true
      return ''
    }
    try {
      const url = new URL(element?.attribs?.href ?? href, base)
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return ''
      written.left -= url.href.length
      return url.href
    } catch {
      return ''
    }
  }
}

/** A page's markup as text. A relative link in it is written as the address it leads to from `base`, so a caller can read the page it points at. `cut` is true when `cutDeep` left the end of the page out. */
function htmlText (markup: string, base: string): PageText {
  const read = cutDeep(markup)
  const links = { left: MAX_LINK_TEXT, cut: false }
  const text = convert(read.markup, {
    wordwrap: false,
    limits: PARSE_LIMITS,
    baseElements: { selectors: ['title', 'body'], orderBy: 'selectors', returnDomByDefault: true },
    selectors: [
      ...SKIPPED.map((selector) => ({ selector, format: 'skip' })),
      ...HEADINGS.map((selector) => ({ selector, format: 'heading', options: { uppercase: false } })),
      { selector: 'a', options: { pathRewrite: linkTo(base, links), hideLinkHrefIfSameAsText: true, noAnchorUrl: true, linkBrackets: ['(', ')'] } }
    ]
  })
  return { text, cut: read.cut || links.cut }
}

/** A half of a pair on its own, which no encoder of a text accepts. */
export const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/gu

/** Control characters out (a line break and a tab stay), line ends unified, runs of blank lines folded, and the string made well formed. */
function tidy (text: string): string {
  return text
    .replace(/\r\n?/gu, '\n')
    .replace(/[\p{Cc}‪-‮⁦-⁩]/gu, (char) => char === '\n' || char === '\t' ? char : '')
    // Matched from the start of a run of blanks only: tried at each blank of a run that no line feed ends, it takes the square of its length.
    .replace(/(?<![ \t])[ \t]+\n/gu, '\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim()
    .replace(LONE_SURROGATE, '\ufffd')
}

export interface PageText {
  readonly text: string
  /** The text was longer than one answer carries, or the markup was cut for how deep or how much quoting it holds, or its later links have no address. */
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
  if (kind === 'plain') return clipText(tidy(decoded))
  const reduced = htmlText(decoded, base)
  const clipped = clipText(tidy(reduced.text))
  return { text: clipped.text, cut: clipped.cut || reduced.cut }
}
