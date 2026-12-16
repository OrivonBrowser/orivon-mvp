// The spellings a record type's content and key are written in (record-type-reading.ts), each as a reader with the readings it has: the bytes of
// a contenthash, the text of a record after its prefix, a bare value a typed address holds, and the rest of a DNSLink value. A spelling is
// one of a closed few; the type's data gives its parameters (a hash code and length, a byte count, the hashes a link names), never a word of code.

import { CID } from 'multiformats/cid'
import { base32 } from 'multiformats/bases/base32'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import type { MultihashDigest } from 'multiformats/hashes/interface'
import { dnsName } from './dns-name.js'
import type { InfoHashForm, KeySpelling } from './record-type-reading.js'
import type { RecordTypeDefinition } from './record-type.js'

/** What a spelling read: an identity, or the word of a value that is named and not read. */
export type ContentRead = string | { readonly word: string }

export interface ContentReader {
  /** The text after a prefix is one root: a value with a path, a query, a fragment or a space in it is no record. */
  readonly rooted: boolean
  readonly bytes?: (value: Uint8Array) => string | undefined
  readonly text: (rest: string) => ContentRead | undefined
  readonly typed?: (value: string) => string | undefined
  readonly dnslink?: (rest: string) => string | undefined
  /** What follows the prefix of a text record that names `identity`; undefined when this spelling cannot write it. */
  readonly written: (identity: string) => string | undefined
}

/** What a key spelling read: the key in its canonical form, or a DNS name whose published value is the record. */
export type KeyRead = { readonly key: string } | { readonly domain: string }

export interface KeyReader {
  readonly bytes: (value: Uint8Array) => KeyRead | undefined
  readonly text: (rest: string) => KeyRead | undefined
  readonly typed: (value: string) => string | undefined
}

const WORD = /^[A-Za-z0-9]{1,128}$/
const BASE58 = /^[1-9A-HJ-NP-Za-km-z]+$/
/** The two starts a bare peer ID has: a sha2-256 multihash in base58 begins `Qm`, an identity one `1`. Any other base58 text is a CID in its own base (a `z` CID is all base58 digits, so it would decode as a multihash too). */
const PEER_ID_START = /^(Qm|1)/
const IDENTITY_HASH = 0x00
const BASE32_ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

const hexOf = (length: number): RegExp => new RegExp(`^[0-9a-fA-F]{${length}}$`)
const toHex = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const fromHex = (text: string): Uint8Array => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16))

function attempt<T> (read: () => T | undefined): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

const parseCid = (bytes: Uint8Array): CID | undefined => attempt(() => CID.decode(bytes))

const after = (identity: string, prefix: string): string | undefined => identity.startsWith(`${prefix}:`) ? identity.slice(prefix.length + 1) : undefined

/** A CID in any base, written as CIDv1 in base32. `keyCodec` is the codec of a key, which names something looked up and is never content written as text. */
function cidReader (prefix: string, keyCodec: number | undefined): ContentReader {
  const content = (parse: () => CID): string | undefined => attempt(() => {
    const cid = parse()
    return cid.code === keyCodec ? undefined : `${prefix}:${cid.toV1().toString()}`
  })
  return {
    rooted: true,
    bytes: (value) => { const cid = parseCid(value); return cid === undefined ? undefined : `${prefix}:${cid.toV1().toString()}` },
    text: (rest) => content(() => CID.parse(rest, rest.startsWith(base36.prefix) ? base36 : undefined)),
    typed: (value) => WORD.test(value) ? content(() => CID.parse(value)) : undefined,
    written: (identity) => after(identity, prefix)
  }
}

/** A digest of one hash code and length, whatever codec a CID carrying it has: identified as the CID of the one codec the type fixes. */
function digestReader (prefix: string, hash: number, bytes: number, codec: number, withheld: ReadonlyArray<{ readonly hex: number, readonly word: string }> = []): ContentReader {
  const exact = hexOf(bytes * 2)
  const named = (multihash: MultihashDigest): string => `${prefix}:${CID.createV1(codec, multihash).toString()}`
  const ofCid = (cid: CID): string | undefined => cid.multihash.code === hash && cid.multihash.digest.length === bytes ? named(cid.multihash) : undefined
  const ofHex = (text: string): string => named(Digest.create(hash, fromHex(text.toLowerCase())))
  return {
    rooted: true,
    bytes: (value) => { const cid = parseCid(value); return cid === undefined ? undefined : ofCid(cid) },
    text: (rest) => {
      if (exact.test(rest)) return ofHex(rest)
      const held = withheld.find((length) => hexOf(length.hex).test(rest))
      return held === undefined ? undefined : { word: held.word }
    },
    typed: (value) => !WORD.test(value) ? undefined : exact.test(value) ? ofHex(value) : attempt(() => ofCid(CID.parse(value))),
    written: (identity) => attempt(() => {
      const cid = CID.parse(after(identity, prefix) ?? '')
      return cid.multihash.code === hash && cid.multihash.digest.length === bytes ? toHex(cid.multihash.digest) : undefined
    })
  }
}

/** `bytes` bytes as unpadded base64url. A value is the one spelling, in any of its readings. */
function base64urlReader (prefix: string, bytes: number): ContentReader {
  const pattern = new RegExp(`^[A-Za-z0-9_-]{${Math.ceil(bytes * 4 / 3)}}$`)
  const read = (value: string): string | undefined => pattern.test(value) ? `${prefix}:${value}` : undefined
  return {
    rooted: true,
    bytes: (value) => value.length === bytes ? `${prefix}:${btoa(String.fromCharCode(...value)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}` : undefined,
    text: read,
    typed: read,
    dnslink: read,
    written: (identity) => after(identity, prefix)
  }
}

/** `0x` and `bytes` bytes in hex, in lower case in the identity. Written as text only: no contenthash, typed address or DNSLink value is one. */
function filePointerReader (prefix: string, bytes: number): ContentReader {
  const pattern = new RegExp(`^0x[0-9a-fA-F]{${bytes * 2}}$`)
  return {
    rooted: false,
    text: (rest) => pattern.test(rest) ? `${prefix}:${rest.slice(2).toLowerCase()}` : undefined,
    written: (identity) => { const value = after(identity, prefix); return value === undefined ? undefined : `0x${value}` }
  }
}

const decoded = (part: string): string | undefined => attempt(() => decodeURIComponent(part))

function base32ToHex (text: string): string {
  let bits = 0
  let value = 0
  let hex = ''
  for (const character of text.toLowerCase()) {
    value = (value << 5) | BASE32_ALPHABET.indexOf(character)
    bits += 5
    if (bits >= 8) {
      bits -= 8
      hex += ((value >> bits) & 0xff).toString(16).padStart(2, '0')
    }
  }
  return hex
}

/**
 * The hash of a link: `xt=urn:<prefix>:<hash>` parameters of the text after the link's prefix, each of the hashes the type names in the form it
 * says (hex, with the lead its identity carries, or base32 for the hash that allows it). Every other parameter is ignored. A link that names two
 * hashes of one form, or a hash it names and does not well form, gives nothing; two forms written, the first wins.
 */
function infoHashReader (hashes: readonly InfoHashForm[], linkPrefix: string | undefined): ContentReader {
  const forms = hashes.map((form) => ({ ...form, head: `urn:${form.prefix}:`, lead: form.lead ?? '', exact: hexOf(form.hex), thirtyTwo: form.base32 === true ? new RegExp(`^[A-Za-z2-7]{${form.hex * 4 / 5}}$`) : undefined }))
  type Found = { readonly form: (typeof forms)[number], readonly value: string }
  const readUrn = (urn: string): Found | 'other' | undefined => {
    const lower = urn.toLowerCase()
    const form = forms.find((candidate) => lower.startsWith(candidate.head))
    if (form === undefined) return 'other'
    const hash = urn.slice(form.head.length)
    if (form.lead === '') {
      if (form.exact.test(hash)) return { form, value: hash.toLowerCase() }
      return form.thirtyTwo?.test(hash) === true ? { form, value: base32ToHex(hash) } : undefined
    }
    const lowered = hash.toLowerCase()
    return lowered.startsWith(form.lead) && form.exact.test(lowered.slice(form.lead.length)) ? { form, value: lowered.slice(form.lead.length) } : undefined
  }
  const identityOf = (found: Found): string => `${found.form.prefix}:${found.form.lead}${found.value}`
  const link = (rest: string): string | undefined => {
    const found: Found[] = []
    for (const parameter of rest.split('&')) {
      const equals = parameter.indexOf('=')
      if (equals < 0 || parameter.slice(0, equals) !== 'xt') continue
      const urn = decoded(parameter.slice(equals + 1))
      if (urn === undefined) return undefined
      const got = readUrn(urn)
      if (got === 'other') continue
      if (got === undefined || found.some((other) => other.form === got.form && other.value !== got.value)) return undefined
      found.push(got)
    }
    return found[0] === undefined ? undefined : identityOf(found[0])
  }
  const bareForm = forms.find((form) => form.bare === true)
  return {
    rooted: false,
    text: link,
    typed: (value) => {
      if (linkPrefix !== undefined && value.startsWith(linkPrefix)) return link(value.slice(linkPrefix.length))
      for (const form of forms) {
        const written = new RegExp(`^${form.bare === true ? `(?:${form.prefix}:)?` : `${form.prefix}:`}(${form.lead}[0-9a-fA-F]{${form.hex}})$`).exec(value)?.[1]
        if (written !== undefined) return link(`xt=${form.head}${written}`)
      }
      return undefined
    },
    dnslink: (rest) => {
      if (!/^[A-Za-z0-9:]+$/.test(rest)) return undefined
      if (rest.toLowerCase().startsWith('urn:')) return link(`xt=${rest}`)
      const led = forms.find((form) => form.lead !== '' && rest.slice(0, form.lead.length).toLowerCase() === form.lead && form.exact.test(rest.slice(form.lead.length)))
      const form = led ?? bareForm
      return form === undefined ? undefined : link(`xt=${form.head}${rest}`)
    },
    written: (identity) => forms.some((form) => identity.startsWith(`${form.prefix}:`)) ? `xt=urn:${identity}` : undefined
  }
}

/** The reader of the content a definition declares; its identities are written under the one identifier form its record fixes (or each hash's). */
export function contentReaderOf (definition: RecordTypeDefinition): ContentReader {
  const content = definition.content
  const prefix = definition.identifierForms.find((form) => form.fixedByRecord)?.prefix ?? ''
  switch (content?.spelling) {
    case 'cid': return cidReader(prefix, definition.key?.codec)
    case 'digest': return digestReader(prefix, content.hash, content.bytes, content.codec, content.withheld)
    case 'base64url': return base64urlReader(prefix, content.bytes)
    case 'info-hash': return infoHashReader(content.hashes, definition.text?.find((form) => form.reads === 'content')?.prefixes[0])
    case 'file-pointer': return filePointerReader(prefix, content.bytes)
    case undefined: throw new Error(`${definition.recordType} declares no content`)
  }
}

/** The reader of a key: a CID of the key's codec in its base, a bare multihash in base58, or (in a contenthash) a DNS name in identity-hash form. */
export function keyReaderOf (spelling: KeySpelling): KeyReader {
  const base = spelling.base === 'base32' ? base32 : base36
  const canonical = (multihash: MultihashDigest): string => CID.createV1(spelling.codec, multihash).toString(base)
  const hinted = (text: string): typeof base | undefined => text.startsWith(base.prefix) ? base : undefined
  const domainIn = (digest: Uint8Array): { readonly domain: string } | undefined => {
    const domain = attempt(() => dnsName(new TextDecoder('utf-8', { fatal: true }).decode(digest)))
    return domain === undefined ? undefined : { domain }
  }
  const legacy = (name: string): { readonly key: string } | undefined => attempt(() => ({ key: canonical(Digest.decode(base58btc.baseDecode(name))) }))
  const ofCid = (name: string): { readonly key: string } | undefined => attempt(() => {
    const cid = CID.parse(name, hinted(name))
    return cid.code === spelling.codec ? { key: canonical(cid.multihash) } : undefined
  })
  return {
    bytes: (value) => {
      const cid = parseCid(value)
      if (cid === undefined) return undefined
      return cid.multihash.code === IDENTITY_HASH && cid.code !== spelling.codec ? domainIn(cid.multihash.digest) : { key: canonical(cid.multihash) }
    },
    text: (rest) => {
      if (rest.includes('.')) { const domain = dnsName(rest); return domain === undefined ? undefined : { domain } }
      return (PEER_ID_START.test(rest) && BASE58.test(rest) ? legacy(rest) : undefined) ?? ofCid(rest)
    },
    typed: (value) => {
      const multihash = attempt(() => CID.parse(value, hinted(value)).multihash) ?? attempt(() => Digest.decode(base58btc.baseDecode(value)))
      return multihash === undefined ? undefined : canonical(multihash)
    }
  }
}
