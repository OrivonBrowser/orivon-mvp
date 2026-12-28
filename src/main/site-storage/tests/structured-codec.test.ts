import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { structuredCodec } from '../structured-codec.js'
import type { Encoded, StructuredCodec } from '../structured-codec.js'

/** The codec as the hidden document gets it: its source alone, in a context that has only the web globals the document has. */
function codecInFreshContext (): StructuredCodec {
  const sandbox = { btoa, atob, Blob, File }
  return runInNewContext(`(${structuredCodec.toString()})()`, sandbox) as StructuredCodec
}

const IMPLEMENTATIONS: ReadonlyArray<readonly [string, () => StructuredCodec]> = [
  ['called directly', structuredCodec],
  ['from its serialised source in a fresh context', codecInFreshContext]
]

describe.each(IMPLEMENTATIONS)('the structured codec, %s', (_name, make) => {
  const codec = make()
  /** Through JSON, as the encoding travels. */
  async function roundTrip (value: unknown): Promise<{ out: unknown, skipped: readonly string[] }> {
    const { root, skipped } = await codec.encode(value)
    return { out: codec.decode(JSON.parse(JSON.stringify(root)) as Encoded), skipped }
  }

  it('carries strings, finite numbers, booleans and null as they are', async () => {
    for (const value of ['', 'a "quoted"   string', '\ud800 lone surrogate', 0, 1.5, -2e300, true, false, null, '$t']) {
      expect((await roundTrip(value)).out).toEqual(value)
    }
    expect((await codec.encode('x')).root).toBe('x')
  })

  it('carries -0, NaN, the infinities, undefined and bigints', async () => {
    expect(Object.is((await roundTrip(-0)).out, -0)).toBe(true)
    expect(Object.is((await roundTrip(NaN)).out, NaN)).toBe(true)
    expect((await roundTrip(Infinity)).out).toBe(Infinity)
    expect((await roundTrip(-Infinity)).out).toBe(-Infinity)
    expect((await roundTrip(undefined)).out).toBeUndefined()
    expect((await roundTrip(123456789012345678901234567890n)).out).toBe(123456789012345678901234567890n)
    expect((await roundTrip(-5n)).out).toBe(-5n)
    const inside = (await roundTrip({ a: undefined, b: [undefined, -0] })).out as { a: unknown, b: unknown[] }
    expect('a' in inside).toBe(true)
    expect(Object.is(inside.b[1], -0)).toBe(true)
  })

  it('carries a Date, an invalid Date and a RegExp', async () => {
    const date = new Date(1_700_000_000_123)
    const out = (await roundTrip({ date, none: new Date(NaN), re: /a+b?/gimsu })).out as { date: Date, none: Date, re: RegExp }
    expect(out.date.getTime()).toBe(date.getTime())
    expect(Number.isNaN(out.none.getTime())).toBe(true)
    expect(out.re.source).toBe('a+b?')
    expect(out.re.flags).toBe('gimsu')
  })

  it('carries an ArrayBuffer, every typed array and a DataView, byte for byte', async () => {
    const float16 = (globalThis as unknown as { Float16Array?: typeof Float32Array }).Float16Array
    const kinds = [Int8Array, Uint8Array, Uint8ClampedArray, Int16Array, Uint16Array, Int32Array, Uint32Array, Float32Array, Float64Array, BigInt64Array, BigUint64Array]
    if (typeof float16 === 'function') kinds.push(float16 as unknown as typeof Int8Array)
    for (const Kind of kinds) {
      const source = new Kind(new ArrayBuffer(16 * Kind.BYTES_PER_ELEMENT))
      new Uint8Array(source.buffer).forEach((_byte, at, bytes) => { bytes[at] = (at * 37 + 11) & 0xff })
      const out = (await roundTrip(source)).out as ArrayBufferView
      expect(Object.prototype.toString.call(out)).toBe(`[object ${Kind.name}]`)
      expect(Array.from(new Uint8Array(out.buffer, out.byteOffset, out.byteLength))).toEqual(Array.from(new Uint8Array(source.buffer)))
    }
    const buffer = new Uint8Array([1, 2, 3, 250]).buffer
    expect(Array.from(new Uint8Array((await roundTrip(buffer)).out as ArrayBuffer))).toEqual([1, 2, 3, 250])
    const view = new DataView(new ArrayBuffer(10), 2, 6)
    view.setUint16(0, 0xbeef)
    const outView = (await roundTrip(view)).out as DataView
    expect([outView.byteOffset, outView.byteLength, outView.getUint16(0)]).toEqual([2, 6, 0xbeef])
  })

  it('keeps two views of one buffer sharing it, with their offsets', async () => {
    const buffer = new ArrayBuffer(8)
    const low = new Uint8Array(buffer, 0, 4)
    const high = new Uint8Array(buffer, 4, 4)
    const out = (await roundTrip({ low, high })).out as { low: Uint8Array, high: Uint8Array }
    expect(out.low.buffer).toBe(out.high.buffer)
    expect([out.low.byteOffset, out.high.byteOffset, out.high.length]).toEqual([0, 4, 4])
    out.low[0] = 9
    expect(new Uint8Array(out.high.buffer)[0]).toBe(9)
  })

  it('carries a Blob and a File with their type, name and date, reading them asynchronously', async () => {
    const blob = new Blob(['hello é'], { type: 'text/plain' })
    const file = new File([new Uint8Array([0, 255, 128])], 'a.bin', { type: 'application/octet-stream', lastModified: 1_650_000_000_000 })
    const out = (await roundTrip({ blob, file, again: blob })).out as { blob: Blob, file: File, again: Blob }
    expect(out.blob.type).toBe('text/plain')
    expect(await out.blob.text()).toBe('hello é')
    expect(out.again).toBe(out.blob)
    expect([out.file.name, out.file.type, out.file.lastModified]).toEqual(['a.bin', 'application/octet-stream', 1_650_000_000_000])
    expect(Array.from(new Uint8Array(await out.file.arrayBuffer()))).toEqual([0, 255, 128])
    expect(Object.prototype.toString.call(out.blob)).toBe('[object Blob]')
    expect(Object.prototype.toString.call(out.file)).toBe('[object File]')
  })

  it('reports a blob that cannot be read instead of failing the whole encode', async () => {
    const gone = new Blob(['x'])
    gone.arrayBuffer = () => Promise.reject(new Error('NotReadableError'))
    const { out, skipped } = await roundTrip({ gone, fine: 1 })
    expect(skipped).toEqual(['$.gone: a blob that could not be read'])
    expect((out as { gone: Blob, fine: number }).fine).toBe(1)
    expect((out as { gone: Blob }).gone).toBeInstanceOf(Blob)
  })

  it('carries a sparse array without visiting every index', async () => {
    const sparse: unknown[] = []
    sparse[4_000_000_000] = 1
    const start = Date.now()
    const out = (await roundTrip(sparse)).out as unknown[]
    expect(Date.now() - start).toBeLessThan(2000)
    expect(out.length).toBe(4_000_000_001)
    expect(out[4_000_000_000]).toBe(1)
  })

  it('carries a Map and a Set, with objects as keys', async () => {
    const key = { id: 1 }
    const map = new Map<unknown, unknown>([[key, 'object key'], ['s', new Set([1, 'two', key])], [NaN, -0]])
    const out = (await roundTrip(map)).out as Map<unknown, unknown>
    const [objectKey] = [...out.keys()]
    expect(out.get(objectKey)).toBe('object key')
    expect(objectKey).toEqual({ id: 1 })
    expect([...(out.get('s') as Set<unknown>)]).toEqual([1, 'two', objectKey])
    expect(Object.is(out.get(NaN), -0)).toBe(true)
  })

  it('keeps the holes of an array, and the properties an array carries besides its items', async () => {
    const holey: unknown[] = [1, , 3]
    holey[5] = 'six'
    const named = Object.assign([10, 20], { note: 'n' })
    const out = (await roundTrip({ holey, named, empty: new Array(4) })).out as { holey: unknown[], named: unknown[] & { note?: string }, empty: unknown[] }
    expect(out.holey.length).toBe(6)
    expect([0, 1, 2, 3, 4, 5].map((at) => at in out.holey)).toEqual([true, false, true, false, false, true])
    expect(out.holey[5]).toBe('six')
    expect(Array.from(out.named)).toEqual([10, 20])
    expect(out.named.note).toBe('n')
    expect(out.empty.length).toBe(4)
    expect(0 in out.empty).toBe(false)
  })

  it('writes a dense array of plain data as a plain array', async () => {
    expect((await codec.encode([1, 'a', [true]])).root).toEqual([1, 'a', [true]])
  })

  it('keeps shared references shared and cycles cyclic', async () => {
    const shared = { n: 1 }
    const cyclic: { self?: unknown, list: unknown[], map: Map<string, unknown> } = { list: [shared, shared], map: new Map() }
    cyclic.self = cyclic
    cyclic.list.push(cyclic.list)
    cyclic.map.set('back', cyclic)
    const out = (await roundTrip({ a: shared, b: shared, cyclic })).out as { a: object, b: object, cyclic: typeof cyclic }
    expect(out.a).toBe(out.b)
    expect(out.cyclic.list[0]).toBe(out.a)
    expect(out.cyclic.self).toBe(out.cyclic)
    expect(out.cyclic.list[2]).toBe(out.cyclic.list)
    expect(out.cyclic.map.get('back')).toBe(out.cyclic)
  })

  it('cannot mistake a key that starts with a dollar sign for a tag', async () => {
    const tricky: Record<string, unknown> = { $t: 'date', v: 5, $$t: 'x', $: 1, $id: 2 }
    Object.defineProperty(tricky, '__proto__', { value: { polluted: true }, enumerable: true })
    const { root } = await codec.encode(tricky)
    const out = codec.decode(JSON.parse(JSON.stringify(root)) as Encoded) as Record<string, unknown>
    expect(Object.keys(out).sort()).toEqual(['$', '$$t', '$id', '$t', '__proto__', 'v'].sort())
    expect(out.$t).toBe('date')
    expect(Object.getPrototypeOf(Object.getPrototypeOf(out))).toBeNull()
    expect(({} as { polluted?: boolean }).polluted).toBeUndefined()
  })

  it('reports a value it cannot carry, never throws for it, and decodes it as undefined', async () => {
    const { out, skipped } = await roundTrip({ ok: 1, fn: () => 1, sym: Symbol('s'), nested: [{ handle: new (class FileSystemFileHandle {})(), error: new Error('x') }], keep: 'yes' })
    expect(out).toEqual({ ok: 1, fn: undefined, sym: undefined, nested: [{ handle: {}, error: undefined }], keep: 'yes' })
    expect(skipped).toEqual(['$.fn: function', '$.sym: symbol', '$.nested[0].error: Error'])
  })

  it('reports a look-alike with a forged type tag, and a shared buffer', async () => {
    const liar = { [Symbol.toStringTag]: 'Map' }
    const { skipped } = await roundTrip({ liar, shared: new Uint8Array(new SharedArrayBuffer(4)) })
    expect(skipped).toHaveLength(2)
    expect(skipped[0]).toMatch(/^\$\.liar: /)
    expect(skipped[1]).toMatch(/^\$\.shared: /)
  })

  it('does not count a skipped value among the shared ones', async () => {
    const shared = { n: 1 }
    const { out } = await roundTrip([() => 1, shared, shared])
    expect((out as unknown[])[1]).toBe((out as unknown[])[2])
  })

  it('skips a value nested too deeply, and refuses a document nested too deeply', async () => {
    let deep: unknown = 'bottom'
    for (let level = 0; level < codec.maxDepth + 20; level++) deep = [deep]
    const { root, skipped } = await codec.encode(deep)
    expect(skipped).toHaveLength(1)
    expect(skipped[0]).toMatch(/nested deeper/)
    let bomb: Encoded = 'x'
    for (let level = 0; level < codec.maxDepth + 20; level++) bomb = [bomb]
    expect(() => codec.decode(bomb)).toThrow(/nested deeper/)
    expect(codec.decode(JSON.parse(JSON.stringify(root)) as Encoded)).toBeTruthy()
    let tagBomb: Encoded = 1
    for (let level = 0; level < codec.maxDepth + 20; level++) tagBomb = { $t: 'set', e: [tagBomb] }
    expect(() => codec.decode(tagBomb)).toThrow(/nested deeper/)
  })

  it('decodes everything it encodes at the depth limit: nothing it writes lies deeper than it reads', async () => {
    let flat: unknown = 'bottom'
    for (let level = 0; level < codec.maxDepth; level++) flat = [flat]
    expect((await roundTrip(flat)).skipped).toHaveLength(1)
    let list: { next?: unknown } = {}
    const head = list
    for (let node = 0; node < 600; node++) { const next = {}; list.next = next; list = next }
    const { out, skipped } = await roundTrip(head)
    expect(skipped).toHaveLength(1)
    let cut: { next?: unknown } | undefined = out as { next?: unknown }
    let length = 0
    while (cut !== undefined && typeof cut === 'object') { cut = cut.next as { next?: unknown } | undefined; length++ }
    expect(length).toBe(codec.maxDepth)
    let wrapped: unknown = new Uint8Array(4)
    for (let level = 0; level < codec.maxDepth - 1; level++) wrapped = [wrapped]
    const typed = await roundTrip(wrapped)
    expect(typed.skipped).toHaveLength(1)
  })

  it('refuses data it did not produce, and evaluates nothing', () => {
    const refused: Encoded[] = [
      { $t: 'nope' }, { $t: 'num', v: 'abc' }, { $t: 'bigint', v: '0x10' }, { $t: 'bigint', v: '1; alert(1)' },
      { $t: 'ref', id: 3 }, { $t: 'ref', id: -1 }, { $t: 'date', v: 'now' }, { $t: 'ab', b: '!!!' }, { $t: 'ab', b: 5 },
      { $t: 'typed', k: 'constructor', buf: { $t: 'ab', b: '' }, o: 0, n: 0 },
      { $t: 'typed', k: 'Uint8Array', buf: { $t: 'ab', b: 'AAAA' }, o: 2, n: 5 },
      { $t: 'typed', k: 'Uint16Array', buf: { $t: 'ab', b: 'AAAA' }, o: 1, n: 1 },
      { $t: 'typed', k: 'Uint8Array', buf: 'AAAA', o: 0, n: 1 },
      { $t: 'arr', n: -1, i: [], p: [] }, { $t: 'arr', n: 2, i: [[5, 1]], p: [] }, { $t: 'arr', n: 2, i: [], p: [['length', 1]] },
      { $t: 'map', e: [[1]] }, { $t: 'set', e: 'x' }, { $a: 1 }, { $t: 're', s: '(', f: '' }
    ]
    for (const bad of refused) expect(() => codec.decode(bad), JSON.stringify(bad)).toThrow()
    const marker = globalThis as { __ran?: boolean }
    codec.decode({ code: 'globalThis.__ran = true', $$fn: 'function(){}' })
    expect(marker.__ran).toBeUndefined()
  })

  it('refuses a reference to a value still being built', () => {
    expect(() => codec.decode({ $t: 'typed', k: 'Uint8Array', buf: { $t: 'ref', id: 0 }, o: 0, n: 0 })).toThrow()
  })
})

describe('an array that declares a length far past what it lists', () => {
  it('is decoded without setting memory aside for the places it does not fill', () => {
    const declared = 32 * 1024 * 1024
    const before = process.memoryUsage().heapUsed
    const out = structuredCodec().decode(Array.from({ length: 4 }, () => ({ $t: 'arr', n: declared, i: [[7, 'x']], p: [] }))) as unknown[][]
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(100 * 1024 * 1024)
    for (const each of out) {
      expect(each.length).toBe(declared)
      expect(Object.keys(each)).toEqual(['7'])
    }
  })

  it('keeps its holes and its length, whether it lists nothing, one item or its last one', () => {
    const decode = (n: number, i: ReadonlyArray<readonly [number, string]>): unknown[] => structuredCodec().decode({ $t: 'arr', n, i, p: [] }) as unknown[]
    expect(decode(3, [])).toEqual(new Array(3))
    const far = decode(5000, [[4999, 'z']])
    expect([far.length, Object.keys(far), far[4999]]).toEqual([5000, ['4999'], 'z'])
    const none = decode(5000, [])
    expect([none.length, Object.keys(none)]).toEqual([5000, []])
  })
})
