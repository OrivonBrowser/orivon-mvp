// Runs a module's behaviour vectors against an implementation, so an
// integration can be shown to do what the standard says before it is
// installed under the code. The implementation is whatever `invoke` reaches;
// this file does no I/O of its own.

import { checkResult } from './call-shape.js'
import type { BehaviourVector, FunctionSpec, StandardModule } from './module-format.js'
import type { TypeSpec } from './type-spec.js'

/** Calls one function of the implementation under test; rejects with an error carrying a `code`. */
export type ConformanceInvoke = (fn: string, args: readonly unknown[]) => Promise<unknown>

export interface ConformanceOptions {
  /** Also run vectors marked `live`, which need the real network. */
  readonly includeLive?: boolean
}

export interface ConformanceFailure {
  readonly fn: string
  readonly reason: string
}

export interface ConformanceReport {
  /** Vectors that ran and passed. */
  readonly passed: number
  /** Vectors that ran. */
  readonly ran: number
  /** Vectors not run: live ones by default, and those of a core-answered group. */
  readonly skipped: number
  readonly failed: readonly ConformanceFailure[]
}

const HEX_BYTES = /^(?:[0-9a-f]{2})*$/

/**
 * Runs the vectors of `module` through `invoke`. A vector of a core-answered
 * group (or of a core-answered module) is skipped: the core answers it, so an
 * integration's run does not include it.
 */
export async function runConformance (
  module: StandardModule,
  invoke: ConformanceInvoke,
  options: ConformanceOptions = {}
): Promise<ConformanceReport> {
  let passed = 0
  let ran = 0
  let skipped = 0
  const failed: ConformanceFailure[] = []

  for (const vector of module.behaviour.vectors) {
    const fn = Object.hasOwn(module.functions, vector.fn) ? module.functions[vector.fn] : undefined
    if (fn === undefined) {
      failed.push({ fn: vector.fn, reason: 'not a function of the module' })
      ran += 1
      continue
    }
    if (isCoreAnswered(module, fn) || (vector.live === true && options.includeLive !== true)) {
      skipped += 1
      continue
    }
    ran += 1
    const reason = await runVector(vector, fn, invoke)
    if (reason === null) passed += 1
    else failed.push({ fn: vector.fn, reason })
  }
  return { passed, ran, skipped, failed }
}

function isCoreAnswered (module: StandardModule, fn: FunctionSpec): boolean {
  return module.coreAnswered === true || module.groups[fn.group]?.coreAnswered === true
}

/** Null when the vector passes, otherwise why not. */
async function runVector (vector: BehaviourVector, fn: FunctionSpec, invoke: ConformanceInvoke): Promise<string | null> {
  const args = vector.args.map((value, index) => {
    const arg = fn.args[index]
    return arg === undefined ? value : fromVector(arg.type, value)
  })
  let result: unknown
  try {
    result = await invoke(vector.fn, args)
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (vector.expect.kind !== 'error') return `rejected with ${typeof code === 'string' ? code : 'an error'}, expected an answer`
    return code === vector.expect.code ? null : `rejected with ${typeof code === 'string' ? code : 'an error'}, expected ${vector.expect.code}`
  }
  if (vector.expect.kind === 'error') return `answered, expected ${vector.expect.code}`
  const shape = checkResult(fn, result)
  if (!shape.ok) return `the answer breaks the declared shape: ${shape.reason}`
  if (vector.expect.kind === 'shape') return null
  const got = JSON.stringify(toVector(result))
  const want = JSON.stringify(toVector(vector.expect.value))
  return got === want ? null : `answered ${got}, expected ${want}`
}

/** A vector writes bytes as lowercase hexadecimal; the implementation is handed bytes. Anything else is left as written. */
function fromVector (spec: TypeSpec, value: unknown): unknown {
  switch (spec.kind) {
    case 'bytes':
      return typeof value === 'string' && HEX_BYTES.test(value) ? hexToBytes(value) : value
    case 'nullable':
      return value === null ? null : fromVector(spec.of, value)
    case 'array':
      return Array.isArray(value) ? value.map((item) => fromVector(spec.items, item)) : value
    case 'object': {
      if (typeof value !== 'object' || value === null || Array.isArray(value)) return value
      return Object.fromEntries(Object.entries(value).map(([key, item]) => {
        const field = Object.hasOwn(spec.fields, key) ? spec.fields[key] : undefined
        return [key, field === undefined ? item : fromVector(field, item)]
      }))
    }
    default:
      return value
  }
}

/** The inverse of `fromVector` for an answer: bytes become hexadecimal, key order is made canonical. */
function toVector (value: unknown): unknown {
  if (value instanceof Uint8Array) return Array.from(value, (byte) => byte.toString(16).padStart(2, '0')).join('')
  if (Array.isArray(value)) return value.map(toVector)
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, toVector((value as Record<string, unknown>)[key])]))
  }
  return value
}

function hexToBytes (hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return bytes
}
