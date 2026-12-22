// The rules for what an integration says in a bug report (`orivonIntegration.report`), shared by the host's preload, the protocol
// that carries it and the browser that keeps it. A statement that breaks any of them is refused whole. Pure.
import type { ReportFact } from '../contracts/index.js'

/** The most facts one statement holds. */
export const MAX_REPORT_FACTS = 128
/** The most bytes of the words a person may add to a report. */
export const MAX_REPORT_DETAIL_BYTES = 4096

const KEY = /^[a-z][a-z0-9.-]{0,47}$/
const WORD = /^[A-Za-z0-9._-]{1,48}$/
/** A control character that is no line break or tab: plain text holds none. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000e-\u001f\u007f-\u009f]/

export type ReportFactSet = Readonly<Record<string, ReportFact>>

export interface Statement {
  readonly facts: ReportFactSet
  readonly detail?: string
}

/** A copy of `value` if it is facts within the rules, or undefined. */
export function reportFactsOf (value: unknown): ReportFactSet | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const proto: unknown = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return undefined
  const entries = Object.entries(value)
  if (entries.length > MAX_REPORT_FACTS) return undefined
  const copy: Record<string, ReportFact> = {}
  for (const [key, entry] of entries) {
    const fits = typeof entry === 'boolean' || (typeof entry === 'number' && Number.isFinite(entry)) || (typeof entry === 'string' && WORD.test(entry))
    if (!KEY.test(key) || !fits) return undefined
    copy[key] = entry as ReportFact
  }
  return copy
}

const isDetail = (value: unknown): value is string => typeof value === 'string' && !CONTROL.test(value) && new TextEncoder().encode(value).length <= MAX_REPORT_DETAIL_BYTES

/** The statement `facts` and `detail` make, or undefined when either breaks a rule. A `detail` of no words is none. */
export function statementOf (facts: unknown, detail: unknown): Statement | undefined {
  const stated = reportFactsOf(facts)
  if (stated === undefined || (detail !== undefined && !isDetail(detail))) return undefined
  return typeof detail === 'string' && detail.trim() !== '' ? { facts: stated, detail } : { facts: stated }
}
