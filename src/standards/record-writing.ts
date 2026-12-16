// How an address is written as the contenthash a name's resolver stores (ENSIP-7, EIP-1577): a varint protocol code, then the content id or the key as the
// bytes its record type reads them from. The mirror of `readContenthash` (record-reading.ts), and as it does, it names no network: which address starts with
// which prefix, which code it takes and how its value is spelled is the record types' data. What it writes reads back, through the same codec, as the
// address it was written from; a value the codec would not read is never written.

import { varint } from 'multiformats'
import { CID } from 'multiformats/cid'
import type { RecordTypeDefinition } from './record-type.js'
import { readContenthash, readText, writtenOf, type RecordPointer } from './record-reading.js'
import { RECORD_TYPES } from './record-types/index.js'

/** What `writeContenthash` made: the bytes and the one spelling of the address that the codec reads them back as, or a refusal. */
export type WrittenContenthash =
  | { readonly ok: true, readonly bytes: Uint8Array, readonly address: string }
  | { readonly ok: false }

const REFUSED: WrittenContenthash = { ok: false }

/** The multicodecs of a file and of a folder: a content id spelled as a CID is written only when it names one of them, never a structure that needs a path to be read. */
const CONTENT_CODECS: readonly number[] = [0x70, 0x55]
/** The longest multihash written: a 512-bit digest and its two header bytes. */
const MAX_MULTIHASH_BYTES = 66

type Reads = 'content' | 'key-or-dns'

/** A way to write an address: the type's contenthash code for what it reads, and the prefix of the text form that spells it. */
interface Writer {
  readonly definition: RecordTypeDefinition
  readonly reads: Reads
  readonly code: number
  readonly prefix: string
}

const WRITERS: readonly Writer[] = RECORD_TYPES.flatMap((definition): Writer[] => (definition.contenthash ?? []).flatMap((entry): Writer[] => {
  if (!('code' in entry)) return []
  const form = definition.text?.find((candidate) => candidate.reads === entry.reads)
  return form === undefined ? [] : [{ definition, reads: entry.reads, code: entry.code, prefix: form.prefixes[0] as string }]
}))

const allowed = (writer: Writer, types: readonly string[] | undefined): boolean => types === undefined || types.includes(writer.definition.recordType)

function attempt<T> (read: () => T | undefined): T | undefined {
  try {
    return read()
  } catch {
    return undefined
  }
}

/** The CID `text` spells, when its multihash is short enough to write and, for content, its codec is one a contenthash may name (`codecs`; any when none). */
function cidOf (text: string, codecs: readonly number[] | undefined): CID | undefined {
  const cid = attempt(() => CID.parse(text))
  if (cid === undefined || cid.multihash.bytes.length > MAX_MULTIHASH_BYTES) return undefined
  return codecs === undefined || codecs.includes(cid.code) ? cid : undefined
}

function base64urlBytes (text: string, length: number): Uint8Array | undefined {
  const bytes = attempt(() => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (character) => character.charCodeAt(0)))
  return bytes?.length === length ? bytes : undefined
}

/** The bytes that follow the code: the content id or the key as the type reads them from a contenthash. */
function valueOf (writer: Writer, pointer: RecordPointer): Uint8Array | undefined {
  if (pointer.kind === 'key') return writer.reads === 'key-or-dns' ? cidOf(pointer.key, undefined)?.bytes : undefined
  if (pointer.kind !== 'content' || writer.reads !== 'content') return undefined
  const identity = pointer.identity.slice(pointer.identity.indexOf(':') + 1)
  const content = writer.definition.content
  switch (content?.spelling) {
    case 'cid': return cidOf(identity, CONTENT_CODECS)?.bytes
    case 'digest': return cidOf(identity, undefined)?.bytes
    case 'base64url': return base64urlBytes(identity, content.bytes)
    default: return undefined
  }
}

function prefixed (code: number, value: Uint8Array): Uint8Array {
  const head = varint.encodeTo(code, new Uint8Array(varint.encodingLength(code)))
  const out = new Uint8Array(head.length + value.length)
  out.set(head)
  out.set(value, head.length)
  return out
}

/** Whether the codec reads the bytes as the record the address was read as: the same type, and the same content id or key. */
function readsBack (written: RecordPointer, read: RecordPointer | undefined): boolean {
  if (written.kind === 'content') return read?.kind === 'content' && read.type === written.type && read.identity === written.identity
  return written.kind === 'key' && read?.kind === 'key' && read.type === written.type && read.key === written.key
}

/**
 * The contenthash of `address`, written as a record type spells its addresses (`<prefix><value>`, the first prefix of a text form of the type) with no path,
 * query or fragment: a content id or a key the type reads, never a DNS name. `types` limits the record types written (all of those whose data gives a
 * contenthash code and a text form, when omitted). `address` in the answer is the one spelling the codec reads the bytes back as.
 */
export function writeContenthash (address: string, types?: readonly string[]): WrittenContenthash {
  const writer = WRITERS.find((candidate) => address.startsWith(candidate.prefix) && allowed(candidate, types))
  if (writer === undefined) return REFUSED
  const pointer = readText(writer.definition.recordType, address)
  if (pointer === undefined || (pointer.kind !== 'content' && pointer.kind !== 'key')) return REFUSED
  const value = valueOf(writer, pointer)
  if (value === undefined) return REFUSED
  const bytes = prefixed(writer.code, value)
  const spelled = writtenOf(pointer)?.value
  return spelled === undefined || !readsBack(pointer, readContenthash(bytes)) ? REFUSED : { ok: true, bytes, address: spelled }
}

/** The address a stored contenthash names, spelled as `writeContenthash` spells it; null for no record and for a kind it does not write (a type outside `types` included). */
export function contenthashAddress (bytes: Uint8Array, types?: readonly string[]): string | null {
  const pointer = readContenthash(bytes)
  if (pointer?.kind !== 'content' && pointer?.kind !== 'key') return null
  const reads: Reads = pointer.kind === 'content' ? 'content' : 'key-or-dns'
  const written = WRITERS.some((writer) => writer.definition.recordType === pointer.type && writer.reads === reads && allowed(writer, types))
  return written ? writtenOf(pointer)?.value ?? null : null
}
