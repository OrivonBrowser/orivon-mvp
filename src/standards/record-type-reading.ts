// The fields of a record type (orivon-record-type/2) that say how its records read, and the check of them. Every list is short, every number
// and word bounded, every spelling one of a closed few: the codec (record-reading.ts) reads nothing else, so a file cannot make it do more.

import { checkFlag, checkList, checkText, checkWhole, strictObject, type Json } from './validate-support.js'

/** A content id of the type, spelled as one of these. The spelling also fixes which of the four readings (contenthash bytes, text, typed address, DNSLink) it has. */
export type ContentSpelling =
  /** A multiformats CID in any base, written as CIDv1 in base32. A key's codec is never content when it is written as text or typed. */
  | { readonly spelling: 'cid' }
  /** A digest of one hash code and length, written in records as hex and as the identity CID of one codec. A hex of a length in `withheld` is named, never read. */
  | { readonly spelling: 'digest', readonly hash: number, readonly bytes: number, readonly codec: number, readonly withheld?: readonly WithheldLength[] }
  /** `bytes` bytes written as base64url with no padding. */
  | { readonly spelling: 'base64url', readonly bytes: number }
  /** The hash of a file-sharing link: `xt=urn:<prefix>:<hash>` parameters of a link, a bare hash, or a hash spelled after `urn:`. */
  | { readonly spelling: 'info-hash', readonly hashes: readonly InfoHashForm[] }
  /** `0x` and `bytes` bytes in hex, written in lower case in the identity and with no `0x`. A text form only. */
  | { readonly spelling: 'file-pointer', readonly bytes: number }

export interface WithheldLength {
  /** The number of hex characters. */
  readonly hex: number
  /** What a value of that length is called in the words that say it is not read. */
  readonly word: string
}

export interface InfoHashForm {
  /** The urn word and the prefix of the identity form this hash fills. */
  readonly prefix: string
  /** The hash's hex characters, after `lead`. */
  readonly hex: number
  /** Hex that comes before the hash in the identity and in a link (a multihash's code and length); lower case. */
  readonly lead?: string
  /** The hash may also be written in 32 base32 characters. */
  readonly base32?: true
  /** The hash may be written with no `urn:<prefix>:` before it. At most one form is bare. */
  readonly bare?: true
}

/** A key whose latest value a reader reads: its CID codec, the base it is written in, and what a person calls it. */
export interface KeySpelling {
  readonly spelling: 'key'
  readonly codec: number
  readonly base: 'base32' | 'base36'
  readonly name: string
}

/** A contenthash that names this type: by its varint code, or by being the UTF-8 text of an address of the named text form. `word` says the record when it does not read. */
export type ContenthashEntry =
  | { readonly code: number, readonly reads: 'content' | 'key-or-dns', readonly word: string }
  | { readonly textForm: string, readonly word: string }

/** What a text form's value is: content (the type's spelling), a key or a DNS name, a contract with its chain, or a web address. */
export type TextReads = 'content' | 'key-or-dns' | 'contract' | 'web-address'

export interface TextForm {
  /** The word a resolver's answer calls this form of record. */
  readonly protocol: string
  /** What the value starts with; the first is the one written. */
  readonly prefixes: readonly string[]
  readonly reads: TextReads
  /** The value may be written with no prefix. At most one form of a type is bare. */
  readonly bare?: true
  /** A resolver may write a name's default in this form (its first prefix required). */
  readonly asDefault?: true
  /** A `contract` form: the chains a record may name by short name or number; the first is the default. */
  readonly chains?: readonly ChainNames[]
}

export interface ChainNames {
  readonly name: string
  readonly ids: readonly string[]
}

export interface DnslinkNamespace {
  /** A DNSLink value that starts with this is a record of the type. */
  readonly namespace: string
  /** The rest must read as the type's content; otherwise it is told apart by the namespace alone. */
  readonly checked?: true
}

const MAX_ENTRIES = 4
const MAX_CODE = 2 ** 32 - 1
const MAX_WORD = 40
const MAX_NAME = 24
const WORD = /^[a-z][a-z0-9]{0,15}$/
const PREFIX = /^[\x21-\x7e]{1,16}$/
const CHAIN = /^[a-z0-9-]{1,32}$/
const NAMESPACE = /^\/[a-z0-9]{1,16}\/$/
const LEAD = /^(?:[0-9a-f]{2}){1,4}$/
const CONTENT_SPELLINGS: Readonly<Record<string, { readonly required: readonly string[], readonly optional: readonly string[] }>> = {
  cid: { required: [], optional: [] },
  digest: { required: ['hash', 'bytes', 'codec'], optional: ['withheld'] },
  base64url: { required: ['bytes'], optional: [] },
  'info-hash': { required: ['hashes'], optional: [] },
  'file-pointer': { required: ['bytes'], optional: [] }
}
/** The spellings a contenthash value is read in, and those a DNSLink value of a checked namespace is. */
const BYTE_SPELLINGS = ['cid', 'digest', 'base64url']
const DNSLINK_SPELLINGS = ['base64url', 'info-hash']
const KEY_BASES = ['base32', 'base36']
const TEXT_READS = ['content', 'key-or-dns', 'contract', 'web-address']

const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value)

function checkWord (value: unknown, path: string, errors: string[]): void {
  if (typeof value !== 'string' || !WORD.test(value)) errors.push(`${path}: must be a lower case word`)
}

function checkContent (content: unknown, errors: string[]): void {
  const spelling = isObject(content) ? content.spelling : undefined
  if (typeof spelling !== 'string' || !Object.hasOwn(CONTENT_SPELLINGS, spelling)) {
    errors.push(`content.spelling: must be one of ${Object.keys(CONTENT_SPELLINGS).join(', ')}`)
    return
  }
  const fields = CONTENT_SPELLINGS[spelling] as NonNullable<(typeof CONTENT_SPELLINGS)[string]>
  const object = strictObject(content, 'content', ['spelling', ...fields.required], fields.optional, errors)
  if (object === null) return
  if (Object.hasOwn(object, 'hash')) checkWhole(object.hash, 'content.hash', 0, MAX_CODE, errors)
  if (Object.hasOwn(object, 'codec')) checkWhole(object.codec, 'content.codec', 0, MAX_CODE, errors)
  if (Object.hasOwn(object, 'bytes')) checkWhole(object.bytes, 'content.bytes', 1, 64, errors)
  if (object.withheld !== undefined) checkWithheld(object.withheld, Number(object.bytes), errors)
  if (spelling === 'info-hash') checkHashes(object.hashes, errors)
}

function checkWithheld (withheld: unknown, bytes: number, errors: string[]): void {
  const list = checkList(withheld, 'content.withheld', MAX_ENTRIES, errors)
  list?.forEach((entry, index) => {
    const path = `content.withheld[${index}]`
    const one = strictObject(entry, path, ['hex', 'word'], [], errors)
    if (one === null) return
    checkWhole(one.hex, `${path}.hex`, 2, 256, errors)
    if (Number(one.hex) % 2 !== 0 || Number(one.hex) === bytes * 2) errors.push(`${path}.hex: must be an even number other than the length of the content`)
    checkText(one.word, `${path}.word`, MAX_WORD, errors)
  })
}

function checkHashes (hashes: unknown, errors: string[]): void {
  const list = checkList(hashes, 'content.hashes', MAX_ENTRIES, errors)
  const seen = new Set<unknown>()
  let bare = 0
  list?.forEach((entry, index) => {
    const path = `content.hashes[${index}]`
    const one = strictObject(entry, path, ['prefix', 'hex'], ['lead', 'base32', 'bare'], errors)
    if (one === null) return
    checkWord(one.prefix, `${path}.prefix`, errors)
    if (seen.has(one.prefix)) errors.push(`${path}.prefix: ${String(one.prefix)} is already a hash of this type`)
    seen.add(one.prefix)
    checkWhole(one.hex, `${path}.hex`, 2, 128, errors)
    if (Number(one.hex) % 2 !== 0) errors.push(`${path}.hex: must be an even number`)
    if (one.lead !== undefined && (typeof one.lead !== 'string' || !LEAD.test(one.lead))) errors.push(`${path}.lead: must be 1 to 4 bytes in lower case hex`)
    checkFlag(one.base32, `${path}.base32`, errors)
    checkFlag(one.bare, `${path}.bare`, errors)
    if (one.base32 === true && (one.lead !== undefined || (Number(one.hex) * 4) % 5 !== 0)) errors.push(`${path}.base32: needs no lead and a hash whose bits are a whole number of base32 characters`)
    if (one.bare === true) bare += 1
  })
  if (bare > 1) errors.push('content.hashes: at most one hash may be written bare')
}

function checkKey (key: unknown, errors: string[]): void {
  const object = strictObject(key, 'key', ['spelling', 'codec', 'base', 'name'], [], errors)
  if (object === null) return
  if (object.spelling !== 'key') errors.push('key.spelling: must be "key"')
  checkWhole(object.codec, 'key.codec', 0, MAX_CODE, errors)
  if (typeof object.base !== 'string' || !KEY_BASES.includes(object.base)) errors.push(`key.base: must be one of ${KEY_BASES.join(', ')}`)
  checkText(object.name, 'key.name', MAX_NAME, errors)
}

function checkContenthash (entries: unknown, errors: string[]): void {
  const list = checkList(entries, 'contenthash', MAX_ENTRIES, errors)
  const codes = new Set<unknown>()
  list?.forEach((entry, index) => {
    const path = `contenthash[${index}]`
    const one = strictObject(entry, path, ['word'], ['code', 'reads', 'textForm'], errors)
    if (one === null) return
    checkText(one.word, `${path}.word`, MAX_WORD, errors)
    if (Object.hasOwn(one, 'code') === Object.hasOwn(one, 'textForm')) {
      errors.push(`${path}: must have a code or a textForm, not both`)
      return
    }
    if (Object.hasOwn(one, 'code')) {
      checkWhole(one.code, `${path}.code`, 0, MAX_CODE, errors)
      if (one.reads !== 'content' && one.reads !== 'key-or-dns') errors.push(`${path}.reads: must be "content" or "key-or-dns"`)
      if (codes.has(one.code)) errors.push(`${path}.code: ${String(one.code)} is already a code of this type`)
      codes.add(one.code)
    } else {
      checkWord(one.textForm, `${path}.textForm`, errors)
      if (Object.hasOwn(one, 'reads')) errors.push(`${path}.reads: a text form reads as that form does`)
    }
  })
}

function checkChains (chains: unknown, path: string, errors: string[]): void {
  checkList(chains, path, MAX_ENTRIES, errors)?.forEach((entry, index) => {
    const one = strictObject(entry, `${path}[${index}]`, ['name', 'ids'], [], errors)
    if (one === null) return
    if (typeof one.name !== 'string' || !CHAIN.test(one.name)) errors.push(`${path}[${index}].name: must be a lower case label`)
    checkList(one.ids, `${path}[${index}].ids`, MAX_ENTRIES, errors)?.forEach((id, at) => {
      if (typeof id !== 'string' || !CHAIN.test(id)) errors.push(`${path}[${index}].ids[${at}]: must be a lower case label`)
    })
  })
}

function checkTextForms (entries: unknown, errors: string[]): void {
  const list = checkList(entries, 'text', MAX_ENTRIES, errors)
  const protocols = new Set<unknown>()
  const prefixes = new Set<unknown>()
  let bare = 0
  list?.forEach((entry, index) => {
    const path = `text[${index}]`
    const one = strictObject(entry, path, ['protocol', 'prefixes', 'reads'], ['bare', 'asDefault', 'chains'], errors)
    if (one === null) return
    checkWord(one.protocol, `${path}.protocol`, errors)
    if (protocols.has(one.protocol)) errors.push(`${path}.protocol: ${String(one.protocol)} is already a form of this type`)
    protocols.add(one.protocol)
    const reads = typeof one.reads === 'string' && TEXT_READS.includes(one.reads) ? one.reads : undefined
    if (reads === undefined) errors.push(`${path}.reads: must be one of ${TEXT_READS.join(', ')}`)
    if (!Array.isArray(one.prefixes) || one.prefixes.length === 0 || one.prefixes.length > MAX_ENTRIES) errors.push(`${path}.prefixes: must be a list of 1 to ${MAX_ENTRIES} prefixes`)
    else {
      for (const prefix of one.prefixes) {
        if (typeof prefix !== 'string' || !PREFIX.test(prefix)) errors.push(`${path}.prefixes: each must be 1 to 16 visible ASCII characters`)
        else if (prefixes.has(prefix)) errors.push(`${path}.prefixes: ${prefix} is already a prefix of this type`)
        else prefixes.add(prefix)
      }
      if (reads === 'web-address' && (one.prefixes.length !== 1 || one.prefixes[0] !== `${String(one.protocol)}://`)) errors.push(`${path}.prefixes: a web address form is the one prefix "<protocol>://"`)
    }
    checkFlag(one.bare, `${path}.bare`, errors)
    checkFlag(one.asDefault, `${path}.asDefault`, errors)
    if (one.bare === true) {
      bare += 1
      if (reads === 'key-or-dns' || reads === 'web-address') errors.push(`${path}.bare: only content and a contract may be written with no prefix`)
    }
    if (reads === 'contract') checkChains(one.chains, `${path}.chains`, errors)
    else if (one.chains !== undefined) errors.push(`${path}.chains: only a contract form names chains`)
  })
  if (bare > 1) errors.push('text: at most one form may be written bare')
}

function checkDnslink (entries: unknown, errors: string[]): void {
  const seen = new Set<unknown>()
  checkList(entries, 'dnslink', MAX_ENTRIES, errors)?.forEach((entry, index) => {
    const path = `dnslink[${index}]`
    const one = strictObject(entry, path, ['namespace'], ['checked'], errors)
    if (one === null) return
    if (typeof one.namespace !== 'string' || !NAMESPACE.test(one.namespace)) errors.push(`${path}.namespace: must be a word between two slashes`)
    else if (seen.has(one.namespace)) errors.push(`${path}.namespace: ${one.namespace} is already a namespace of this type`)
    seen.add(one.namespace)
    checkFlag(one.checked, `${path}.checked`, errors)
  })
}

/** What the fields of a definition need of one another: a reading that needs content or a key finds it, and the identity prefixes the spelling writes are forms of the type that its record fixes. */
function checkTogether (definition: Json, errors: string[], formsOk: boolean): void {
  const content = definition.content as Json | undefined
  const spelling = typeof content?.spelling === 'string' ? content.spelling : undefined
  const needs = (what: 'content' | 'key', path: string): void => {
    if (definition[what] === undefined) errors.push(`${path}: the record type declares no ${what}`)
  }
  const texts = Array.isArray(definition.text) ? definition.text.filter(isObject) : []
  for (const [index, entry] of (Array.isArray(definition.contenthash) ? definition.contenthash : []).entries()) {
    if (!isObject(entry)) continue
    const path = `contenthash[${index}]`
    if (entry.reads === 'content') {
      needs('content', path)
      if (spelling !== undefined && !BYTE_SPELLINGS.includes(spelling)) errors.push(`${path}: a content id spelled ${spelling} is not carried as bytes`)
    }
    if (entry.reads === 'key-or-dns') needs('key', path)
    if (typeof entry.textForm === 'string' && !texts.some((form) => form.protocol === entry.textForm && form.reads === 'content')) errors.push(`${path}.textForm: names no text form that reads content`)
  }
  for (const [index, form] of texts.entries()) {
    if (form.reads === 'content') needs('content', `text[${index}]`)
    if (form.reads === 'key-or-dns') needs('key', `text[${index}]`)
  }
  for (const [index, entry] of (Array.isArray(definition.dnslink) ? definition.dnslink : []).entries()) {
    if (!isObject(entry) || entry.checked !== true) continue
    needs('content', `dnslink[${index}]`)
    if (spelling !== undefined && !DNSLINK_SPELLINGS.includes(spelling)) errors.push(`dnslink[${index}]: a content id spelled ${spelling} is not read from a DNSLink value`)
  }
  if (!formsOk || content === undefined || spelling === undefined || !Array.isArray(definition.identifierForms)) return
  const fixed = [...new Set(definition.identifierForms.filter(isObject).filter((form) => form.fixedByRecord === true).map((form) => form.prefix))]
  const written = spelling === 'info-hash' && Array.isArray(content.hashes) ? content.hashes.filter(isObject).map((one) => one.prefix) : undefined
  if (written === undefined && fixed.length !== 1) errors.push('content: the record type must have exactly one identifier form its record fixes')
  if (written !== undefined && written.some((prefix) => !fixed.includes(prefix))) errors.push('content.hashes: each prefix must be an identifier form its record fixes')
}

/** Checks the reading fields of `definition`; every problem is appended to `errors`. `formsOk`: its identifier forms are well formed, so the reading may be held against them. */
export function checkReading (definition: Json, errors: string[], formsOk: boolean): void {
  const before = errors.length
  if (Object.hasOwn(definition, 'content')) checkContent(definition.content, errors)
  if (Object.hasOwn(definition, 'key')) checkKey(definition.key, errors)
  if (Object.hasOwn(definition, 'contenthash')) checkContenthash(definition.contenthash, errors)
  if (Object.hasOwn(definition, 'text')) checkTextForms(definition.text, errors)
  if (Object.hasOwn(definition, 'dnslink')) checkDnslink(definition.dnslink, errors)
  if (errors.length === before) checkTogether(definition, errors, formsOk)
}
