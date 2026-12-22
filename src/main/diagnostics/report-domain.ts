// What the report page may ask of main: the form's facts, the literal text of the report, to send it, to copy
// it, to delete a sent one, and the crash tests. The page names the choices on its form; main builds the report
// from them, so what the preview shows is what the server receives, to the byte. The facts and the log are
// taken once when the page asks for its state and kept for that page, because they change from one second to the
// next and a preview that differed from the send would not be the report.
import type { WebContents } from 'electron'
import { agentTaskText } from './agent-task-text.js'
import type { LastTask } from '../../packages/agent/integration/last-task.js'
import { dumpFits } from './dumps.js'
import type { DumpFile } from './dumps.js'
import { newest } from './crash-records.js'
import type { CrashRecord } from './crash-records.js'
import type { Diagnostics } from './diagnostics-facts.js'
import { adapterReading } from './webgpu-state.js'
import type { AdapterReading } from './webgpu-state.js'
import type { LogSource } from './diagnostics-service.js'
import type { ProblemNote } from './problem-notes.js'
import { eraseReport, FAILURE_TEXT, sendReport } from './report-channel.js'
import type { Post } from './report-channel.js'
import { plainSections } from './package-sections.js'
import { integrationWords } from './integration-reports.js'
import type { IntegrationDetail } from './integration-reports.js'
import { buildPayload, cut, detailBlocks, isSendable, LIMITS, previewText, redacted, taskBlock, wireBody } from './report-payload.js'
import type { ReportChoices, ReportPayload } from './report-payload.js'
import { reportMarkdown } from './report-text.js'
import { summaryOf } from './sent-reports.js'
import type { SentReport } from './sent-reports.js'
import type { InternalDomain } from '../pages/internal-ipc.js'
import { stamp } from './crash-records.js'

export type TestKind = 'renderer' | 'main-error' | 'main-native'

/** The part of the diagnostics service the page needs. */
export interface CrashSource {
  crashes: () => readonly CrashRecord[]
  crash: (id: string) => CrashRecord | undefined
  dumpOf: (record: CrashRecord) => DumpFile | undefined
  markReported: (crashId: string, reportId: string | undefined) => void
}

export interface SentSource {
  all: () => SentReport[]
  add: (entry: SentReport) => void
  remove: (reportId: string) => void
}

export interface ReportDeps {
  readonly isPrivate: boolean
  readonly version: string
  readonly home: string
  readonly ignoreCase: boolean
  readonly crashes: CrashSource
  readonly sent: SentSource
  /** The facts about this computer and this build, read now; `adapter` is what the report page saw when it asked for a WebGPU adapter. */
  readonly diagnostics: (adapter: AdapterReading | undefined) => Promise<Diagnostics>
  /** The log line most recently written for a noted problem. */
  readonly problemLine: (id: string) => string | undefined
  /** Whose log a report about `crash` carries (this run's when there is no crash). */
  readonly logSource: (crash: CrashRecord | undefined) => LogSource
  readonly logLines: (source: LogSource) => string[]
  readonly readDump: (dump: DumpFile) => string
  /** The AI agent that comes with the browser: its last task, read from its own session. Asked only for a report whose person ticked the box. */
  readonly agentTask: () => Promise<LastTask | null>
  /** The words integrations would add, read with the facts and kept for the page; asked before the person ticks any, shown only when they do. */
  readonly integrationDetails: () => readonly IntegrationDetail[]
  /** Whether a host is a name under a domain found for a proxy, which a log line's address keeps the domain of. */
  readonly isFoundHost: (host: string) => boolean
  /** 32 lowercase hex characters, random. */
  readonly newReportId: () => string
  readonly post: Post
  readonly base: () => string
  readonly now: () => number
  readonly copy: (text: string) => void
  readonly openNotice: (page: WebContents) => void
  readonly runTest: (kind: TestKind, page: WebContents) => void
}

interface Snapshot {
  /** The problems it lists are the ones the form offers and a report can be about. */
  readonly diagnostics: Diagnostics
  /** The words integrations would add, as they stood with the facts. */
  readonly details: readonly IntegrationDetail[]
  /** The log line most recently written for each of those problems, read with them. */
  readonly problemLines: ReadonlyMap<string, string>
  /** The log lines of each source asked for so far, each read once: several crashes of one run share one. */
  readonly logs: Map<LogSource, string[]>
  /** The text of the agent's last task, read the first time a report asks for it and kept for this page: undefined when there is none. */
  agentTask?: Promise<string | undefined>
}

/** The report ID a page will use: one per report, kept across a failed send of the same text so the server counts the retry once, and replaced when the text changed. */
interface Pending {
  snapshot: Promise<Snapshot> | undefined
  /** The page's own WebGPU reading, sent with its request for the state and kept for every snapshot of that page. */
  adapter: AdapterReading | undefined
  fresh: string | undefined
  failed: { readonly fingerprint: string, readonly reportId: string } | undefined
}

/** How many report pages are remembered at once. */
const OPEN_FORMS = 4

const TESTS: readonly string[] = ['renderer', 'main-error', 'main-native']

/** A report is about a crash or about a problem, not both: a crash that is held wins. */
function asChoices (value: unknown, crashes: CrashSource, problems: readonly ProblemNote[], details: readonly IntegrationDetail[]): ReportChoices {
  const raw = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const crashId = typeof raw['crashId'] === 'string' && crashes.crash(raw['crashId']) !== undefined ? raw['crashId'] : null
  const problemId = crashId === null && typeof raw['problemId'] === 'string' && problems.some((note) => note.id === raw['problemId']) ? raw['problemId'] : null
  const text = (key: string, limit: number): string => typeof raw[key] === 'string' ? cut(raw[key], limit) : ''
  return {
    crashId,
    problemId,
    description: text('description', LIMITS.description * 2),
    contact: text('contact', LIMITS.contact * 2),
    diagnostics: raw['diagnostics'] === true,
    log: raw['log'] === true,
    page: raw['page'] === true,
    dump: raw['dump'] === true,
    agentTask: raw['agentTask'] === true,
    details: Array.isArray(raw['details']) ? details.map((each) => each.id).filter((id) => (raw['details'] as unknown[]).includes(id)) : []
  }
}

function crashRow (record: CrashRecord, dump: DumpFile | undefined): Record<string, unknown> {
  return {
    id: record.id,
    kind: record.kind,
    at: record.at,
    process: record.process,
    reason: record.reason,
    hasPage: record.page !== undefined,
    dumpBytes: dump !== undefined && dumpFits(dump) ? dump.bytes : null,
    reported: record.reportedAs !== undefined
  }
}

function problemRow (note: ProblemNote): Record<string, unknown> {
  return { id: note.id, area: note.area, summary: note.summary, at: note.at, lastAt: note.lastAt, count: note.count }
}

/** What the form needs to know to offer the AI agent's task: whether the built-in agent kept one, and whether the agent in use is an installed one, whose conversation the browser never reads. */
function agentRow (diagnostics: Diagnostics): { readonly installed: boolean, readonly task: boolean } {
  const { type, builtIn } = diagnostics.browser.aiAgent
  const tasks = builtIn?.tasks
  const kept = tasks === null || tasks === undefined ? 0 : tasks.done + tasks.stopped + tasks.paused + tasks.stepLimit + tasks.tokenLimit + tasks.failed + tasks.running
  return { installed: type === 'installed', task: kept > 0 }
}

export function reportDomain (deps: ReportDeps): InternalDomain {
  const pending = new Map<number, Pending>()
  const pendingFor = (contentsId: number): Pending => {
    const entry = pending.get(contentsId) ?? { snapshot: undefined, adapter: undefined, fresh: undefined, failed: undefined }
    // Moved to the newest end on every use: a page being used is never the one dropped for a newer one.
    pending.delete(contentsId)
    pending.set(contentsId, entry)
    // Each holds up to a few megabytes of log; a page that was closed does not tell this, so only the latest few are kept.
    for (const [id] of [...pending].slice(0, Math.max(0, pending.size - OPEN_FORMS))) pending.delete(id)
    return entry
  }

  /** The promise itself is kept, so requests that arrive together share one reading of the facts. */
  function snapshotOf (entry: Pending): Promise<Snapshot> {
    const made = entry.snapshot ??= deps.diagnostics(entry.adapter).then((diagnostics) => ({
      diagnostics,
      details: deps.integrationDetails(),
      problemLines: new Map(diagnostics.problems.flatMap((note) => { const line = deps.problemLine(note.id); return line === undefined ? [] : [[note.id, line] as const] })),
      logs: new Map<LogSource, string[]>()
    }))
    made.catch(() => { if (entry.snapshot === made) entry.snapshot = undefined })
    return made
  }

  /** The choices the page sent, kept to what this form holds and what the page was told of. */
  async function choicesOf (entry: Pending, value: unknown): Promise<ReportChoices> {
    const { diagnostics, details } = await snapshotOf(entry)
    return asChoices(value, deps.crashes, diagnostics.problems, details)
  }

  /** The agent's last task as text, read once for this page and only when a report asks for it; a read that fails or finds nothing is no task. */
  function taskTextOf (snapshot: Snapshot): Promise<string | undefined> {
    snapshot.agentTask ??= deps.agentTask().then((task) => task === null ? undefined : agentTaskText(task, (text) => redacted(text, deps.home, deps.ignoreCase)), () => undefined)
    return snapshot.agentTask
  }

  /** The report for these choices, with the ID it would go under. Only a send reads the dump's bytes; `bytes` is what the body will measure either way. */
  async function build (entry: Pending, choices: ReportChoices, readingDump: boolean): Promise<{ payload: ReportPayload, fingerprint: string, bytes: number, agentTask: string | null, details: ReadonlyArray<{ readonly id: string, readonly text: string }> }> {
    const snapshot = await snapshotOf(entry)
    const agentTask = choices.agentTask ? await taskTextOf(snapshot) : undefined
    const crash = choices.crashId === null ? undefined : deps.crashes.crash(choices.crashId)
    const problem = choices.problemId === null ? undefined : snapshot.diagnostics.problems.find((note) => note.id === choices.problemId)
    const dump = crash === undefined ? undefined : deps.crashes.dumpOf(crash)
    const source = deps.logSource(crash)
    if (!snapshot.logs.has(source)) snapshot.logs.set(source, deps.logLines(source))
    const make = (reportId: string, readDump: (file: DumpFile) => string): ReportPayload => buildPayload({
      reportId,
      version: deps.version,
      home: deps.home,
      ignoreCase: deps.ignoreCase,
      choices,
      crash,
      problem,
      problemLine: problem === undefined ? undefined : snapshot.problemLines.get(problem.id),
      diagnostics: snapshot.diagnostics,
      isFoundHost: deps.isFoundHost,
      log: snapshot.logs.get(source) ?? [],
      dump: dump !== undefined && dumpFits(dump) ? { bytes: dump.bytes, base64: () => readDump(dump) } : undefined,
      details: snapshot.details,
      ...(agentTask === undefined ? {} : { agentTask })
    })
    // The fingerprint leaves out the dump's bytes: reading a few megabytes to compare two attempts is not needed, since the crash chosen and the box ticked say the same.
    const empty = make('', () => '')
    const fingerprint = wireBody(empty)
    entry.fresh ??= deps.newReportId()
    const reportId = entry.failed?.fingerprint === fingerprint ? entry.failed.reportId : entry.fresh
    const payload = readingDump ? make(reportId, deps.readDump) : make(reportId, () => '')
    // Base64 is four characters for every three bytes, and needs no escaping in JSON, so the body's size is known from the file's.
    const bytes = Buffer.byteLength(wireBody(payload)) + (readingDump || payload.dump === null ? 0 : 4 * Math.ceil(payload.dump.bytes / 3))
    const included = { choices, home: deps.home, ignoreCase: deps.ignoreCase, ...(agentTask === undefined ? {} : { agentTask }) }
    return { payload, fingerprint, bytes, agentTask: taskBlock(included), details: detailBlocks({ ...included, details: snapshot.details }) }
  }

  return {
    pages: ['report'],
    handle: async (command, caller) => {
      const request = (typeof command === 'object' && command !== null ? command : {}) as Record<string, unknown>
      const contentsId = caller.contents.id
      const entry = pendingFor(contentsId)
      switch (request['type']) {
        case 'state': {
          entry.snapshot = undefined
          entry.adapter = adapterReading(request['adapter'])
          const snapshot = await snapshotOf(entry)
          return {
            private: deps.isPrivate,
            limits: { description: LIMITS.description, contact: LIMITS.contact },
            crashes: newest(deps.crashes.crashes(), 20).map((record) => crashRow(record, deps.crashes.dumpOf(record))),
            problems: snapshot.diagnostics.problems.map(problemRow),
            agent: agentRow(snapshot.diagnostics),
            details: snapshot.details.map(({ id, name }) => ({ id, name })),
            sent: deps.sent.all()
          }
        }
        case 'preview': {
          const choices = await choicesOf(entry, request['choices'])
          const { payload, bytes, agentTask, details } = await build(entry, choices, false)
          const plain = payload.diagnostics === null ? [] : [...plainSections(payload.diagnostics.packages), ...integrationWords(payload.diagnostics.integrationReports)]
          return { text: previewText(payload), sendable: isSendable(payload, choices), bytes, agentTask, details, plain }
        }
        case 'send': {
          const choices = await choicesOf(entry, request['choices'])
          const { payload, fingerprint } = await build(entry, choices, true)
          if (!isSendable(payload, choices)) return { ok: false, why: 'empty', text: 'Say what happened before you send.' }
          const outcome = await sendReport(deps.post, deps.base(), payload)
          if (!outcome.ok) {
            entry.failed = { fingerprint, reportId: payload.reportId }
            entry.fresh = undefined
            return { ok: false, why: outcome.why, text: FAILURE_TEXT[outcome.why] }
          }
          deps.sent.add({ reportId: payload.reportId, at: stamp(deps.now()), ...(choices.crashId === null ? {} : { crashId: choices.crashId }), summary: summaryOf(payload.description) })
          if (choices.crashId !== null) deps.crashes.markReported(choices.crashId, payload.reportId)
          entry.failed = undefined
          entry.fresh = undefined
          entry.snapshot = undefined
          return { ok: true, reportId: payload.reportId, sent: deps.sent.all() }
        }
        case 'erase': {
          const reportId = request['reportId']
          if (typeof reportId !== 'string' || !/^[0-9a-f]{32}$/.test(reportId)) return { ok: false }
          if (!await eraseReport(deps.post, deps.base(), reportId)) return { ok: false, text: FAILURE_TEXT.offline }
          const gone = deps.sent.all().find((sent) => sent.reportId === reportId)
          deps.sent.remove(reportId)
          if (gone?.crashId !== undefined) deps.crashes.markReported(gone.crashId, undefined)
          return { ok: true, sent: deps.sent.all() }
        }
        case 'copy': {
          const choices = await choicesOf(entry, request['choices'])
          const { payload } = await build(entry, choices, false)
          if (!isSendable(payload, choices)) return { ok: false }
          deps.copy(reportMarkdown(payload))
          return { ok: true }
        }
        case 'copyId': {
          const known = deps.sent.all().some((sent) => sent.reportId === request['reportId'])
          if (!known || typeof request['reportId'] !== 'string') return { ok: false }
          deps.copy(request['reportId'])
          return { ok: true }
        }
        case 'test': {
          const kind = request['kind']
          if (typeof kind !== 'string' || !TESTS.includes(kind)) return undefined
          deps.runTest(kind as TestKind, caller.contents)
          return { ok: true }
        }
        case 'notice':
          deps.openNotice(caller.contents)
          return { ok: true }
        default:
          return undefined
      }
    }
  }
}
