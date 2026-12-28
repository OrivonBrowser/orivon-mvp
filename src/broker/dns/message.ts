// One DNS question written, one answer read (RFC 1035, EDNS of RFC 6891). Pure: no I/O, no Electron.
// The reader runs in the main process on bytes a server chose, so every length, count and pointer is bounded and
// a malformed message ends in `DnsMessageError` and nothing else. No library reads it because the known ones do not
// hand back the record data as DNS carried it.

/** The largest UDP answer asked for: under it a reply fits one unfragmented packet on common links. */
export const EDNS_UDP_BYTES = 1_232
/** The longest message DNS can carry: its TCP length prefix is 16 bits. */
export const MAX_MESSAGE_BYTES = 65_535
/** More records than any real answer holds; bounds what one answer can make this process build. */
export const MAX_ANSWER_RECORDS = 1_024
/** A name is at most 255 bytes on the wire (RFC 1035), so it has at most 127 labels and pointers worth following. */
const MAX_NAME_BYTES = 255
const MAX_LABEL_BYTES = 63
const MAX_POINTERS = 127
const HEADER_BYTES = 12
const CLASS_IN = 1
const TYPE_OPT = 41
/** RFC 2181 section 8: a TTL with the top bit set means zero. */
const MAX_TTL = 0x7fffffff

export class DnsMessageError extends Error {
  constructor (what: string) {
    super(`malformed DNS message: ${what}`)
    this.name = 'DnsMessageError'
  }
}

export interface DnsQuestion {
  readonly id: number
  /** Lower case, no final dot, labels of printable ASCII with no backslash (the policy's name rule). */
  readonly name: string
  readonly type: number
}

export interface AnswerRecord {
  readonly name: string
  readonly type: number
  readonly ttl: number
  readonly data: Uint8Array
}

export interface DnsAnswer {
  /** The header's response code: 0 is success, 3 no such name. */
  readonly rcode: number
  /** The server cut the answer short: ask again over TCP. */
  readonly truncated: boolean
  readonly records: readonly AnswerRecord[]
}

function encodeName (name: string): number[] {
  const bytes: number[] = []
  for (const label of name.split('.')) {
    if (label.length === 0 || label.length > MAX_LABEL_BYTES) throw new DnsMessageError('a label is empty or too long')
    bytes.push(label.length)
    for (let i = 0; i < label.length; i += 1) bytes.push(label.charCodeAt(i) & 0xff)
  }
  bytes.push(0)
  if (bytes.length > MAX_NAME_BYTES) throw new DnsMessageError('the name is too long')
  return bytes
}

/** One question with recursion desired and an OPT record; no client subnet or any other option. */
export function buildQuery ({ id, name, type }: DnsQuestion): Uint8Array {
  const u16 = (value: number): number[] => [(value >> 8) & 0xff, value & 0xff]
  return Uint8Array.from([
    ...u16(id), 0x01, 0x00, ...u16(1), ...u16(0), ...u16(0), ...u16(1),
    ...encodeName(name), ...u16(type), ...u16(CLASS_IN),
    0, ...u16(TYPE_OPT), ...u16(EDNS_UDP_BYTES), 0, 0, 0, 0, ...u16(0)
  ])
}

function u8 (message: Uint8Array, at: number): number {
  const value = message[at]
  if (value === undefined) throw new DnsMessageError('cut short')
  return value
}

const u16At = (message: Uint8Array, at: number): number => (u8(message, at) << 8) | u8(message, at + 1)

interface ReadName {
  /** The labels' bytes, as the message spells them. */
  readonly labels: readonly Uint8Array[]
  /** Where the bytes after this name begin, in the place it was written. */
  readonly end: number
}

/**
 * Reads the name at `start`. A compression pointer may only point before every part of the name read so far, so it
 * cannot loop. `limit` bounds the bytes written in place: a name inside record data must not run past it.
 */
function readName (message: Uint8Array, start: number, limit: number = message.length): ReadName {
  const labels: Uint8Array[] = []
  let at = start
  let floor = start
  let end: number | undefined
  let size = 1
  let pointers = 0
  for (;;) {
    if (end === undefined && at >= limit) throw new DnsMessageError('a name runs past its field')
    const length = u8(message, at)
    if ((length & 0xc0) === 0xc0) {
      const target = ((length & 0x3f) << 8) | u8(message, at + 1)
      if (end === undefined) {
        if (at + 2 > limit) throw new DnsMessageError('a name runs past its field')
        end = at + 2
      }
      pointers += 1
      if (target >= floor || target < HEADER_BYTES || pointers > MAX_POINTERS) throw new DnsMessageError('a pointer does not go backwards')
      floor = target
      at = target
      continue
    }
    if (length > MAX_LABEL_BYTES) throw new DnsMessageError('an unknown label kind')
    if (length === 0) {
      if (end === undefined) end = at + 1
      return { labels, end }
    }
    size += length + 1
    if (size > MAX_NAME_BYTES) throw new DnsMessageError('a name is too long')
    if (at + 1 + length > message.length || (end === undefined && at + 1 + length > limit)) throw new DnsMessageError('a label runs past its field')
    labels.push(message.subarray(at + 1, at + 1 + length))
    at += 1 + length
  }
}

/** A name as DNS text writes it: lower case, no final dot, `\.`, `\\` and `\DDD` for what a label cannot show. */
function nameText (labels: readonly Uint8Array[]): string {
  return labels.map((label) => {
    let text = ''
    for (const byte of label) {
      const char = String.fromCharCode(byte)
      if (byte < 0x21 || byte > 0x7e) text += `\\${String(byte).padStart(3, '0')}`
      else if (char === '.' || char === '\\') text += `\\${char}`
      else text += char.toLowerCase()
    }
    return text
  }).join('.')
}

/** The name record data holds, as `nameText` writes it: a CNAME's or DNAME's target. */
export function targetName (data: Uint8Array): string {
  return nameText(readName(data, 0).labels)
}

/** The `ipv4hint` and `ipv6hint` addresses of an SVCB or HTTPS record's data (RFC 9460), each as its bytes. */
export function addressHints (data: Uint8Array): readonly Uint8Array[] {
  const hints: Uint8Array[] = []
  let at = readName(data, 2).end
  while (at < data.length) {
    const key = u16At(data, at)
    const length = u16At(data, at + 2)
    const width = key === 4 ? 4 : key === 6 ? 16 : 0
    at += 4
    if (at + length > data.length || (width > 0 && length % width !== 0)) throw new DnsMessageError('a parameter is cut short')
    for (let i = 0; width > 0 && i < length; i += width) hints.push(data.subarray(at + i, at + i + width))
    at += length
  }
  return hints
}

/** The name in wire form with no compression, its letters as the message had them. */
function wireName (labels: readonly Uint8Array[]): number[] {
  const bytes: number[] = []
  for (const label of labels) bytes.push(label.length, ...label)
  bytes.push(0)
  return bytes
}

/** Where the names sit in the data of the types whose names servers compress: fixed bytes, then names, then fixed bytes. */
const COMPRESSIBLE: ReadonlyMap<number, { readonly before: number, readonly names: number, readonly after: number }> = new Map([
  [2, { before: 0, names: 1, after: 0 }], // NS
  [5, { before: 0, names: 1, after: 0 }], // CNAME
  [6, { before: 0, names: 2, after: 20 }], // SOA
  [12, { before: 0, names: 1, after: 0 }], // PTR
  [15, { before: 2, names: 1, after: 0 }], // MX
  [33, { before: 6, names: 1, after: 0 }] // SRV, which RFC 2782 forbids compressing and servers compress
])

function recordData (message: Uint8Array, type: number, start: number, length: number): Uint8Array {
  const shape = COMPRESSIBLE.get(type)
  if (shape === undefined) return message.slice(start, start + length)
  const stop = start + length
  if (length < shape.before + shape.after) throw new DnsMessageError('record data is too short for its type')
  const out: number[] = [...message.subarray(start, start + shape.before)]
  let at = start + shape.before
  for (let i = 0; i < shape.names; i += 1) {
    const name = readName(message, at, stop)
    out.push(...wireName(name.labels))
    at = name.end
  }
  if (at + shape.after !== stop) throw new DnsMessageError('record data does not match its type')
  out.push(...message.subarray(at, stop))
  return Uint8Array.from(out)
}

/**
 * Reads the answer to `question`: a response with its id, and exactly its name, type and class. Only the answer
 * section is read; the authority and additional sections are never looked at.
 */
export function parseAnswer (message: Uint8Array, question: DnsQuestion): DnsAnswer {
  if (message.length < HEADER_BYTES || message.length > MAX_MESSAGE_BYTES) throw new DnsMessageError('wrong length')
  const flags = u16At(message, 2)
  if (u16At(message, 0) !== question.id) throw new DnsMessageError('another question\'s id')
  if ((flags & 0x8000) === 0 || (flags & 0x7800) !== 0) throw new DnsMessageError('not an answer to a query')
  if (u16At(message, 4) !== 1) throw new DnsMessageError('not one question')
  const asked = readName(message, HEADER_BYTES)
  if (nameText(asked.labels) !== question.name || u16At(message, asked.end) !== question.type || u16At(message, asked.end + 2) !== CLASS_IN) {
    throw new DnsMessageError('the answer is for another question')
  }
  const rcode = flags & 0x000f
  const truncated = (flags & 0x0200) !== 0
  // A cut answer is asked again, and an error carries nothing this reads.
  if (truncated || rcode !== 0) return { rcode, truncated, records: [] }
  const count = u16At(message, 6)
  if (count > MAX_ANSWER_RECORDS) throw new DnsMessageError('too many records')
  const records: AnswerRecord[] = []
  let at = asked.end + 4
  for (let i = 0; i < count; i += 1) {
    const owner = readName(message, at)
    at = owner.end
    const type = u16At(message, at)
    const ttl = ((u16At(message, at + 4) << 16) | u16At(message, at + 6)) >>> 0
    const length = u16At(message, at + 8)
    if (u16At(message, at + 2) !== CLASS_IN || type === TYPE_OPT) throw new DnsMessageError('a record of another class')
    at += 10
    if (at + length > message.length) throw new DnsMessageError('record data is cut short')
    records.push({ name: nameText(owner.labels), type, ttl: ttl > MAX_TTL ? 0 : ttl, data: recordData(message, type, at, length) })
    at += length
  }
  return { rcode, truncated, records }
}
