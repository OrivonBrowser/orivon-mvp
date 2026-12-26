// The one reader of a link against a link-scheme file (`src/standards/link-schemes/`): whether a link of that scheme may be handed to a program
// or an app, or only kept and read in the browser, and whether the person is asked first whatever the scheme is set to. It names no scheme, no chain
// and no network: every rule it applies is a member of the file.

import { HIDDEN_CHARACTERS, VARIATION_SELECTORS } from '../../standards/decoders/hidden-characters.js'
import type { LinkSchemeFile, ParamRule, QueryRule } from '../../standards/link-schemes/link-scheme.js'
import { readValue, type Matched } from './grammar-values.js'
import { accept, refuse, type ParseResult } from './result.js'

/** `handed`: the link goes to a program or an app, so every character that draws as nothing or as a blank is refused. `kept`: the browser reads it itself and may spell such characters out. */
export type LinkForm = 'handed' | 'kept'

export interface LinkReading {
  /** The question stays for the system's app: it is asked whatever the scheme is set to. */
  readonly asks: boolean
}

const PRINTABLE_ASCII = /^[\x21-\x7e]+$/
/** A control, a bidirectional mark or a line or paragraph separator: what a dialog could be spoofed with. */
const UNSAFE_TEXT = /[\p{Cc}\u202a-\u202e\u2066-\u2069\u2028\u2029]/u
/** The two joiners and the variation selectors, among them the Mongolian free ones: what ordinary words (a joined emoji, a Persian word) are written with. */
const JOINING = String.raw`\u200c\u200d${VARIATION_SELECTORS}\u180B-\u180D\u180F`
/** What a program or an app is not handed in a value: every character that draws as nothing or as a blank, and a joiner that comes first or stands in a run of three or more. */
const NOT_HANDED_OFF = new RegExp(String.raw`(?![${JOINING}])[${HIDDEN_CHARACTERS}]|^[${JOINING}]|[${JOINING}]{3}`, 'u')

interface Parts {
  readonly path: string
  /** With its question mark, as `URL.search` gives it; undefined when the link has no query. */
  readonly query: string | undefined
  readonly fragment: boolean
}

/** Reads `url` as `file` says a link of its scheme must look, in the form given: the link's verdict, or why it is refused. */
export function readLink (url: string, file: LinkSchemeFile, form: LinkForm): ParseResult<LinkReading> {
  if (file.maxLength !== undefined && url.length > file.maxLength) return refuse('too long')
  if (file.ascii === true && !PRINTABLE_ASCII.test(url)) return refuse('not printable ASCII')
  const parts = file.ascii === true ? splitAsWritten(url, file.scheme) : splitAsParsed(url, file.scheme)
  if (typeof parts === 'string') return refuse(parts)
  if (parts.fragment && file.fragment === 'refuse') return refuse('fragment')
  if (file.query === 'none' && parts.query !== undefined) return refuse('query')

  const tags = new Set<string>()
  const present = new Set<string>()
  if (file.path === 'none' && parts.path !== '') return refuse('path')
  if (typeof file.path === 'object') {
    if (parts.path === '') {
      if (file.path.optional !== true) return refuse('path missing')
    } else {
      const matched = file.path.values.map((kind) => readValue(parts.path, kind)).find((one) => one !== undefined)
      if (matched === undefined) return refuse('bad path')
      if (matched.tag !== undefined) tags.add(matched.tag)
      present.add('')
    }
  }
  if (typeof file.query === 'object') {
    const refusal = readQuery(parts.query, file.query, form, tags, present)
    if (refusal !== undefined) return refuse(refusal)
  }
  if (file.needs !== undefined && !file.needs.some((name) => present.has(name))) return refuse('nothing asked for')
  if (file.agree === true && tags.size > 1) return refuse('parts disagree')
  return accept({ asks: asksFirst(url, file) })
}

/** The link as written, for a scheme whose links are checked character by character: `scheme:` in any case, then the path, `?` and the query. */
function splitAsWritten (url: string, scheme: string): Parts | string {
  if (url.slice(0, scheme.length + 1).toLowerCase() !== `${scheme}:`) return `not a ${scheme}: link`
  let rest = url.slice(scheme.length + 1)
  const hash = rest.indexOf('#')
  if (hash >= 0) rest = rest.slice(0, hash)
  const question = rest.indexOf('?')
  return { path: question < 0 ? rest : rest.slice(0, question), query: question < 0 ? undefined : rest.slice(question), fragment: hash >= 0 }
}

/** The link as the URL parser reads it, as the browser does before it hands any link on: surrounding blanks and line breaks dropped, the scheme in lower case. */
function splitAsParsed (url: string, scheme: string): Parts | string {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return 'not a URL'
  }
  if (parsed.protocol !== `${scheme}:`) return `not a ${scheme}: link`
  return { path: parsed.pathname, query: parsed.search === '' ? undefined : parsed.search, fragment: parsed.hash !== '' }
}

/** Whether `value` may stand under `text`'s rule in `form`. */
function textAllowed (value: string, text: 'plain' | 'spelled', form: LinkForm): boolean {
  if ((text === 'plain' || form === 'handed') && UNSAFE_TEXT.test(value)) return false
  return form !== 'handed' || !NOT_HANDED_OFF.test(value)
}

/** Percent-decodes `text` as UTF-8, or undefined for a bad escape or a malformed sequence. */
function decodeStrict (text: string): string | undefined {
  if (/%(?![0-9a-fA-F]{2})/.test(text)) return undefined
  try {
    return decodeURIComponent(text)
  } catch {
    return undefined
  }
}

function pairsOf (query: string | undefined, decode: QueryRule['decode']): Array<[string, string]> | string {
  if (query === undefined) return []
  if (decode === 'form') return Array.from(new URLSearchParams(query))
  const text = query.slice(1)
  if (text === '') return 'empty query'
  if (text.includes('?')) return 'second question mark'
  const pairs: Array<[string, string]> = []
  for (const pair of text.split('&')) {
    const equals = pair.indexOf('=')
    if (equals < 1) return 'parameter without a name or a value separator'
    const name = decodeStrict(pair.slice(0, equals))
    const value = decodeStrict(pair.slice(equals + 1))
    if (name === undefined || value === undefined) return 'bad escape or character'
    pairs.push([name, value])
  }
  return pairs
}

/** The reason the query is refused, or undefined; the tags of its values and the names present are added to the sets. */
function readQuery (query: string | undefined, rule: QueryRule, form: LinkForm, tags: Set<string>, present: Set<string>): string | undefined {
  const pairs = pairsOf(query, rule.decode)
  if (typeof pairs === 'string') return pairs
  const grouped = new Map<string, string[]>()
  for (const [raw, value] of pairs) {
    const name = rule.names === 'any-case' ? raw.toLowerCase() : raw
    if (rule.name !== undefined && readValue(name, { pattern: rule.name }) === undefined) return 'bad parameter name'
    if (rule.refuse?.some((prefix) => name.startsWith(prefix)) === true) return 'required parameter not understood'
    // Added to in place: a page chooses how often a name repeats, and a copy at each repeat costs the square of it.
    const values = grouped.get(name)
    if (values === undefined) grouped.set(name, [value])
    else values.push(value)
  }
  for (const [name, values] of grouped) {
    present.add(name)
    if (!Object.hasOwn(rule.params, name)) {
      if (rule.other === 'refuse') return 'unknown parameter'
      if (!values.every((value) => textAllowed(value, 'plain', form))) return 'bad character'
    }
  }
  for (const [name, param] of Object.entries(rule.params)) {
    const refusal = readParam(grouped.get(name) ?? [], param, form, tags)
    if (refusal !== undefined) return refusal
  }
  return undefined
}

function readParam (values: readonly string[], param: ParamRule, form: LinkForm, tags: Set<string>): string | undefined {
  if (values.length < (param.min ?? 0)) return 'parameter missing'
  if (param.max !== null && values.length > (param.max ?? 1)) return 'parameter repeated'
  const counted = new Map<number, number>()
  for (const value of values) {
    if (param.text !== undefined && !textAllowed(value, param.text, form)) return 'bad character'
    if (param.values === undefined) continue
    let matched: Matched | undefined
    let at = -1
    for (let index = 0; index < param.values.length && matched === undefined; index++) {
      matched = readValue(value, param.values[index]!)
      if (matched !== undefined) at = index
    }
    if (matched === undefined) return 'bad value'
    if (matched.tag !== undefined) tags.add(matched.tag)
    const count = (counted.get(at) ?? 0) + 1
    counted.set(at, count)
    if (count > (param.values[at]!.max ?? Infinity)) return 'value repeated'
  }
  return undefined
}

/** Whether the file keeps the question for the link: one of its `ask` fields is in it, in any case once decoded, or it cannot be decoded. */
export function asksFirst (url: string, file: LinkSchemeFile): boolean {
  if (file.ask === undefined || !new RegExp(`^${file.scheme.replace(/[.+]/g, '\\$&')}:`, 'iu').test(url)) return false
  try {
    return new RegExp(`[?&;](?:${file.ask.join('|')})\\s*=`, 'iu').test(decodeURIComponent(url))
  } catch {
    return true
  }
}
