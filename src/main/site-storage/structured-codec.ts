// A lossless JSON encoding of structured-clone data (what IndexedDB stores). SERIALISED (Function.prototype.toString)
// and run inside the hidden storage document, so every helper is declared INSIDE the function body: no imports, no
// module-level values. See README.md's Design notes for the format.

/** What the encoding is made of: JSON. */
export type Encoded = null | boolean | number | string | readonly Encoded[] | { readonly [key: string]: Encoded }

export interface EncodeResult {
  readonly root: Encoded
  /** One line per value that cannot be carried (a CryptoKey, a file handle, a function, too deep): where it was, and what it was. */
  readonly skipped: readonly string[]
}

export interface StructuredCodec {
  readonly format: 'orivon-structured/1'
  /** The nesting depth beyond which encode skips a value and decode refuses the document. */
  readonly maxDepth: number
  /** Never throws for an unsupported value: it is replaced by `undefined` on decode and listed in `skipped`. */
  readonly encode: (value: unknown) => Promise<EncodeResult>
  /** Never evaluates code. Throws on data that this codec did not produce. */
  readonly decode: (root: Encoded) => unknown
}

export function structuredCodec (): StructuredCodec {
  const MAX_DEPTH = 500
  const MAX_ARRAY_LENGTH = 4294967295
  const hasOwn = (target: object, key: string): boolean => Object.prototype.hasOwnProperty.call(target, key)
  const tagOf = (value: unknown): string => Object.prototype.toString.call(value).slice(8, -1)
  const getter = (prototype: object, name: string): ((this: unknown) => unknown) => {
    const found = Object.getOwnPropertyDescriptor(prototype, name)?.get
    if (found === undefined) throw new Error(`no ${name} getter`)
    return found as (this: unknown) => unknown
  }
  const typedPrototype = Object.getPrototypeOf(Uint8Array.prototype) as object
  const typedName = getter(typedPrototype, Symbol.toStringTag as unknown as string)
  const typedBuffer = getter(typedPrototype, 'buffer')
  const typedOffset = getter(typedPrototype, 'byteOffset')
  const typedLength = getter(typedPrototype, 'length')
  const bufferLength = getter(ArrayBuffer.prototype, 'byteLength')
  const viewBuffer = getter(DataView.prototype, 'buffer')
  const viewOffset = getter(DataView.prototype, 'byteOffset')
  const viewLength = getter(DataView.prototype, 'byteLength')
  const regexpSource = getter(RegExp.prototype, 'source')
  const regexpFlags = getter(RegExp.prototype, 'flags')
  const TYPED: Record<string, { new (buffer: ArrayBuffer, offset: number, length: number): ArrayBufferView, readonly BYTES_PER_ELEMENT: number }> = Object.create(null)
  for (const name of ['Int8Array', 'Uint8Array', 'Uint8ClampedArray', 'Int16Array', 'Uint16Array', 'Int32Array', 'Uint32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array']) {
    const constructor = (globalThis as unknown as Record<string, unknown>)[name]
    if (typeof constructor === 'function') TYPED[name] = constructor as (typeof TYPED)[string]
  }

  /** Whether `probe` runs without throwing: a brand check that a look-alike with a forged `Symbol.toStringTag` fails. */
  function branded (probe: () => unknown): boolean {
    try {
      probe()
      return true
    } catch {
      return false
    }
  }
  function isBuffer (value: unknown): value is ArrayBuffer {
    return branded(() => bufferLength.call(value))
  }
  /** A property written as plain data, so a key named `__proto__` never moves a prototype. */
  function put (target: object, key: string, value: unknown): void {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true })
  }
  function toBase64 (bytes: Uint8Array): string {
    let binary = ''
    for (let at = 0; at < bytes.length; at += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(at, at + 0x8000) as unknown as number[])
    return btoa(binary)
  }
  function fromBase64 (text: unknown): Uint8Array<ArrayBuffer> {
    if (typeof text !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) throw new Error('structured data holds bytes that are not base64')
    const binary = atob(text)
    const bytes = new Uint8Array(binary.length)
    for (let at = 0; at < binary.length; at++) bytes[at] = binary.charCodeAt(at)
    return bytes
  }

  async function encode (value: unknown): Promise<EncodeResult> {
    const ids = new Map<object, number>()
    const skipped: string[] = []
    const reading: Array<Promise<void>> = []
    const trail: string[] = []
    let claimed = 0

    function skip (why: string): Encoded {
      skipped.push(`$${trail.join('')}: ${why}`)
      return { $t: 'skip' }
    }
    /** Numbers an object in the order it is met: the decoder numbers the same nodes in the same order. */
    function claim (value: object): number {
      const id = claimed++
      ids.set(value, id)
      return id
    }
    function child (value: unknown, label: string, depth: number): Encoded {
      trail.push(label)
      try {
        return visit(value, depth + 1)
      } finally {
        trail.pop()
      }
    }
    function visit (value: unknown, depth: number): Encoded {
      if (depth >= MAX_DEPTH) return skip(`nested deeper than ${String(MAX_DEPTH)}`)
      switch (typeof value) {
        case 'string': case 'boolean': return value
        case 'undefined': return { $t: 'undef' }
        case 'bigint': return { $t: 'bigint', v: value.toString() }
        case 'number':
          if (Object.is(value, -0)) return { $t: 'num', v: '-0' }
          return Number.isFinite(value) ? value : { $t: 'num', v: String(value) }
        case 'object': break
        default: return skip(typeof value)
      }
      if (value === null) return null
      const seen = ids.get(value)
      if (seen !== undefined) return { $t: 'ref', id: seen }
      if (Array.isArray(value)) return visitArray(value, depth)
      const tag = tagOf(value)
      if (tag === 'Object') return visitObject(value, depth)
      if (tag === 'Date' && branded(() => Date.prototype.getTime.call(value))) {
        const time = Date.prototype.getTime.call(value) as number
        claim(value)
        return { $t: 'date', v: Number.isNaN(time) ? null : time }
      }
      if (tag === 'RegExp' && branded(() => regexpSource.call(value))) {
        claim(value)
        return { $t: 're', s: regexpSource.call(value) as string, f: regexpFlags.call(value) as string }
      }
      if (tag === 'Map' && branded(() => Map.prototype.entries.call(value))) return visitMap(value as Map<unknown, unknown>, depth)
      if (tag === 'Set' && branded(() => Set.prototype.values.call(value))) return visitSet(value as Set<unknown>, depth)
      if (isBuffer(value)) {
        claim(value)
        return { $t: 'ab', b: toBase64(new Uint8Array(value)) }
      }
      if (ArrayBuffer.isView(value)) return visitView(value, depth)
      if (typeof Blob === 'function' && (tag === 'Blob' || tag === 'File') && branded(() => getter(Blob.prototype, 'size').call(value))) return visitBlob(value as Blob, tag === 'File', depth)
      return skip(tag)
    }
    function visitArray (value: unknown[], depth: number): Encoded {
      const keys = Object.keys(value)
      const present = keys.filter((key) => /^(0|[1-9]\d*)$/.test(key) && Number(key) < MAX_ARRAY_LENGTH).length
      claim(value)
      if (present === value.length && keys.length === value.length) {
        const items: Encoded[] = []
        for (let at = 0; at < value.length; at++) items.push(child(value[at], `[${String(at)}]`, depth))
        return items
      }
      const indexed: Encoded[] = []
      const extra: Encoded[] = []
      for (const key of keys) {
        const index = /^(0|[1-9]\d*)$/.test(key) ? Number(key) : -1
        const entry = child(value[key as unknown as number], index >= 0 && index < MAX_ARRAY_LENGTH ? `[${key}]` : `.${key}`, depth)
        if (index >= 0 && index < MAX_ARRAY_LENGTH) indexed.push([index, entry])
        else extra.push([key, entry])
      }
      return { $t: 'arr', n: value.length, i: indexed, p: extra }
    }
    function visitObject (value: object, depth: number): Encoded {
      claim(value)
      const out: Record<string, Encoded> = {}
      for (const key of Object.keys(value)) put(out, key.startsWith('$') ? `$${key}` : key, child((value as Record<string, unknown>)[key], `.${key}`, depth))
      return out
    }
    function visitMap (value: Map<unknown, unknown>, depth: number): Encoded {
      claim(value)
      const entries: Encoded[] = []
      let at = 0
      for (const [key, item] of value) {
        entries.push([child(key, `<map key ${String(at)}>`, depth), child(item, `<map value ${String(at)}>`, depth)])
        at++
      }
      return { $t: 'map', e: entries }
    }
    function visitSet (value: Set<unknown>, depth: number): Encoded {
      claim(value)
      const items: Encoded[] = []
      let at = 0
      for (const item of value) items.push(child(item, `<set item ${String(at++)}>`, depth))
      return { $t: 'set', e: items }
    }
    /** A typed array or a DataView: its offset and length over a buffer that is carried once, so views of one buffer still share it. */
    function visitView (value: ArrayBufferView, depth: number): Encoded {
      const kind = branded(() => typedName.call(value)) ? typedName.call(value) : undefined
      const buffer = kind !== undefined ? typedBuffer.call(value) : branded(() => viewBuffer.call(value)) ? viewBuffer.call(value) : undefined
      if (!isBuffer(buffer)) return skip(tagOf(value))
      if (typeof kind === 'string' && !(kind in TYPED)) return skip(kind)
      if (depth + 1 >= MAX_DEPTH) return skip(`nested deeper than ${String(MAX_DEPTH)}`)
      claim(value)
      return kind === undefined
        ? { $t: 'dv', buf: child(buffer, '.buffer', depth), o: viewOffset.call(value) as number, n: viewLength.call(value) as number }
        : { $t: 'typed', k: kind as string, buf: child(buffer, '.buffer', depth), o: typedOffset.call(value) as number, n: typedLength.call(value) as number }
    }
    function visitBlob (value: Blob, isFile: boolean, depth: number): Encoded {
      claim(value)
      const node: Record<string, Encoded> = { $t: isFile ? 'file' : 'blob', type: value.type, b: '' }
      if (isFile) {
        node.name = (value as File).name
        node.modified = (value as File).lastModified
      }
      const where = `$${trail.join('')}`
      reading.push(value.arrayBuffer().then(
        (bytes) => { node.b = toBase64(new Uint8Array(bytes)) },
        () => { skipped.push(`${where}: a blob that could not be read`) }
      ))
      return node
    }

    const root = visit(value, 0)
    await Promise.all(reading)
    return { root, skipped }
  }

  function decode (root: Encoded): unknown {
    const objects: unknown[] = []

    function bad (why: string): Error {
      return new Error(`structured data is not valid: ${why}`)
    }
    function whole (value: unknown, least: number, most: number, what: string): number {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < least || value > most) throw bad(what)
      return value
    }
    function text (value: unknown, what: string): string {
      if (typeof value !== 'string') throw bad(what)
      return value
    }
    function list (value: unknown, what: string): readonly Encoded[] {
      if (!Array.isArray(value)) throw bad(what)
      return value as readonly Encoded[]
    }
    function pairs (value: unknown, what: string): ReadonlyArray<readonly [Encoded, Encoded]> {
      for (const pair of list(value, what)) if (!Array.isArray(pair) || pair.length !== 2) throw bad(what)
      return value as ReadonlyArray<readonly [Encoded, Encoded]>
    }
    /** An array of `length` holes with no memory set aside for them: a few bytes of data may declare any length. A place far past the end makes it sparse before the length is set. */
    function sparse (length: number): unknown[] {
      const out: unknown[] = []
      out[5000] = undefined
      delete out[5000]
      out.length = length
      return out
    }
    function decodeBuffer (node: Encoded, depth: number): ArrayBuffer {
      const buffer = read(node, depth)
      if (!isBuffer(buffer)) throw bad('a view of something that is not a buffer')
      return buffer
    }
    function view (node: Record<string, Encoded>, depth: number): unknown {
      const id = objects.length
      objects.push(undefined)
      const buffer = decodeBuffer(node.buf as Encoded, depth)
      const offset = whole(node.o, 0, buffer.byteLength, 'a view offset')
      let made: unknown
      if (node.$t === 'dv') {
        made = new DataView(buffer, offset, whole(node.n, 0, buffer.byteLength - offset, 'a view length'))
      } else {
        const name = text(node.k, 'a typed array kind')
        if (!hasOwn(TYPED, name)) throw bad(`the typed array kind ${name}`)
        const Kind = TYPED[name] as (typeof TYPED)[string]
        const size = Kind.BYTES_PER_ELEMENT
        if (offset % size !== 0) throw bad('a misaligned typed array')
        made = new Kind(buffer, offset, whole(node.n, 0, Math.floor((buffer.byteLength - offset) / size), 'a typed array length'))
      }
      objects[id] = made
      return made
    }
    function tagged (node: Record<string, Encoded>, depth: number): unknown {
      const keep = <T>(made: T): T => { objects.push(made); return made }
      switch (node.$t) {
        case 'skip': case 'undef': return undefined
        case 'num': {
          const named: Record<string, number> = { 'NaN': NaN, 'Infinity': Infinity, '-Infinity': -Infinity, '-0': -0 }
          if (typeof node.v !== 'string' || !hasOwn(named, node.v)) throw bad('a number')
          return named[node.v]
        }
        case 'bigint':
          if (typeof node.v !== 'string' || !/^-?\d+$/.test(node.v)) throw bad('a bigint')
          return BigInt(node.v)
        case 'ref': {
          const target = whole(node.id, 0, objects.length - 1, 'a reference')
          if (objects[target] === undefined) throw bad('a reference to an unfinished value')
          return objects[target]
        }
        case 'date': return keep(new Date(node.v === null ? NaN : whole(node.v, -8.64e15, 8.64e15, 'a date')))
        case 're': return keep(new RegExp(text(node.s, 'a pattern'), text(node.f, 'flags')))
        case 'ab': return keep(fromBase64(node.b).buffer)
        case 'typed': case 'dv': return view(node, depth)
        case 'blob': return keep(new Blob([fromBase64(node.b)], { type: text(node.type, 'a blob type') }))
        case 'file': return keep(new File([fromBase64(node.b)], text(node.name, 'a file name'), { type: text(node.type, 'a file type'), lastModified: whole(node.modified, -8.64e15, 8.64e15, 'a file date') }))
        case 'map': {
          const map = keep(new Map<unknown, unknown>())
          for (const [key, item] of pairs(node.e, 'map entries')) map.set(read(key, depth), read(item, depth))
          return map
        }
        case 'set': {
          const set = keep(new Set<unknown>())
          for (const item of list(node.e, 'set items')) set.add(read(item, depth))
          return set
        }
        case 'arr': {
          const length = whole(node.n, 0, MAX_ARRAY_LENGTH, 'an array length')
          const items = pairs(node.i, 'array items')
          const out = keep(length > 2 * items.length + 16 ? sparse(length) : new Array<unknown>(length))
          for (const [index, item] of items) out[whole(index, 0, out.length - 1, 'an array index')] = read(item, depth)
          for (const [key, item] of pairs(node.p, 'array properties')) {
            if (typeof key !== 'string' || key === 'length' || /^(0|[1-9]\d*)$/.test(key)) throw bad('an array property')
            put(out, key, read(item, depth))
          }
          return out
        }
        default: throw bad('an unknown tag')
      }
    }
    function read (node: Encoded, depth: number): unknown {
      if (depth > MAX_DEPTH) throw bad(`nested deeper than ${String(MAX_DEPTH)}`)
      if (node === null || typeof node === 'string' || typeof node === 'boolean' || typeof node === 'number') return node
      if (Array.isArray(node)) {
        const out: unknown[] = []
        objects.push(out)
        for (const item of node) out.push(read(item, depth + 1))
        return out
      }
      const record = node as Record<string, Encoded>
      if (hasOwn(record, '$t')) return tagged(record, depth + 1)
      const out = {}
      objects.push(out)
      for (const key of Object.keys(record)) {
        if (key.startsWith('$') && !key.startsWith('$$')) throw bad('an unescaped key')
        put(out, key.startsWith('$') ? key.slice(1) : key, read(record[key] as Encoded, depth + 1))
      }
      return out
    }

    return read(root, 0)
  }

  return { format: 'orivon-structured/1', maxDepth: MAX_DEPTH, encode, decode }
}
