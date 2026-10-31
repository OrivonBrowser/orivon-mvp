// Runs a module's behaviour vectors against an implementation, so an
// integration can be shown to do what the standard says before it is
// installed under the code. The implementation is whatever `invoke` reaches;
// this file does no I/O of its own.

import { checkArgs, checkResult } from './call-shape.js'
import type { BehaviourVector, FunctionSpec, StandardModule } from './module-format.js'
import type { TypeSpec } from './type-spec.js'

/** Calls one function of the implementation under test; rejects with an error carrying a `code`. */
export type ConformanceInvoke = (fn: string, args: readonly unknown[]) => Promise<unknown>

/** Starts a timer and returns the function that cancels it. */
export type ConformanceTimer = (fire: () => void, ms: number) => () => void

export interface ConformanceOptions {
  /** Also run vectors marked `live`, which need the real network. */
  readonly includeLive?: boolean
  /** Only the vectors of functions in these groups (the groups a profile covers); a vector of any other group is neither run nor counted. Absent, every group. */
  readonly groups?: readonly string[]
  /** The clock the per-function deadline runs on; tests pass one they drive by hand. */
  readonly timer?: ConformanceTimer
}

const realTimer: ConformanceTimer = (fire, ms) => {
  const handle = setTimeout(fire, ms)
  return () => clearTimeout(handle)
}

export interface ConformanceFailure {
  readonly fn: string
  readonly reason: string
}

export interface ConformanceReport {
  /** Vectors that ran and passed. */
  readonly passed: number
  /** Passed vectors that expected a value or a shape, not a refusal: a run that passed only refusals shows nothing about what the implementation does. */
  readonly answered: number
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
 *
 * A profile's implementation is held to the vectors of the groups the profile covers (`options.groups`), never to those of a
 * group it did not claim.
 *
 * A vector whose arguments break the declared shape is never handed to
 * `invoke`: the core refuses such a call 'invalid' first, so the vector passes
 * only when it expects that refusal. Each call is held to the function's
 * `deadlineMs`; one that has not settled by then counts as rejected with
 * 'timeout'.
 */
export async function runConformance (
  module: StandardModule,
  invoke: ConformanceInvoke,
  options: ConformanceOptions = {}
): Promise<ConformanceReport> {
  let passed = 0
  let answered = 0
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
    if (options.groups !== undefined && !options.groups.includes(fn.group)) continue
    if (isCoreAnswered(module, fn) || (vector.live === true && options.includeLive !== true)) {
      skipped += 1
      continue
    }
    ran += 1
    const reason = await runVector(vector, fn, invoke, options.timer ?? realTimer)
    if (reason === null) {
      passed += 1
      if (vector.expect.kind !== 'error') answered += 1
    } else {
      failed.push({ fn: vector.fn, reason })
    }
  }
  return { passed, answered, ran, skipped, failed }
}

function isCoreAnswered (module: StandardModule, fn: FunctionSpec): boolean {
  return module.coreAnswered === true || module.groups[fn.group]?.coreAnswered === true
}

/** Null when the vector passes, otherwise why not. */
async function runVector (vector: BehaviourVector, fn: FunctionSpec, invoke: ConformanceInvoke, timer: ConformanceTimer): Promise<string | null> {
  const args = vector.args.map((value, index) => {
    const arg = fn.args[index]
    return arg === undefined || value === undefined ? value : fromVector(arg.type, value)
  })
  const argShape = checkArgs(fn, args)
  if (!argShape.ok) {
    if (vector.expect.kind === 'error' && vector.expect.code === 'invalid') return null
    return `the vector's arguments break the declared shape: ${argShape.reason}`
  }
  let result: unknown
  try {
    result = await withDeadline(invoke(vector.fn, args), fn.deadlineMs, timer)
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

/** `call`, or a rejection with code 'timeout' when it has not settled within `ms`. */
function withDeadline (call: Promise<unknown>, ms: number, timer: ConformanceTimer): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const cancel = timer(() => reject(Object.assign(new Error('timeout'), { code: 'timeout' })), ms)
    call.then(
      (value) => { cancel(); resolve(value) },
      (error: unknown) => { cancel(); reject(error) }
    )
  })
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
