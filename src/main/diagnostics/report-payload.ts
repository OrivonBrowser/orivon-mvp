// The body of a bug report, built in main and never by the page: what the preview shows is this object, and
// what is sent is the same object. Every field is cut to the length the server accepts (a report never goes
// over a limit and is refused for it), the person's home directory is replaced by `~` everywhere, and so is a key
// in an Ethereum server's address the person typed in Settings (secret-scrub.ts), before a field is cut. The task the person includes is redacted
// before `agentTaskText` cuts it, and again here once it is text. An address in a log line is cut to its scheme and the kind of its site
// (address-redact.ts).
import { redactAddresses } from './address-redact.js'
import type { CrashRecord } from './crash-records.js'
import { redactDeep, redactHome } from './redact.js'
import type { Diagnostics } from './diagnostics-facts.js'
import type { ProblemNote } from './problem-notes.js'
import { LOG_LINE_LIMIT, LOG_RING_LINES } from './log-ring.js'
import { detailBlock } from './integration-reports.js'
import type { IntegrationDetail } from './integration-reports.js'
import { scrub, scrubDeep } from './secret-scrub.js'

export const REPORT_SCHEMA = 1

/** What the server accepts. The page's form limits and the notice quote these. */
export const LIMITS = {
  description: 10_000,
  contact: 254,
  version: 32,
  process: 64,
  reason: 64,
  message: 2000,
  stack: 20_000,
  page: 2048,
  logLines: LOG_RING_LINES,
  logLine: LOG_LINE_LIMIT,
  diagnosticsBytes: 65_536,
  diagnosticsDepth: 8
} as const

export interface ReportCrash {
  readonly kind: CrashRecord['kind']
  readonly at: string
  readonly process: string
  readonly reason: string
  readonly exitCode: number | null
  readonly message: string
  readonly stack: string
}

export interface ReportPayload {
  readonly schema: 1
  readonly reportId: string
  readonly description: string
  readonly contact: string
  readonly version: string
  readonly crash: ReportCrash | null
  readonly diagnostics: Diagnostics | null
  readonly log: string[] | null
  readonly page: string | null
  readonly dump: { readonly base64: string, readonly bytes: number } | null
}

/** What the person chose on the form. */
export interface ReportChoices {
  readonly crashId: string | null
  /** A problem noted in this run, in place of a crash. */
  readonly problemId: string | null
  readonly description: string
  readonly contact: string
  readonly diagnostics: boolean
  readonly log: boolean
  readonly page: boolean
  readonly dump: boolean
  /** Put the AI agent's last task in the description, marked as included by the person. Off until they tick it. */
  readonly agentTask: boolean
  /** The integrations whose words the person ticked to add, by the number the form names each by. Off for each report until they tick. */
  readonly details?: readonly string[]
}

export interface ReportSources {
  readonly reportId: string
  readonly version: string
  readonly home: string
  readonly ignoreCase: boolean
  readonly choices: ReportChoices
  readonly crash: CrashRecord | undefined
  /** The problem the person chose, as the diagnostics list it. */
  readonly problem: ProblemNote | undefined
  /** The log line most recently written for that problem, which the log starts with when the lines have lost it. */
  readonly problemLine: string | undefined
  readonly diagnostics: Diagnostics
  readonly log: readonly string[]
  /** The dump that belongs to the crash, if one does and it fits: its size, and a way to read it that is called only when the dump is to go. */
  readonly dump: { readonly bytes: number, readonly base64: () => string } | undefined
  /** The text of the AI agent's last task (`agent-task-text.ts`), put in the report only when `choices.agentTask` is on. */
  readonly agentTask?: string
  /** The words integrations would add, each put in the report only when `choices.details` names it. */
  readonly details?: readonly IntegrationDetail[]
  /** Whether a host is a name under a domain found for a proxy, whose domain a log line's address keeps (`address-redact.ts`). With none, no host is. */
  readonly isFoundHost?: (host: string) => boolean
}

export function cut (text: string, limit: number): string {
  return text.length > limit ? text.slice(0, limit) : text
}

/** The version as the server accepts it: letters, digits and `. + -`, 1 to 32 of them. */
export function wireVersion (version: string): string {
  const clean = version.replace(/[^0-9A-Za-z.+-]/g, '')
  return cut(clean === '' ? '0' : clean, LIMITS.version)
}

function depthOf (value: unknown): number {
  if (typeof value !== 'object' || value === null) return 0
  return 1 + Math.max(0, ...Object.values(value).map(depthOf))
}

/** The parts a report can lose, in the order they go when the block is over its size: the least useful first. The chosen `problem` is not among them. */
const DROP_ORDER: ReadonlyArray<(d: Diagnostics) => Diagnostics> = [
  (d) => ({ ...d, packages: {} }),
  (d) => ({ ...d, integrationReports: [] }),
  (d) => ({ ...d, startup: { ...d.startup, hooks: [] } }),
  (d) => ({ ...d, recentCrashes: [] }),
  (d) => ({ ...d, processes: [] }),
  (d) => ({ ...d, browser: { ...d.browser, extensions: [] } }),
  (d) => ({ ...d, browser: { ...d.browser, tlsListeners: [] } }),
  (d) => ({ ...d, gpu: { ...d.gpu, features: {} } }),
  (d) => ({ ...d, displays: [] }),
  (d) => ({ ...d, webFetch: { ...d.webFetch, reads: [] } }),
  (d) => ({ ...d, loads: [] }),
  (d) => ({ ...d, integrationScores: [] }),
  (d) => ({ ...d, models: [] }),
  (d) => ({ ...d, networks: [] }),
  (d) => ({ ...d, problems: [] })
]

/** The diagnostics, made to fit the server's size and depth limits by dropping whole groups. */
export function fitDiagnostics (diagnostics: Diagnostics): Diagnostics {
  let fitted = diagnostics
  for (const drop of DROP_ORDER) {
    if (Buffer.byteLength(JSON.stringify(fitted)) <= LIMITS.diagnosticsBytes && depthOf(fitted) <= LIMITS.diagnosticsDepth) return fitted
    fitted = drop(fitted)
  }
  return fitted
}

/** What a report may say of `value`: the home directory is `~`, and no noted key is left. */
export const redacted = (value: string, home: string, ignoreCase: boolean): string => scrub(redactHome(value, home, ignoreCase))

/** The task the person chose to include, through the same redaction as every other field; null when they did not choose it or there is none. */
export function taskBlock (sources: Pick<ReportSources, 'choices' | 'agentTask' | 'home' | 'ignoreCase'>): string | null {
  if (!sources.choices.agentTask || sources.agentTask === undefined) return null
  return cut(redacted(sources.agentTask, sources.home, sources.ignoreCase), INCLUDED_LIMIT)
}

/** The most characters of the description that what the person included may take, so that their own words keep the rest. */
const INCLUDED_LIMIT = LIMITS.description / 2
const TASK_GAP = '\n\n'

/** The words of the integrations the person ticked, each between its marks, in the room the task left; by the number the form names each by. */
export function detailBlocks (sources: Pick<ReportSources, 'choices' | 'agentTask' | 'details' | 'home' | 'ignoreCase'>): ReadonlyArray<{ readonly id: string, readonly text: string }> {
  const ticked = new Set(sources.choices.details ?? [])
  let room = INCLUDED_LIMIT - (taskBlock(sources)?.length ?? 0)
  const blocks: Array<{ id: string, text: string }> = []
  for (const each of sources.details ?? []) {
    if (!ticked.has(each.id)) continue
    const limit = room - (blocks.length === 0 && room === INCLUDED_LIMIT ? 0 : TASK_GAP.length)
    if (limit <= 0) break
    const text = detailBlock(each.name, each.detail, (value) => redacted(value, sources.home, sources.ignoreCase), limit)
    blocks.push({ id: each.id, text })
    room -= text.length + TASK_GAP.length
  }
  return blocks
}

/** The person's words, then what they included under its own marks: the words are cut before the included text is. */
function descriptionOf (sources: ReportSources): string {
  const words = redacted(sources.choices.description.trim(), sources.home, sources.ignoreCase)
  const included = [taskBlock(sources), ...detailBlocks(sources).map((each) => each.text)].filter((block) => block !== null).join(TASK_GAP)
  if (included === '') return cut(words, LIMITS.description)
  return words === '' ? included : `${cut(words, LIMITS.description - included.length - TASK_GAP.length)}${TASK_GAP}${included}`
}

function crashOf (record: CrashRecord, home: string, ignoreCase: boolean): ReportCrash {
  const text = (value: string, limit: number): string => cut(redacted(value, home, ignoreCase), limit)
  return {
    kind: record.kind,
    at: record.at,
    process: text(record.process, LIMITS.process) || 'unknown',
    reason: text(record.reason, LIMITS.reason),
    exitCode: record.exitCode,
    message: text(record.message, LIMITS.message),
    stack: text(record.stack, LIMITS.stack)
  }
}

/** The newest lines, and, when the chosen problem's own line has been pushed out of them, that line first in place of the oldest. */
function logOf (sources: ReportSources): readonly string[] {
  const lines = sources.log.slice(-LIMITS.logLines)
  const { problem, problemLine } = sources
  if (problem === undefined || problemLine === undefined || lines.some((line) => line.includes(`[problem ${problem.id}]`))) return lines
  return [problemLine, ...lines.slice(-(LIMITS.logLines - 1))]
}

/** The report the person would send with these choices. The page address and the dump appear only when asked for, and only when the crash has them. */
export function buildPayload (sources: ReportSources): ReportPayload {
  const { choices, home, ignoreCase } = sources
  const crash = sources.crash === undefined ? undefined : crashOf(sources.crash, home, ignoreCase)
  const page = choices.page && sources.crash?.page !== undefined ? cut(redacted(sources.crash.page, home, ignoreCase), LIMITS.page) : null
  return {
    schema: REPORT_SCHEMA,
    reportId: sources.reportId,
    description: descriptionOf(sources),
    contact: cut(choices.contact.trim(), LIMITS.contact),
    version: wireVersion(sources.version),
    crash: crash ?? null,
    diagnostics: choices.diagnostics ? fitDiagnostics(scrubDeep(redactDeep({ ...sources.diagnostics, ...(sources.problem === undefined ? {} : { problem: sources.problem }) }, home, ignoreCase))) : null,
    log: choices.log ? logOf(sources).map((line) => cut(redactAddresses(redacted(line, home, ignoreCase), sources.isFoundHost), LIMITS.logLine)) : null,
    page,
    dump: choices.dump && sources.dump !== undefined ? { base64: sources.dump.base64(), bytes: sources.dump.bytes } : null
  }
}

/** Whether the server would take this report: every field is already cut to its limit, so only the description can be missing. With `choices`, the person's own words must be there too: a task they included is not what happened. */
export function isSendable (payload: ReportPayload, choices?: Pick<ReportChoices, 'description'>): boolean {
  return payload.description.length >= 1 && (choices === undefined || choices.description.trim() !== '')
}

/** The literal text of the report for the preview, with the dump shown as its size: its bytes are not text. */
export function previewText (payload: ReportPayload): string {
  const shown = payload.dump === null ? payload : { ...payload, dump: { base64: `<${payload.dump.bytes} bytes of binary>`, bytes: payload.dump.bytes } }
  return JSON.stringify(shown, null, 2)
}

/** The body that goes on the wire. */
export function wireBody (payload: ReportPayload): string {
  return JSON.stringify(payload)
}
