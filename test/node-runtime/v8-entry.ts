// Bundled against the shim by ./e2e-node-missing-modules.test.ts into the fixture app's page script: what a program counts on from
// `v8`. `serialize` of a corpus (numbers, strings, `Map`, `Set`, `Date`, `RegExp`, typed arrays, a cycle) gives the bytes Node
// writes, in hex, and `deserialize` of them gives the values back; `Serializer` and `Deserializer` by hand; `getHeapStatistics`
// and its relatives name the keys Node does; and what a page cannot reach refuses by name. Each step returns its own error rather
// than throwing, so a red test names the call that failed. Run under Node 24 itself this file gives the same answers to every
// case but the ones the spec marks Orivon's.

import v8 from 'v8'
import { Buffer } from 'buffer'
import { attempt, failed, publish } from './missing-modules-support.js'
import type { Failure, Outcome } from './missing-modules-support.js'

export interface V8Results {
  /** The names `v8` exports. */
  readonly shape?: Outcome<{ exports: string[], startupSnapshot: { building: unknown, serialize: Failure | 'returned' }, version: string }>
  /** The hex of `serialize(value)` for each value of a corpus, and whether `deserialize` of those bytes gives it back. */
  readonly serialized?: Outcome<Array<{ label: string, hex: string, back: string }>>
  /** A cycle: `serialize` keeps the reference, and `deserialize` gives a value that holds itself. */
  readonly cycle?: Outcome<{ hex: string, holdsItself: boolean, siblings: boolean }>
  /** `Serializer` and `Deserializer` by hand: the header, a value, a raw `uint32` and the buffer. */
  readonly classes?: Outcome<{
    header: string
    value: string
    raw: { hex: string, back: number[] }
    defaultSerializer: string
    defaultBack: string
    wrongInput: Failure | 'returned'
    truncated: Failure | 'returned'
  }>
  /** What `deserialize` and `serialize` refuse. */
  readonly refused?: Outcome<{
    notABuffer: Failure | 'returned'
    garbage: Failure | 'returned'
    unserializable: Failure | 'returned'
    symbol: Failure | 'returned'
  }>
  /** `getHeapStatistics`, `getHeapSpaceStatistics`, `getHeapCodeStatistics`: the keys, whole numbers, and sizes that are not negative. */
  readonly heap?: Outcome<{
    statisticsKeys: string[]
    statisticsWhole: boolean
    statisticsPositive: boolean
    spaceNames: string[]
    spaceKeys: string[]
    codeKeys: string[]
    codeWhole: boolean
    cppKeys: string[]
    tag: string
  }>
  /** `getHeapSnapshot`, `writeHeapSnapshot`, `queryObjects` and `promiseHooks`: what a page cannot reach. */
  readonly unreachable?: Outcome<{
    isStringOneByte: [boolean, boolean, boolean]
    setFlagsRefuses: Failure | 'returned'
    snapshot: string
  }>

  /** Set when a step the page could not catch ended the run. */
  readonly error?: string
}

const hex = (buffer: Uint8Array): string => Buffer.from(buffer).toString('hex')

/** A value as a program reads it back: what its class and contents are, never the identity of the object. */
function describe (value: unknown): string {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'bigint') return `bigint ${String(value)}`
  if (typeof value === 'number') return Object.is(value, -0) ? 'number -0' : `number ${String(value)}`
  if (typeof value === 'string') return `string ${JSON.stringify(value)}`
  if (typeof value === 'boolean') return `boolean ${String(value)}`
  if (value instanceof Date) return `Date ${String(value.getTime())}`
  if (value instanceof RegExp) return `RegExp ${String(value)} lastIndex ${String(value.lastIndex)}`
  if (value instanceof Map) return `Map {${[...value].map(([k, v]) => `${describe(k)} => ${describe(v)}`).join(', ')}}`
  if (value instanceof Set) return `Set {${[...value].map(describe).join(', ')}}`
  if (value instanceof ArrayBuffer) return `ArrayBuffer [${[...new Uint8Array(value)].join(',')}]`
  if (value instanceof DataView) return `DataView [${[...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)].join(',')}]`
  if (ArrayBuffer.isView(value)) return `${value.constructor.name} [${[...(value as unknown as Iterable<number | bigint>)].map(String).join(',')}]`
  if (Array.isArray(value)) return `Array [${value.map(describe).join(', ')}]`
  if (value instanceof Number || value instanceof String || value instanceof Boolean) return `${value.constructor.name} object ${JSON.stringify(value.valueOf())}`
  if (typeof value === 'object') {
    const keys = Object.keys(value as object)
    return `${(value as object).constructor.name} {${keys.map((key) => `${key}: ${describe((value as Record<string, unknown>)[key])}`).join(', ')}}`
  }
  return typeof value
}

const corpus = (): Array<[string, unknown]> => {
  const shared = { n: 1 }
  const buffer = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]).buffer
  return [
    ['undefined', undefined],
    ['null', null],
    ['true', true],
    ['false', false],
    ['zero', 0],
    ['one', 1],
    ['minus one', -1],
    ['an int32', 1000],
    ['a double', 1.5],
    ['minus zero', -0],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['the largest safe integer', Number.MAX_SAFE_INTEGER],
    ['a bigint', 12345678901234567890n],
    ['a negative bigint', -5n],
    ['an empty string', ''],
    ['an ASCII string', 'abc'],
    ['a Latin-1 string', 'caf\u00e9'],
    ['a two-byte string', 'snow \u2603'],
    ['an astral string', '\ud83d\ude00'],
    ['an array', [1, 'two', [3]]],
    ['an empty array', []],
    ['an array with a hole', [1, , 3]], // eslint-disable-line no-sparse-arrays
    ['an object', { a: 1, b: 'two', c: [true, null] }],
    ['an empty object', {}],
    ['a Date', new Date(1700000000000)],
    ['an invalid Date', new Date(NaN)],
    ['a RegExp', /a+b/gi],
    ['a Map', new Map<unknown, unknown>([['k', 1], [2, new Map([['inner', true]])]])],
    ['a Set', new Set<unknown>([1, 'two', { three: 3 }])],
    ['a Uint8Array', new Uint8Array([1, 2, 3])],
    ['a Float64Array', new Float64Array([1.5, -2.5, NaN])],
    ['an Int16Array', new Int16Array([-1, 0, 32767])],
    ['a BigInt64Array', new BigInt64Array([1n, -1n])],
    ['a subarray', new Uint8Array([9, 8, 7, 6, 5, 4]).subarray(2, 5)],
    ['an ArrayBuffer', buffer],
    ['a DataView', new DataView(buffer, 2, 4)],
    ['a Buffer', Buffer.from('node')],
    ['an object holding one thing twice', { first: shared, second: shared }],
    ['a boxed number', Object(7)],
    ['a boxed string', Object('boxed')],
    ['a boxed boolean', Object(false)],
    ['nested', { list: [new Map([[1, { deep: new Set([new Date(0)]) }]])] }]
  ]
}

async function shape (): Promise<NonNullable<V8Results['shape']>> {
  return {
    exports: Object.keys(v8).sort(),
    startupSnapshot: { building: v8.startupSnapshot.isBuildingSnapshot(), serialize: failed(() => { v8.startupSnapshot.addSerializeCallback(() => undefined) }) },
    version: hex(v8.serialize(0)).slice(0, 4)
  }
}

async function serialized (): Promise<NonNullable<V8Results['serialized']>> {
  return corpus().map(([label, value]) => {
    const bytes = v8.serialize(value)
    return { label, hex: hex(bytes), back: describe(v8.deserialize(Buffer.from(hex(bytes), 'hex'))) }
  })
}

async function cycle (): Promise<NonNullable<V8Results['cycle']>> {
  const loop: Record<string, unknown> = { name: 'loop' }
  loop.self = loop
  const bytes = v8.serialize(loop)
  const back = v8.deserialize(bytes) as Record<string, unknown>
  const shared = { n: 1 }
  const twice = v8.deserialize(v8.serialize({ first: shared, second: shared })) as { first: unknown, second: unknown }
  return { hex: hex(bytes), holdsItself: back.self === back, siblings: twice.first === twice.second }
}

async function classes (): Promise<NonNullable<V8Results['classes']>> {
  const serializer = new v8.Serializer()
  serializer.writeHeader()
  const header = hex(serializer.releaseBuffer())

  const valued = new v8.Serializer()
  valued.writeHeader()
  valued.writeValue({ a: [1, 2] })
  const valueBytes = valued.releaseBuffer()
  const reader = new v8.Deserializer(valueBytes)
  reader.readHeader()
  const value = describe(reader.readValue())

  const raw = new v8.Serializer()
  raw.writeHeader()
  raw.writeUint32(300)
  raw.writeUint64(1, 2)
  raw.writeDouble(1.5)
  raw.writeRawBytes(Buffer.from([7, 8, 9]))
  const rawBytes = raw.releaseBuffer()
  const rawReader = new v8.Deserializer(rawBytes)
  rawReader.readHeader()
  const back: number[] = [rawReader.readUint32(), ...rawReader.readUint64(), rawReader.readDouble(), ...rawReader.readRawBytes(3)]

  const plain = new v8.DefaultSerializer()
  plain.writeHeader()
  plain.writeValue(new Uint8Array([1, 2, 3]))
  const plainBytes = plain.releaseBuffer()
  const plainReader = new v8.DefaultDeserializer(plainBytes)
  plainReader.readHeader()

  return {
    header,
    value,
    raw: { hex: hex(rawBytes), back },
    defaultSerializer: hex(plainBytes),
    defaultBack: describe(plainReader.readValue()),
    wrongInput: failed(() => new v8.Deserializer('text' as unknown as Buffer)),
    truncated: failed(() => v8.deserialize(valueBytes.subarray(0, 4)))
  }
}

async function refused (): Promise<NonNullable<V8Results['refused']>> {
  return {
    notABuffer: failed(() => v8.deserialize('text' as unknown as Buffer)),
    garbage: failed(() => v8.deserialize(Buffer.from([1, 2, 3, 4]))),
    unserializable: failed(() => v8.serialize(() => undefined)),
    symbol: failed(() => v8.serialize(Symbol('s')))
  }
}

const whole = (record: Record<string, unknown>): boolean => Object.values(record).every((value) => typeof value === 'number' && Number.isInteger(value))

async function heap (): Promise<NonNullable<V8Results['heap']>> {
  const statistics = v8.getHeapStatistics() as unknown as Record<string, unknown>
  const spaces = v8.getHeapSpaceStatistics() as unknown as Array<Record<string, unknown>>
  const code = v8.getHeapCodeStatistics() as unknown as Record<string, unknown>
  return {
    statisticsKeys: Object.keys(statistics).sort(),
    statisticsWhole: Object.entries(statistics).every(([key, value]) => key === 'does_zap_garbage' || typeof value === 'number'),
    statisticsPositive: Number(statistics.heap_size_limit) > 0 && Number(statistics.total_heap_size) >= 0 && Number(statistics.used_heap_size) >= 0,
    spaceNames: spaces.map((space) => String(space.space_name)).sort(),
    spaceKeys: Object.keys(spaces[0] ?? {}).sort(),
    codeKeys: Object.keys(code).sort(),
    codeWhole: whole(code),
    cppKeys: Object.keys(v8.getCppHeapStatistics()).sort(),
    tag: typeof v8.cachedDataVersionTag()
  }
}

async function unreachable (): Promise<NonNullable<V8Results['unreachable']>> {
  return {
    isStringOneByte: [v8.isStringOneByteRepresentation('abc'), v8.isStringOneByteRepresentation('caf\u00e9'), v8.isStringOneByteRepresentation('snow \u2603')],
    setFlagsRefuses: failed(() => { v8.setFlagsFromString(5 as unknown as string) }),
    snapshot: typeof v8.getHeapSnapshot
  }
}

publish<V8Results>(async () => ({
  shape: await attempt(shape),
  serialized: await attempt(serialized),
  cycle: await attempt(cycle),
  classes: await attempt(classes),
  refused: await attempt(refused),
  heap: await attempt(heap),
  unreachable: await attempt(unreachable)
}))
