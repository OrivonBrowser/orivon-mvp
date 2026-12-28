// How the records of a name read, as the record types (record-types/) say: a contenthash by its code, a text record by its prefix, a default by
// its protocol word, a DNSLink value by its namespace, a typed address by the spelling of the type's content or key. One synchronous codec
// that names no network: which code, prefix or namespace is whose, and how content is spelled, is the data's. Nothing is repaired: a value with
// a path, a stray space or an unknown form is no record.

import { varint } from 'multiformats'
import type { CID } from 'multiformats/cid'
import type { ContenthashEntry, RecordTypeDefinition, TextForm } from './record-type.js'
import { RECORD_TYPES, UNREAD_CODE_NAMES } from './record-types/index.js'
import { contentReaderOf, keyReaderOf, type ContentRead, type ContentReader, type KeyRead, type KeyReader } from './record-spellings.js'

/**
 * What a record names. Content is named by an identifier of the prefix its record type gives it (`<prefix>:<value>`): the codec checks the value is spelled as the type spells content,
 * and that the identifier is one of the forms the type's data says its record fixes is checked where a source's report is (`checkReport`), never here. A key is named by the
 * key's canonical spelling; `dnslink` is a DNS name whose published value is the record, of the type that named it; `target` is the one value
 * a reader of the name already read. `url`, `web3`, `ddoc-root` and `link` name no content by id.
 */
export type RecordPointer =
  | { readonly kind: 'content', readonly type: string, readonly identity: string }
  | { readonly kind: 'key', readonly type: string, readonly key: string }
  | { readonly kind: 'dnslink', readonly type: string, readonly domain: string, readonly target?: string }
  | { readonly kind: 'url', readonly scheme: string, readonly url: string }
  | { readonly kind: 'web3', readonly address: string, readonly chain: string }
  | { readonly kind: 'ddoc-root', readonly bundleHash: string }
  | { readonly kind: 'link', readonly url: string }
  | { readonly kind: 'unsupported', readonly protocol: string }

/** The longest text record value read: a longer one is no record, whatever it holds. */
export const MAX_TEXT_RECORD_LENGTH = 2048

/** A DDOC bundle's hash as a text record writes it: the algorithm, a colon and 64 digits of lower case hex. */
const BUNDLE_HASH = /^sha256:[0-9a-f]{64}$/
const VISIBLE_ASCII = /^[\x21-\x7e]+$/
const NOT_A_ROOT = /[/?#\s]/
const ADDRESS_HEX = '0x[0-9a-fA-F]{40}'
const PREFIXED_CONTRACT = new RegExp(`^(${ADDRESS_HEX})(?::([A-Za-z0-9-]{1,32}))?$`)
const BARE_ADDRESS = new RegExp(`^${ADDRESS_HEX}$`)
const CHAIN_ADDRESS = new RegExp(`^([A-Za-z0-9-]{1,32}):(${ADDRESS_HEX})$`)

interface Typed {
  readonly definition: RecordTypeDefinition
  readonly content?: ContentReader
  readonly key?: KeyReader
}

const TYPES: ReadonlyMap<string, Typed> = new Map(RECORD_TYPES.map((definition): [string, Typed] => [definition.recordType, {
  definition,
  ...(definition.content === undefined ? {} : { content: contentReaderOf(definition) }),
  ...(definition.key === undefined ? {} : { key: keyReaderOf(definition.key) })
}]))

const CODES = new Map<number, { readonly typed: Typed, readonly entry: Extract<ContenthashEntry, { code: number }> }>()
const TEXT_HASHES: Array<{ readonly bytes: Uint8Array, readonly typed: Typed, readonly form: TextForm, readonly word: string }> = []
for (const typed of TYPES.values()) {
  for (const entry of typed.definition.contenthash ?? []) {
    if ('code' in entry) CODES.set(entry.code, { typed, entry })
    else {
      const form = typed.definition.text?.find((candidate) => candidate.protocol === entry.textForm)
      if (form !== undefined) TEXT_HASHES.push({ bytes: new TextEncoder().encode(form.prefixes[0]), typed, form, word: entry.word })
    }
  }
}

const unsupported = (protocol: string): RecordPointer => ({ kind: 'unsupported', protocol })

function pointerOfContent (type: string, read: ContentRead | undefined): RecordPointer | undefined {
  if (read === undefined) return undefined
  return typeof read === 'string' ? { kind: 'content', type, identity: read } : unsupported(read.word)
}

function pointerOfKey (type: string, read: KeyRead | undefined): RecordPointer | undefined {
  if (read === undefined) return undefined
  return 'key' in read ? { kind: 'key', type, key: read.key } : { kind: 'dnslink', type, domain: read.domain }
}

function linkPointer (value: string): RecordPointer | undefined {
  if (!VISIBLE_ASCII.test(value) || !/^https?:\/\//.test(value) || value.includes('\\')) return undefined
  try {
    const url = new URL(value)
    const open = (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname !== '' && url.username === '' && url.password === ''
    return open ? { kind: 'link', url: url.href } : undefined
  } catch {
    return undefined
  }
}

/** Whether `text` is an absolute URL of `scheme`: written `<scheme>://host...` with no credentials, query or fragment. The path is free. */
function webAddress (scheme: string, text: string): RecordPointer | undefined {
  if (!VISIBLE_ASCII.test(text) || !text.startsWith(`${scheme}://`) || text.includes('?') || text.includes('#') || text.includes('\\')) return undefined
  const authority = text.slice(scheme.length + 3).split('/')[0] ?? ''
  if (authority === '' || authority.includes('@')) return undefined
  try {
    const url = new URL(text)
    return url.protocol === `${scheme}:` && url.hostname !== '' && url.username === '' && url.password === '' ? { kind: 'url', scheme, url: new URL(text).href } : undefined
  } catch {
    return undefined
  }
}

/** The contract a text names, in the spellings a record has: the address, the chain's label before it or after a prefixed one. A chain is read by its short name or number, any other label as written. */
function contractOf (form: TextForm, prefixed: boolean, text: string): RecordPointer | undefined {
  const found = prefixed ? prefixedContract(text) : bareContract(text)
  if (found === undefined || (found.label !== undefined && /^0\d/.test(found.label))) return undefined
  const chains = form.chains ?? []
  const lowered = found.label?.toLowerCase()
  const chain = lowered === undefined ? chains[0]?.name : chains.find((known) => known.ids.includes(lowered))?.name ?? lowered
  return chain === undefined ? undefined : { kind: 'web3', address: found.address.toLowerCase(), chain }
}

function prefixedContract (text: string): { readonly address: string, readonly label: string | undefined } | undefined {
  const match = PREFIXED_CONTRACT.exec(text)
  return match === null ? undefined : { address: match[1] as string, label: match[2] }
}

function bareContract (text: string): { readonly address: string, readonly label: string | undefined } | undefined {
  if (BARE_ADDRESS.test(text)) return { address: text, label: undefined }
  const match = CHAIN_ADDRESS.exec(text)
  return match === null ? undefined : { address: match[2] as string, label: match[1] as string }
}

function readForm (typed: Typed, form: TextForm, prefix: string | undefined, value: string): RecordPointer | undefined {
  const rest = prefix === undefined ? value : value.slice(prefix.length)
  const type = typed.definition.recordType
  switch (form.reads) {
    case 'content': {
      if (typed.content === undefined || (typed.content.rooted && (rest === '' || NOT_A_ROOT.test(rest)))) return undefined
      return pointerOfContent(type, typed.content.text(rest))
    }
    case 'key-or-dns':
      return typed.key === undefined || rest === '' || NOT_A_ROOT.test(rest) ? undefined : pointerOfKey(type, typed.key.text(rest))
    case 'contract': return contractOf(form, prefix !== undefined, rest)
    case 'web-address': return webAddress(form.protocol, value)
  }
}

/**
 * The pointer a text record of `type` names, or undefined when the value is not a well-formed one of that type. A value starts with one of a
 * form's prefixes (the first form, and prefix, that does reads it) or, when the type has a form written bare, is that form's value. `ddoc` and
 * `link` are no record type's: a bundle hash and a link a name offers.
 */
export function readText (type: string, value: string): RecordPointer | undefined {
  if (value === '' || value.length > MAX_TEXT_RECORD_LENGTH) return undefined
  if (type === 'ddoc') return BUNDLE_HASH.test(value) ? { kind: 'ddoc-root', bundleHash: value } : undefined
  if (type === 'link') return linkPointer(value)
  const typed = TYPES.get(type)
  const forms = typed?.definition.text ?? []
  if (typed === undefined) return undefined
  for (const form of forms) {
    for (const prefix of form.prefixes) if (value.startsWith(prefix)) return readForm(typed, form, prefix, value)
  }
  const bare = forms.find((form) => form.bare === true)
  return bare === undefined ? undefined : readForm(typed, bare, undefined, value)
}

/**
 * The default a resolver writes for a name (`protocol` is its word for the form, `value` what it wrote): the value must start with the
 * form's first prefix, and name something a name can be: content, a key, a DNS name or a contract. A value that is named but not read is none.
 */
export function readDefault (protocol: string, value: string): RecordPointer | undefined {
  for (const typed of TYPES.values()) {
    for (const form of typed.definition.text ?? []) {
      if (form.asDefault !== true || form.protocol !== protocol) continue
      if (!value.startsWith(form.prefixes[0] as string)) return undefined
      const pointer = readText(typed.definition.recordType, value)
      return pointer === undefined || pointer.kind === 'unsupported' ? undefined : pointer
    }
  }
  return undefined
}

/**
 * What a contenthash names: a varint code and its value, or the UTF-8 text of an address of a form the types say a contenthash may be (checked
 * first: `validateRecordTypes` refuses a code whose bytes begin with such a prefix, so a value that does is that text, never a code's). `undefined` for
 * an empty contenthash, which is no record. A code no type reads is unsupported, named when `unread-codes.json` names it.
 */
export function readContenthash (bytes: Uint8Array): RecordPointer | undefined {
  if (bytes.length === 0) return undefined
  for (const { bytes: prefix, typed, form, word } of TEXT_HASHES) {
    if (bytes.length < prefix.length || !prefix.every((byte, index) => bytes[index] === byte)) continue
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    } catch {
      return unsupported(`${word} (malformed)`)
    }
    return readForm(typed, form, form.prefixes[0], text) ?? unsupported(`${word} (malformed)`)
  }
  let code: number
  let offset: number
  try {
    [code, offset] = varint.decode(bytes)
  } catch {
    return unsupported('malformed')
  }
  const value = bytes.subarray(offset)
  const found = CODES.get(code)
  if (found === undefined) return unsupported(UNREAD_CODE_NAMES.get(code) ?? `0x${code.toString(16)}`)
  const type = found.typed.definition.recordType
  const malformed = unsupported(`${found.entry.word} (malformed)`)
  if (found.entry.reads === 'content') return pointerOfContent(type, found.typed.content?.bytes?.(value)) ?? malformed
  return pointerOfKey(type, found.typed.key?.bytes(value)) ?? malformed
}

/** The record type a DNSLink value stands for, by its namespace; a namespace that is checked also needs the rest to read as the type's content. Otherwise nothing. */
export function dnslinkTypeOf (value: string): string | undefined {
  for (const typed of TYPES.values()) {
    for (const entry of typed.definition.dnslink ?? []) {
      if (!value.startsWith(entry.namespace)) continue
      if (entry.checked !== true) return typed.definition.recordType
      return typed.content?.dnslink?.(value.slice(entry.namespace.length)) === undefined ? undefined : typed.definition.recordType
    }
  }
  return undefined
}

/** The content a bare value names in the spelling of `type`, as an address typed after a scheme writes it; none for a type whose content is only written as text, or for a key, a name or a path. */
export function contentOf (type: string, value: string): RecordPointer | undefined {
  const identity = TYPES.get(type)?.content?.typed?.(value)
  return identity === undefined ? undefined : { kind: 'content', type, identity }
}

/** The key a bare value names in the key spelling of `type`: the key in its canonical form, never a DNS name, a path or content of the type. */
export function keyOf (type: string, value: string): RecordPointer | undefined {
  const reader = TYPES.get(type)?.key
  if (reader === undefined || value.includes('.') || value.includes('/') || contentOf(type, value) !== undefined) return undefined
  const key = reader.typed(value)
  return key === undefined ? undefined : { kind: 'key', type, key }
}

/** A pointer as a resolver's answer writes it, with the protocol word of the form it is written in; undefined for one that is only shown. */
export function writtenOf (pointer: RecordPointer): { readonly protocol: string, readonly value: string } | undefined {
  switch (pointer.kind) {
    case 'content': {
      const typed = TYPES.get(pointer.type)
      const form = typed?.definition.text?.find((candidate) => candidate.reads === 'content')
      const spelled = typed?.content?.written(pointer.identity)
      return form === undefined || spelled === undefined ? undefined : { protocol: form.protocol, value: `${form.prefixes[0]}${spelled}` }
    }
    case 'key': return writtenName(pointer.type, pointer.key)
    case 'dnslink': return writtenName(pointer.type, pointer.domain)
    case 'web3': {
      const form = [...TYPES.values()].flatMap((typed) => typed.definition.text ?? []).find((candidate) => candidate.reads === 'contract')
      if (form === undefined) return undefined
      return { protocol: form.protocol, value: `${form.prefixes[0]}${pointer.address}${pointer.chain === form.chains?.[0]?.name ? '' : `:${pointer.chain}`}` }
    }
    case 'url': return { protocol: pointer.scheme, value: pointer.url }
    case 'ddoc-root': return { protocol: 'ddoc', value: pointer.bundleHash }
    case 'link': case 'unsupported': return undefined
  }
}

function writtenName (type: string, name: string): { readonly protocol: string, readonly value: string } | undefined {
  const form = TYPES.get(type)?.definition.text?.find((candidate) => candidate.reads === 'key-or-dns')
  return form === undefined ? undefined : { protocol: form.protocol, value: `${form.prefixes[0]}${name}` }
}

/** Whether the records of `type` may name a DNS name whose published value is the record: a text form of the type reads a key or a DNS name. */
export function readsDnsNames (type: string): boolean {
  return TYPES.get(type)?.definition.text?.some((form) => form.reads === 'key-or-dns') === true
}

/** The contenthash code (an ENSIP-7 protocol code) whose value is read as `reads` for records of `type`, or undefined when the type has none. */
export function contenthashCodeOf (type: string, reads: 'content' | 'key-or-dns'): number | undefined {
  const entry = TYPES.get(type)?.definition.contenthash?.find((candidate) => 'code' in candidate && candidate.reads === reads)
  return entry !== undefined && 'code' in entry ? entry.code : undefined
}

/** The multicodec a key of `type` is a CID of, or undefined for a type whose records name no key. */
export function keyCodecOf (type: string): number | undefined {
  return TYPES.get(type)?.definition.key?.codec
}

/** What a person calls the records of `type` (the badge of a load order row), or undefined when its data gives none. */
export function nameOf (type: string): string | undefined {
  return TYPES.get(type)?.definition.name
}

/** The text key a name's records of `type` are read from, or undefined when the type has none (a record that is no type's keeps its key beside its reader). */
export function textKeyOf (type: string): string | undefined {
  return TYPES.get(type)?.definition.textKey
}

/** Whether only a reader that hashes every block itself checks a record of `type`: a source's word that it checked the bytes is not the check. */
export function readerChecks (type: string): boolean {
  return TYPES.get(type)?.definition.readerChecks === true
}

/** Whether a bare value (an address typed after a scheme, a page's fetch by address) can name content of `type` outright: the type's content spelling has a typed reading. */
export function namesContentByAddress (type: string): boolean {
  return TYPES.get(type)?.content?.typed !== undefined
}

/** Whether a record of `type` fixes the content id (`cid:`) of its content: the one identity a pin keeps. */
export function fixesContentId (type: string): boolean {
  return TYPES.get(type)?.definition.identifierForms.some((form) => form.prefix === 'cid' && form.fixedByRecord) === true
}

/** Whether the records of `type` are read from a program on this computer: no row of it that reads servers is read for code while none that reads such a program is On. */
export function readsFromNodeOnly (type: string): boolean {
  return TYPES.get(type)?.definition.readsFromNodeOnly === true
}

/** The record types whose content is a digest: a hash's bytes, written in records as hex and as the CID of the one codec the type fixes. */
const DIGEST_TYPES: readonly Typed[] = [...TYPES.values()].filter((typed) => typed.definition.content?.spelling === 'digest')

/**
 * The digest `text` names, as lower case hex, for the record types that spell their content as one: the hex itself, or any CID, of any codec,
 * whose hash is the type's. Undefined for any other text, and in a build with no such type.
 */
export function digestHexOf (text: string): string | undefined {
  for (const { content } of DIGEST_TYPES) {
    const identity = content?.typed?.(text)
    const hex = identity === undefined ? undefined : content?.written(identity)
    if (hex !== undefined) return hex
  }
  return undefined
}

/** The digest a CID names, as lower case hex; undefined when the CID's hash is not the one a record type spells its content as. */
export function digestHexOfContentId (cid: CID): string | undefined {
  return digestHexOf(cid.toString())
}

/**
 * The CID the digest `hex` (in either case) is identified as, in the codec the record type fixes: the same content id a record of that type
 * carries after its identifier's prefix. Throws for text that is not a digest's hex, and in a build with no record type that spells its content as one.
 */
export function digestContentId (hex: string): string {
  for (const { content } of DIGEST_TYPES) {
    const identity = content?.typed?.(hex)
    if (identity !== undefined && content?.written(identity) === hex.toLowerCase()) return identity.slice(identity.indexOf(':') + 1)
  }
  throw new Error('not the hex of a digest a record type spells its content as')
}
