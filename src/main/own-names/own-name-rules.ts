// What makes a way of writing an address acceptable, how typed text fits it and what address it opens. The store, the Settings domain and the
// address bar all ask here, so a way of writing is judged one way whichever door it came through.
import { domainToUnicode } from 'node:url'
import { parseOmniboxInput } from '../browsing/omnibox.js'

export const MAX_NAME_LENGTH = 60
export const MAX_WRITTEN_LENGTH = 100
export const MAX_OPENS_LENGTH = 2048
/** Longer text is no name; it also bounds what matching two placeholders costs at every key. */
export const MAX_TYPED_LENGTH = 512

export interface OwnNameDraft {
  readonly name: string
  readonly written: string
  readonly opens: string
}

export type OwnNameField = 'name' | 'written' | 'opens'
export type OwnNameReason = 'required' | 'too-long' | 'format' | 'space' | 'placeholders' | 'apart' | 'sign' | 'unknown' | 'address'

export type OwnNameCheck =
  | { readonly ok: true, readonly value: OwnNameDraft }
  | { readonly ok: false, readonly field: OwnNameField, readonly reason: OwnNameReason }

const PLACEHOLDER = /\{([a-z]{1,20})\}/g
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/
const INVISIBLE = /[\p{C}]/u
const SIGN = /[^\p{L}\p{N}\p{M}]/u
/** What a host value may hold: letters, digits, hyphens and dots. */
const HOST_VALUE = /^[\p{L}\p{M}\p{N}.-]+$/u

export interface Written {
  /** The text around the placeholders, one more than the placeholders. */
  readonly literals: readonly string[]
  readonly names: readonly string[]
}

/** `text` cut into literals and placeholder names, or undefined when a brace is left over. */
function cut (text: string): Written | undefined {
  const parts = text.split(PLACEHOLDER)
  const literals = parts.filter((_, index) => index % 2 === 0)
  if (literals.some((literal) => /[{}]/.test(literal))) return undefined
  return { literals, names: parts.filter((_, index) => index % 2 === 1) }
}

function writtenProblem (written: string): OwnNameReason | undefined {
  if (written === '') return 'required'
  if (written.length > MAX_WRITTEN_LENGTH) return 'too-long'
  if (/\s/.test(written)) return 'space'
  const parts = INVISIBLE.test(written) ? undefined : cut(written)
  if (parts === undefined) return 'format'
  const { literals, names } = parts
  if (names.length < 1 || names.length > 2 || new Set(names).size !== names.length) return 'placeholders'
  if (names.length === 2 && literals[1] === '') return 'apart'
  return literals.some((literal) => SIGN.test(literal)) ? undefined : 'sign'
}

/** A way of writing in its parts, or undefined for one that breaks a rule. */
export function parseWritten (written: string): Written | undefined {
  return writtenProblem(written) === undefined ? cut(written) : undefined
}

function opensProblem (opens: string, names: readonly string[]): OwnNameReason | undefined {
  if (opens === '') return 'required'
  if (opens.length > MAX_OPENS_LENGTH) return 'too-long'
  const parts = CONTROL.test(opens) ? undefined : cut(opens)
  if (parts === undefined || parts.names.some((name) => !names.includes(name))) return 'unknown'
  return parts.names.length === 0 ? 'placeholders' : undefined
}

/** Every rule but whether the address opens, which depends on what is installed now: what a stored entry is read by. */
export function checkShape (draft: OwnNameDraft): OwnNameCheck {
  const value = { name: draft.name.trim(), written: draft.written.trim().normalize('NFKC'), opens: draft.opens.trim() }
  const refuse = (field: OwnNameField, reason: OwnNameReason): OwnNameCheck => ({ ok: false, field, reason })
  if (value.name === '') return refuse('name', 'required')
  if (value.name.length > MAX_NAME_LENGTH) return refuse('name', 'too-long')
  if (CONTROL.test(value.name)) return refuse('name', 'format')
  const written = writtenProblem(value.written)
  if (written !== undefined) return refuse('written', written)
  const opens = opensProblem(value.opens, (cut(value.written) as Written).names)
  return opens === undefined ? { ok: true, value } : refuse('opens', opens)
}

/** `checkShape`, and whether what it opens, filled with a sample, is an address the address bar opens. */
export function checkOwnName (draft: OwnNameDraft): OwnNameCheck {
  const check = checkShape(draft)
  if (!check.ok) return check
  const sample = new Map((cut(check.value.written) as Written).names.map((name) => [name, 'sample']))
  return addressOf(check.value.opens, sample) === undefined ? { ok: false, field: 'opens', reason: 'address' } : check
}

/** The values `text` holds where `written` has placeholders, or undefined when it does not fit the whole of it. */
export function matchWritten (written: string, text: string): ReadonlyMap<string, string> | undefined {
  const typed = text.trim().normalize('NFKC')
  const parts = typed.length > MAX_TYPED_LENGTH || /\s/.test(typed) ? undefined : parseWritten(written)
  if (parts === undefined) return undefined
  const escaped = parts.literals.map((literal) => literal.replace(/[.*+?^$()|[\]\\]/g, '\\$&'))
  const found = new RegExp(`^${escaped.join('([^/?#\\s]+?)')}$`, 'u').exec(typed)
  return found === null ? undefined : new Map(parts.names.map((name, index) => [name, found[index + 1] as string]))
}

/** Where the host of `opens` starts and ends: after a scheme and its `//`, up to the first path, query or fragment. */
function authorityOf (opens: string): readonly [number, number] {
  const start = /^[a-z][a-z0-9+.-]*:\/\//i.exec(opens)?.[0].length ?? 0
  const end = opens.slice(start).search(/[/?#\\]/)
  return [start, end === -1 ? opens.length : start + end]
}

/** `opens` with each placeholder replaced, or undefined when a value may not stand where its placeholder is. */
function filled (opens: string, values: ReadonlyMap<string, string>): { readonly text: string, readonly host: string } | undefined {
  const [start, end] = authorityOf(opens)
  let bad = false
  const fill = (part: string, inHost: boolean): string => part.replace(PLACEHOLDER, (_, name: string) => {
    const value = values.get(name) ?? ''
    if (inHost) { bad ||= !HOST_VALUE.test(value); return value }
    // A dot segment changes the path it is put in, encoded or not.
    bad ||= value === '.' || value === '..'
    try { return encodeURIComponent(value) } catch { bad = true; return '' }
  })
  const host = fill(opens.slice(start, end), true)
  const text = fill(opens.slice(0, start), false) + host + fill(opens.slice(end), false)
  return bad ? undefined : { text, host }
}

/** The address `opens` stands for with `values`, or undefined when it is none the address bar opens or its host is not what was filled in. */
function addressOf (opens: string, values: ReadonlyMap<string, string>): string | undefined {
  const made = filled(opens, values)
  if (made === undefined) return undefined
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(made.text) ? made.text : `https://${made.text}`)
  } catch {
    return undefined
  }
  if (url.username !== '' || url.password !== '') return undefined
  // A number in the host is read as an IPv4 address: the parsed host must be the one typed, in letters or in Punycode.
  const typed = made.host.toLowerCase().replace(/:\d*$/, '')
  if (url.hostname !== typed && domainToUnicode(url.hostname) !== typed) return undefined
  const result = parseOmniboxInput(made.text, undefined, () => undefined)
  return result.kind === 'url' ? result.url : undefined
}

/** The address the text is offered to open with this way of writing, or undefined when it does not fit or leads to no address. */
export function offeredUrl (entry: Pick<OwnNameDraft, 'written' | 'opens'>, text: string): string | undefined {
  const values = matchWritten(entry.written, text)
  return values === undefined ? undefined : addressOf(entry.opens, values)
}
