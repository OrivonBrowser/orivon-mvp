// References to other servers: an absolute `http(s)://` or `//` address in a page, a style sheet or a script that a visitor's browser would load.
// Each is listed by origin as a warning, never a block: a site that uses a font or an analytics server is a site the person may want published
// as it is, and should know about. Addresses that name a thing and load nothing (XML namespaces) are left out, and so are plain links the
// visitor follows by choice. A script is read for the strings in it that look like an address, which is a guess a reader can check.

import { MAX_ORIGINS_PER_FILE } from './limits.js'
import { lineOf } from './source-maps.js'
import type { Finding } from './types.js'

export type ReferenceFile = 'markup' | 'style' | 'script'

const MARKUP = /\.(?:html?|xhtml|svg)$/i
const STYLE = /\.css$/i
const SCRIPT = /\.(?:m?js|cjs|jsx)$/i

/** Which of the three a file is read as, or none. */
export function referenceFileOf (path: string): ReferenceFile | undefined {
  if (MARKUP.test(path)) return 'markup'
  if (STYLE.test(path)) return 'style'
  return SCRIPT.test(path) ? 'script' : undefined
}

/** Origins that are names, not servers anyone is sent to: the namespaces of XML, SVG, RDF and XMP. */
const NAMESPACES = new Set(['www.w3.org', 'w3.org', 'www.w3schools.com', 'purl.org', 'ns.adobe.com', 'schemas.xmlsoap.org', 'schemas.openxmlformats.org', 'schemas.microsoft.com', 'xmlns.com', 'www.xml.org'])

const ADDRESS = '(?:https?:)?\\/\\/(?:[^\\s"\'`<>\\/@\\\\]+@)?[A-Za-z0-9][A-Za-z0-9.-]*(?::\\d{1,5})?(?:[\\/?#][^\\s"\'`<>)\\\\]*)?'
/** `url(...)` and `@import` in a style sheet, with or without quotes. */
const CSS_URL = new RegExp(`url\\(\\s*["']?(${ADDRESS})`, 'g')
const CSS_IMPORT = new RegExp(`@import\\s+["'](${ADDRESS})`, 'g')
/** An address that fills a quoted string of a script, or the string of an attribute. */
const QUOTED = new RegExp(`["'\`](${ADDRESS})`, 'g')
/** The attributes of a tag that make a browser load something; `href` only on the tags where it does. */
const LOADING_ATTRIBUTE = /\b(src|srcset|data|poster|action|formaction|xlink:href|href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi
/** Where a tag starts; `tagsIn` finds its end. */
const TAG_START = /<([a-zA-Z][a-zA-Z0-9]*)\b/g
const HREF_LOADS = new Set(['link', 'image', 'use', 'feimage', 'base'])
const ADDRESS_START = /^(?:https?:)?\/\/[A-Za-z0-9]/

interface Hit { readonly origin: string, readonly index: number }

function originOf (address: string): string | undefined {
  try {
    const url = new URL(address.startsWith('//') ? `https:${address}` : address)
    if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.hostname === '' || NAMESPACES.has(url.hostname)) return undefined
    return address.startsWith('//') ? `//${url.host}` : url.origin
  } catch {
    return undefined
  }
}

function addressesIn (text: string, pattern: RegExp, base: number): Hit[] {
  const hits: Hit[] = []
  for (const match of text.matchAll(pattern)) {
    const origin = originOf(match[1] ?? '')
    if (origin !== undefined) hits.push({ origin, index: base + match.index })
  }
  return hits
}

interface Tag { readonly name: string, readonly attributes: string, readonly index: number, readonly end: number }

/**
 * Each tag of `text` that `start` finds, up to the first `>` after its name. One forward pass, as a pattern with its end in it searches to
 * the end of the file from every `<` that has none: with no `>` ahead there is no tag left.
 */
function * tagsIn (text: string, start: RegExp): Generator<Tag> {
  const pattern = new RegExp(start)
  for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
    const from = match.index + match[0].length
    const close = text.indexOf('>', from)
    if (close === -1) return
    yield { name: (match[1] ?? '').toLowerCase(), attributes: text.slice(from, close), index: match.index, end: close + 1 }
    pattern.lastIndex = close + 1
  }
}

/** What stands between each opening and closing tag of `element`, and where it starts; an element that is never closed gives none. */
function * blocksIn (text: string, element: 'script' | 'style'): Generator<{ readonly content: string, readonly start: number }> {
  const closing = new RegExp(`</${element}>`, 'gi')
  let after = 0
  for (const open of tagsIn(text, new RegExp(`<(${element})\\b`, 'gi'))) {
    // An opening tag written inside the block before it is that block's text.
    if (open.index < after) continue
    closing.lastIndex = open.end
    const close = closing.exec(text)
    if (close === null) return
    after = closing.lastIndex
    yield { content: text.slice(open.end, close.index), start: open.end }
  }
}

/** The addresses of a page's tags that load something. */
function markupHits (text: string): Hit[] {
  const hits: Hit[] = []
  for (const { name, attributes, index } of tagsIn(text, TAG_START)) {
    for (const attribute of attributes.matchAll(LOADING_ATTRIBUTE)) {
      const key = (attribute[1] ?? '').toLowerCase()
      if (key === 'href' && !HREF_LOADS.has(name)) continue
      const value = attribute[2] ?? attribute[3] ?? attribute[4] ?? ''
      // A srcset holds several addresses, each followed by a width or a density.
      for (const candidate of key === 'srcset' ? value.split(',').map((part) => part.trim().split(/\s+/)[0] ?? '') : [value]) {
        if (!ADDRESS_START.test(candidate)) continue
        const origin = originOf(candidate)
        if (origin !== undefined) hits.push({ origin, index })
      }
    }
  }
  return hits
}

function hitsOf (text: string, file: ReferenceFile): Hit[] {
  if (file === 'style') return [...addressesIn(text, CSS_URL, 0), ...addressesIn(text, CSS_IMPORT, 0)]
  if (file === 'script') return addressesIn(text, QUOTED, 0)
  const hits = [...markupHits(text), ...addressesIn(text, CSS_URL, 0), ...addressesIn(text, CSS_IMPORT, 0)]
  for (const { content, start } of blocksIn(text, 'script')) hits.push(...addressesIn(content, QUOTED, start))
  for (const { content, start } of blocksIn(text, 'style')) hits.push(...addressesIn(content, CSS_URL, start))
  return hits
}

/** One warning for each origin `text` loads or names as a string, in the order they first appear, at most `MAX_ORIGINS_PER_FILE` of them. */
export function scanReferences (text: string, path: string, file: ReferenceFile): readonly Finding[] {
  const first = new Map<string, number>()
  for (const hit of hitsOf(text, file).sort((a, b) => a.index - b.index)) if (!first.has(hit.origin)) first.set(hit.origin, hit.index)
  return [...first.entries()].slice(0, MAX_ORIGINS_PER_FILE).map(([origin, index]) => ({
    kind: 'other-server' as const,
    severity: 'warn' as const,
    path,
    line: lineOf(text, index),
    reason: `a visitor's browser would load ${origin}`
  }))
}
