// The format of a link-scheme file (orivon-link-scheme/1): what a link of one URL scheme must look like before the browser offers it to a program
// or an app on this computer, and the links that show it. Orivon keeps one file per scheme it knows a grammar of. The reader is
// `src/protocols/links/grammar.ts`; this module only refuses a file that breaks a rule of the format, and says which.

import { checkList, checkText, checkWhole, strictObject } from '../validate-support.js'
import { checkPattern, checkValueKind, type ValueKind } from './link-values.js'

export const LINK_SCHEME_FORMAT = 'orivon-link-scheme/1'

export interface ParamRule {
  /** At least this many values, 0 when absent. */
  readonly min?: number
  /** At most this many: one when absent, `null` for any number. */
  readonly max?: number | null
  /** Each value is one of these kinds. Absent: any text. */
  readonly values?: readonly ValueKind[]
  /** `plain`: no control or bidirectional mark, and nothing that draws as blank when the link is handed out. `spelled`: any character while the link is kept, as `plain` when handed out. Absent: no rule on the characters. */
  readonly text?: 'plain' | 'spelled'
}

export interface QueryRule {
  /** `form`: as a browser reads a form (`+` is a space, a bad escape stays as written). `strict`: a name and `=` in every pair, `+` stays, a bad escape or malformed UTF-8 refuses the link. */
  readonly decode: 'form' | 'strict'
  /** `any-case`: names are lower-cased after decoding. */
  readonly names: 'exact' | 'any-case'
  /** Every name, after decoding, matches this pattern. */
  readonly name?: string
  readonly params: Readonly<Record<string, ParamRule>>
  /** A name not in `params` refuses the link, or is taken as any number of `plain` values. */
  readonly other: 'refuse' | 'plain'
  /** A name that begins with one of these refuses the link, listed or not. */
  readonly refuse?: readonly string[]
}

export interface LinkVectors {
  /** Read and accepted in both forms. */
  readonly handed: readonly string[]
  /** Accepted when kept, refused when handed out. */
  readonly kept: readonly string[]
  /** Refused in both forms. */
  readonly refused: readonly string[]
  /** Accepted in both forms, with the question kept for the system's app. */
  readonly asks: readonly string[]
}

export interface LinkSchemeFile {
  readonly format: typeof LINK_SCHEME_FORMAT
  /** The scheme, in lower case, as a link begins: `mailto`. */
  readonly scheme: string
  /** What the scheme's links open, in a person's words. */
  readonly about: string
  /** The longest link read, in characters. */
  readonly maxLength?: number
  /** The whole link is printable ASCII, and it is read as written; otherwise it is read as the URL parser reads it. */
  readonly ascii?: true
  readonly fragment?: 'refuse'
  readonly path?: 'none' | { readonly optional?: true, readonly values: readonly ValueKind[] }
  readonly query?: 'none' | QueryRule
  /** Names of which at least one must be present; `""` is the path. */
  readonly needs?: readonly string[]
  /** Every tag the matched values carry is the same. */
  readonly agree?: true
  /** Fields that keep the question for the system's app, in any case after decoding; a link that cannot be decoded asks. */
  readonly ask?: readonly string[]
  readonly vectors: LinkVectors
}

export type LinkSchemeValidation =
  | { readonly ok: true, readonly file: LinkSchemeFile }
  | { readonly ok: false, readonly errors: readonly string[] }

const SCHEME = /^[a-z][a-z0-9+.-]{0,30}$/
const PARAM_NAME = /^[a-z0-9][a-z0-9._-]{0,31}$/
const VECTOR_LISTS = ['handed', 'kept', 'refused', 'asks'] as const
const MAX_VECTORS = 64
const MAX_VECTOR_LENGTH = 8192

/** Checks `input` (parsed JSON) as a link-scheme file; every problem found is named. */
export function validateLinkScheme (input: unknown): LinkSchemeValidation {
  const errors: string[] = []
  const file = strictObject(input, 'link scheme', ['format', 'scheme', 'about', 'vectors'], ['maxLength', 'ascii', 'fragment', 'path', 'query', 'needs', 'agree', 'ask'], errors)
  if (file === null) return { ok: false, errors }
  if (file.format !== LINK_SCHEME_FORMAT) errors.push(`format: must be ${JSON.stringify(LINK_SCHEME_FORMAT)}`)
  if (typeof file.scheme !== 'string' || !SCHEME.test(file.scheme)) errors.push('scheme: must be a lower case URL scheme of at most 31 characters')
  checkText(file.about, 'about', 80, errors)
  if (file.maxLength !== undefined) checkWhole(file.maxLength, 'maxLength', 1, 4096, errors)
  if (file.ascii !== undefined && file.ascii !== true) errors.push('ascii: must be true when present')
  if (file.fragment !== undefined && file.fragment !== 'refuse') errors.push('fragment: must be "refuse" when present')
  if (file.agree !== undefined && file.agree !== true) errors.push('agree: must be true when present')
  const params = checkQuery(file.query, errors)
  const pathOptional = checkPath(file.path, errors)
  checkNeeds(file.needs, params, pathOptional, errors)
  checkAsk(file.ask, errors)
  if (file.agree === true && !carriesATag(file)) errors.push('agree: no value carries a tag')
  checkVectors(file.vectors, typeof file.scheme === 'string' ? file.scheme : '', errors)
  return errors.length === 0 ? { ok: true, file: input as LinkSchemeFile } : { ok: false, errors }
}

const ANY_KIND = ['pattern', 'decimal', 'bech32', 'base58check'] as const

function checkValues (list: unknown, path: string, errors: string[], counted: boolean): void {
  const kinds = checkList(list, path, 8, errors)
  kinds?.forEach((kind, index) => { checkValueKind(kind, `${path}[${index}]`, errors, ANY_KIND, counted) })
}

/** The path rule; whether it lets the path be empty. */
function checkPath (value: unknown, errors: string[]): boolean {
  if (value === undefined || value === 'none') return false
  const path = strictObject(value, 'path', ['values'], ['optional'], errors)
  if (path === null) return false
  if (path.optional !== undefined && path.optional !== true) errors.push('path.optional: must be true when present')
  checkValues(path.values, 'path.values', errors, false)
  return path.optional === true
}

/** The query rule; the names of its parameters. */
function checkQuery (value: unknown, errors: string[]): readonly string[] {
  if (value === undefined || value === 'none') return []
  const query = strictObject(value, 'query', ['decode', 'names', 'params', 'other'], ['name', 'refuse'], errors)
  if (query === null) return []
  if (query.decode !== 'form' && query.decode !== 'strict') errors.push('query.decode: form or strict')
  if (query.names !== 'exact' && query.names !== 'any-case') errors.push('query.names: exact or any-case')
  if (query.other !== 'refuse' && query.other !== 'plain') errors.push('query.other: refuse or plain')
  if (query.name !== undefined) checkPattern(query.name, undefined, 'query.name', errors)
  if (query.refuse !== undefined) {
    const prefixes = checkList(query.refuse, 'query.refuse', 8, errors)
    prefixes?.forEach((prefix, index) => {
      if (typeof prefix !== 'string' || !/^[a-z0-9._-]{1,16}$/.test(prefix)) errors.push(`query.refuse[${index}]: a prefix of lower case name characters`)
    })
  }
  const params = strictObject(query.params, 'query.params', [], Object.keys((query.params ?? {}) as object), errors)
  if (params === null) return []
  const names = Object.keys(params)
  if (names.length === 0 || names.length > 32) errors.push('query.params: 1 to 32 parameters')
  for (const name of names) {
    if (!PARAM_NAME.test(name)) errors.push(`query.params: ${JSON.stringify(name)} is not a parameter name (lower case letters, digits, dots, hyphens and underscores)`)
    checkParam(params[name], `query.params.${name}`, errors)
  }
  return names
}

function checkParam (value: unknown, path: string, errors: string[]): void {
  const param = strictObject(value, path, [], ['min', 'max', 'values', 'text'], errors)
  if (param === null) return
  if (param.min !== undefined) checkWhole(param.min, `${path}.min`, 0, 64, errors)
  if (param.max !== undefined && param.max !== null) checkWhole(param.max, `${path}.max`, 1, 64, errors)
  if (typeof param.min === 'number' && typeof param.max === 'number' && param.min > param.max) errors.push(`${path}: min is above max`)
  if (param.text !== undefined && param.text !== 'plain' && param.text !== 'spelled') errors.push(`${path}.text: plain or spelled`)
  if (param.values !== undefined) checkValues(param.values, `${path}.values`, errors, true)
}

function checkNeeds (value: unknown, params: readonly string[], pathOptional: boolean, errors: string[]): void {
  if (value === undefined) return
  const names = checkList(value, 'needs', 16, errors)
  names?.forEach((name, index) => {
    if (typeof name !== 'string') errors.push(`needs[${index}]: a parameter name, or "" for the path`)
    else if (name === '' ? !pathOptional : !params.includes(name)) errors.push(`needs[${index}]: ${name === '' ? 'the path is not optional, so it is always present' : `${JSON.stringify(name)} is not a parameter of the query`}`)
    else if (names.indexOf(name) !== index) errors.push(`needs[${index}]: ${JSON.stringify(name)} is listed twice`)
  })
}

function checkAsk (value: unknown, errors: string[]): void {
  if (value === undefined) return
  const names = checkList(value, 'ask', 8, errors)
  names?.forEach((name, index) => {
    if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{0,15}$/.test(name)) errors.push(`ask[${index}]: a field name in lower case`)
    else if (names.indexOf(name) !== index) errors.push(`ask[${index}]: ${JSON.stringify(name)} is listed twice`)
  })
}

function checkVectors (value: unknown, scheme: string, errors: string[]): void {
  const vectors = strictObject(value, 'vectors', VECTOR_LISTS, [], errors)
  if (vectors === null) return
  for (const list of VECTOR_LISTS) {
    const links = vectors[list]
    if (!Array.isArray(links) || links.length > MAX_VECTORS) {
      errors.push(`vectors.${list}: a list of at most ${MAX_VECTORS} links`)
      continue
    }
    links.forEach((link, index) => {
      if (typeof link !== 'string' || link.length === 0 || link.length > MAX_VECTOR_LENGTH) errors.push(`vectors.${list}[${index}]: a link of 1 to ${MAX_VECTOR_LENGTH} characters`)
      else if (list !== 'refused' && !link.toLowerCase().startsWith(`${scheme}:`)) errors.push(`vectors.${list}[${index}]: a link that is read begins with the scheme and a colon`)
    })
  }
  const count = (list: string): number => (Array.isArray(vectors[list]) ? (vectors[list] as unknown[]).length : 0)
  if (count('handed') === 0) errors.push('vectors.handed: at least one link read when handed out, so the file shows it accepts something')
  if (count('refused') + count('asks') === 0) errors.push('vectors.refused: at least one link refused or asked about, so the file shows it limits something')
}

/** Whether some value the file reads carries a tag: a stated one, the version of a base58check payload or the human-readable part of a bech32 text. */
function carriesATag (file: Record<string, unknown>): boolean {
  const kinds: unknown[] = []
  const path = file.path as { values?: unknown } | string | undefined
  if (typeof path === 'object' && Array.isArray(path.values)) kinds.push(...path.values)
  const query = file.query as { params?: Record<string, { values?: unknown } | undefined> } | string | undefined
  if (typeof query === 'object' && typeof query.params === 'object') {
    for (const param of Object.values(query.params)) if (Array.isArray(param?.values)) kinds.push(...param.values)
  }
  return kinds.some((kind) => {
    if (typeof kind !== 'object' || kind === null) return false
    const one = kind as { tag?: unknown, base58check?: unknown, bech32?: { hrp?: unknown } | null }
    return one.tag !== undefined || one.base58check !== undefined || (typeof one.bech32 === 'object' && one.bech32 !== null && one.bech32.hrp !== undefined)
  })
}
