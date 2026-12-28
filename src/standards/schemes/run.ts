// Runs the vectors of a scheme file through an implementation of `PROTOCOL_0_1`, in the dialect of a module's behaviour vectors:
// the same `invoke`, the same report, the same refusal codes. Nothing here reaches a network; what the implementation reaches is its own.

import { toVector, withDeadline, type ConformanceFailure, type ConformanceInvoke, type ConformanceReport, type ConformanceTimer } from '../conformance.js'
import type { SchemeFile, SchemeFunction, SchemeVector } from './scheme.js'

export interface SchemeRunOptions {
  /** Also run vectors marked `live`, which need the real network. */
  readonly includeLive?: boolean
  /** The clock the per-call deadline runs on; tests pass one they drive by hand. */
  readonly timer?: ConformanceTimer
}

/** The deadlines `PROTOCOL_0_1` gives each function. */
const DEADLINE_MS: Readonly<Record<SchemeFunction, number>> = Object.freeze({ canonical: 5_000, mount: 30_000, read: 30_000 })

/** The most characters of words a protocol row says (a refusal, a mount's detail). */
const WORDS_MAX = 140
const UNSAFE_TEXT = /[\p{Cc}\p{Cf}\u2028\u2029]/u

const realTimer: ConformanceTimer = (fire, ms) => {
  const handle = setTimeout(fire, ms)
  return () => { clearTimeout(handle) }
}

/** Runs the vectors of `file` through `invoke`. A passed vector that expected a value counts as `answered`. */
export async function runSchemeConformance (file: SchemeFile, invoke: ConformanceInvoke, options: SchemeRunOptions = {}): Promise<ConformanceReport> {
  let passed = 0
  let answered = 0
  let ran = 0
  let skipped = 0
  const failed: ConformanceFailure[] = []
  for (const vector of file.vectors) {
    if (vector.live === true && options.includeLive !== true) {
      skipped += 1
      continue
    }
    ran += 1
    const reason = await runVector(vector, invoke, options.timer ?? realTimer)
    if (reason === null) {
      passed += 1
      if (vector.expect.kind !== 'error') answered += 1
    } else {
      failed.push({ fn: vector.fn, reason })
    }
  }
  return { passed, answered, ran, skipped, failed }
}

const same = (got: unknown, want: unknown): boolean => JSON.stringify(toVector(got)) === JSON.stringify(toVector(want))

/** Null when the vector passes, otherwise why not. */
async function runVector (vector: SchemeVector, invoke: ConformanceInvoke, timer: ConformanceTimer): Promise<string | null> {
  const { expect } = vector
  let result: unknown
  try {
    result = await withDeadline(Promise.resolve(invoke(vector.fn, vector.args)), DEADLINE_MS[vector.fn], timer)
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code
    if (expect.kind !== 'error') return `rejected with ${typeof code === 'string' ? code : 'an error'}, expected an answer`
    return code === expect.code ? null : `rejected with ${typeof code === 'string' ? code : 'an error'}, expected ${expect.code}`
  }
  if (expect.kind === 'error') return `answered, expected ${expect.code}`
  if (expect.kind === 'equals') return same(result, expect.value) ? null : `answered ${JSON.stringify(toVector(result))}, expected ${JSON.stringify(toVector(expect.value))}`
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return 'answered something that is not an object'
  const answer = result as Record<string, unknown>
  for (const [name, want] of Object.entries(expect.fields)) {
    if (!same(answer[name], want)) return `${name} answered ${JSON.stringify(toVector(answer[name]))}, expected ${JSON.stringify(want)}`
  }
  for (const name of expect.text ?? []) {
    const words = answer[name]
    if (typeof words !== 'string' || words.length === 0 || words.length > WORDS_MAX || UNSAFE_TEXT.test(words)) return `${name} is not words of 1 to ${WORDS_MAX} characters of plain text`
  }
  return null
}
