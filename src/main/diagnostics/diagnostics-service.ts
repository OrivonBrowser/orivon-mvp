// The browser's own record of its health, for one run: the log, the crash records, the marker that says whether
// the run ended in an orderly quit, and the native dumps. Composed from the pure modules beside it and given its
// environment (clock, randomness, folders) as arguments, so a start, a fatal error and an unclean exit are all
// tested without Electron; diagnostics-runner.ts is what connects it to the process.
import { cutFailedLoads } from './address-redact.js'
import { errorFacts, idFromBytes, lastRunCrash, stamp, uncleanExitRecord } from './crash-records.js'
import type { CrashKind, CrashRecord, RunMarker } from './crash-records.js'
import { CrashStore, RunMarkerFile } from './crash-store.js'
import { listDumps, pruneDumps, removeDumps } from './dump-files.js'
import { dumpFor, hostDumps, isHostCrash, uncleanExitDump } from './dumps.js'
import { LogFile, logHeader, readLogTail, sessionOfLog } from './log-file.js'
import { LOG_RING_LINES, logLines, LogRing } from './log-ring.js'
import type { LogLevel } from './log-ring.js'
import { problemLine, ProblemNotes } from './problem-notes.js'
import type { NewProblem, ProblemNote } from './problem-notes.js'
import type { StallCounts } from './main-stalls.js'
import { cut, LIMITS } from './report-payload.js'
import { describeRun } from './run-facts.js'
import type { RunFacts } from './run-facts.js'
import { scrub } from './secret-scrub.js'

export interface ServiceEnv {
  /** `<userData>/diagnostics`. */
  readonly dir: string
  /** Where Crashpad writes: `app.getPath('crashDumps')`. */
  readonly crashDumpsDir: string
  readonly isPrivate: boolean
  readonly now: () => number
  readonly randomBytes: (count: number) => Uint8Array
  readonly pid: number
  /** What the first line of the log file says about this run; the header names only the run when absent. */
  readonly run?: RunFacts
}

/** Whose log a report about a crash carries: this run's (the ring), the previous run's file, or none that is still kept. */
export type LogSource = 'current' | 'previous' | 'none'

/** The one line a report carries in place of a log that is gone, so a reader knows it is not missing by mistake. */
export const LOG_GONE_LINE = '--- the log of that run is no longer kept ---'

/** How many ends of an integration host with no record are remembered: ends are rare, and a dump a few minutes late is the one they are kept for. */
const HOST_ENDS_KEPT = 32

export interface NewCrash {
  readonly kind: CrashKind
  readonly process: string
  readonly reason: string
  readonly exitCode: number | null
  readonly message: string
  readonly stack: string
  readonly page?: string
  readonly webContentsId?: number
}

/** The scheme and host of an address; the scheme alone where it names no host. */
function siteOf (address: string): string {
  try {
    const { protocol, host } = new URL(address)
    return `${protocol}//${host}`
  } catch {
    return ''
  }
}

export class DiagnosticsService {
  readonly sessionId: string
  private readonly ring = new LogRing()
  private readonly logFile: LogFile
  private readonly store: CrashStore
  private readonly marker: RunMarkerFile
  private readonly notes: ProblemNotes
  private previousCrashId: string | undefined
  private previousLogSession: string | undefined
  private fatal: CrashRecord | undefined
  private running: RunMarker | undefined
  private ended = false
  private windowEnd = false
  /** When integration hosts ended with no record to name it (the newest `HOST_ENDS_KEPT`), so a dump written about then is still taken for a host's. The run marker holds them too, for the next start. */
  private readonly hostEnds: number[] = []
  private historyKept: () => boolean = () => true

  constructor (private readonly env: ServiceEnv) {
    this.sessionId = idFromBytes(env.randomBytes(8))
    this.logFile = new LogFile(`${env.dir}/logs`, logHeader(this.sessionId, env.run === undefined ? undefined : describeRun(env.run)))
    this.store = new CrashStore(env.dir, env.now())
    this.marker = new RunMarkerFile(env.dir)
    this.notes = new ProblemNotes(env.randomBytes)
  }

  /** The line sink for the console wrapper. A key in an Ethereum server's address reaches neither the ring nor the file (secret-scrub.ts), and nor does the whole address of a page that failed to load. */
  log (level: LogLevel, text: string): void {
    this.logFile.append(this.ring.push(level, cutFailedLoads(scrub(text), this.env.isPrivate), new Date(this.env.now())))
  }

  /** Whose log a report about `record` carries. Only the previous run's file is kept beside this run's, and it says which run it is. */
  logSourceOf (record?: CrashRecord): LogSource {
    if (record === undefined || record.sessionId === this.sessionId) return 'current'
    return record.sessionId === this.previousLogSession ? 'previous' : 'none'
  }

  /** The lines of that log: the previous run's file keeps its header line, which says which run it is. */
  logLinesFrom (source: LogSource): string[] {
    if (source === 'current') return this.ring.lines()
    return source === 'previous' ? readLogTail(`${this.env.dir}/logs/previous.log`, LOG_RING_LINES) : [LOG_GONE_LINE]
  }

  logLines (record?: CrashRecord): string[] {
    return this.logLinesFrom(this.logSourceOf(record))
  }

  /** Reads what the last run left, records an unclean exit, marks this run as running and clears old dumps. */
  begin (): void {
    const now = this.env.now()
    const previous = this.marker.read()
    this.dropHostDumps(previous?.hostEnds)
    const dumpAt = previous === undefined ? undefined : uncleanExitDump(previous, this.store.list(), listDumps(this.env.crashDumpsDir))
    const unclean = uncleanExitRecord(previous, this.store.list(), idFromBytes(this.env.randomBytes(8)), dumpAt)
    if (unclean !== undefined) this.store.add(unclean, now)
    this.previousLogSession = sessionOfLog(`${this.env.dir}/logs/previous.log`)
    this.previousCrashId = lastRunCrash(this.store.list(), previous?.sessionId)?.id
    this.running = { sessionId: this.sessionId, pid: this.env.pid, startedAt: now }
    this.marker.write(this.running)
    pruneDumps(this.env.crashDumpsDir, now)
  }

  /** The crash of the previous run that is still worth offering a report for, when there is one. */
  lastRunCrash (): CrashRecord | undefined {
    return this.previousCrashId === undefined ? undefined : this.store.get(this.previousCrashId)
  }

  /** Writes the log's buffered lines now. */
  flush (): void {
    this.logFile.flush()
  }

  /** The browser is quitting in order: the next start finds no marker. */
  end (): void {
    this.ended = true
    this.logFile.flush()
    this.marker.clear()
  }

  /**
   * The window system ended the shell window with no close, which is what a lost display connection does, and the
   * process goes with it. The marker says so for the next start and the log says so now, both on disk before this
   * returns. A run that left a fatal record already has its own account (`app.exit()` destroys windows without a
   * close too), and a run that quit in order has no marker to add to.
   */
  windowSystemEnded (stalls: StallCounts): void {
    if (this.fatal !== undefined || this.ended || this.windowEnd || this.running === undefined) return
    this.windowEnd = true
    this.marker.write({ ...this.running, endedBy: 'window-system', stalls })
    this.log('warn', 'The window was ended without a close: the display connection ended.')
    this.logFile.flush()
  }

  /** `kept` answers whether History is on; while it is off a record keeps the page's site only. */
  followHistory (kept: () => boolean): void {
    this.historyKept = kept
  }

  /** Clearing history takes the page addresses of that time out of the crash records. */
  forgetPages (since: number): void {
    this.store.forgetPages(since)
  }

  /** Writes a crash record now, on disk before it returns. A private session keeps no page address. */
  record (crash: NewCrash): CrashRecord {
    const record: CrashRecord = {
      id: idFromBytes(this.env.randomBytes(8)),
      sessionId: this.sessionId,
      kind: crash.kind,
      at: stamp(this.env.now()),
      process: cut(crash.process, LIMITS.process) || 'unknown',
      reason: cut(crash.reason, LIMITS.reason),
      exitCode: crash.exitCode,
      message: cut(scrub(crash.message), LIMITS.message),
      stack: cut(scrub(crash.stack), LIMITS.stack),
      ...(crash.page === undefined || this.env.isPrivate ? {} : { page: cut(scrub(this.historyKept() ? crash.page : siteOf(crash.page)), LIMITS.page) }),
      ...(crash.webContentsId === undefined ? {} : { webContentsId: crash.webContentsId })
    }
    this.store.add(record, this.env.now())
    this.logFile.flush()
    this.dropHostDumps()
    return record
  }

  /** Deletes the dumps of an integration host's crashes, which may hold the seeds of an Account: the record stays, with no dump to offer. Crashpad writes a dump before the process is reported gone, but a late one is found at the next ask or start. */
  private dropHostDumps (earlier: readonly number[] = []): void {
    const records = this.store.list()
    const ends = [...earlier, ...this.hostEnds]
    if (ends.length === 0 && !records.some(isHostCrash)) return
    removeDumps(hostDumps(records, listDumps(this.env.crashDumpsDir), ends))
  }

  /** An integration host ended and no crash record names it (Orivon ended it, or its page was already gone): the dumps written about now are deleted as a host's, since nothing else would class them. */
  noteHostEnd (): void {
    this.hostEnds.push(this.env.now())
    if (this.hostEnds.length > HOST_ENDS_KEPT) this.hostEnds.shift()
    this.dropHostDumps()
    // On disk beside the marker before this returns: a run that ends before a late dump is swept leaves the next start the times to sweep it by, and never a dump to attach to the run's end.
    if (this.running !== undefined && !this.ended) {
      this.running = { ...this.running, hostEnds: [...this.hostEnds] }
      this.marker.write(this.running)
    }
  }

  /** An error that ends the process. Written synchronously, because nothing runs after it; only the first of a run is kept. */
  recordFatal (reason: string, error: unknown): CrashRecord {
    // What throws while the process is already exiting is fallout of the first error, which is the one worth a report.
    if (this.fatal !== undefined) return this.fatal
    const { message, stack } = errorFacts(error)
    this.fatal = this.record({ kind: 'main-error', process: 'main', reason, exitCode: null, message, stack })
    return this.fatal
  }

  crashes (): readonly CrashRecord[] {
    return this.store.list()
  }

  crash (id: string): CrashRecord | undefined {
    return this.store.get(id)
  }

  /** The newest record of a page that died in this run, which the sad-tab card uses to open its report. */
  crashOfPage (webContentsId: number): CrashRecord | undefined {
    return [...this.store.list()].reverse().find((record) => record.sessionId === this.sessionId && record.webContentsId === webContentsId)
  }

  /**
   * Notes a failure that is not a crash and logs it as one `[problem <id>]` line. The summary and the detail are scrubbed of
   * noted secrets like any log line; the detail goes into that line only, never into the note, which a report sends. A repeat
   * writes the line again only once a minute has passed since the last. Undefined when the area or the summary is not acceptable.
   */
  noteProblem (problem: NewProblem): ProblemNote | undefined {
    const now = this.env.now()
    const note = this.notes.note({ area: problem.area, summary: scrub(problem.summary), ...(problem.code === undefined ? {} : { code: scrub(problem.code) }) }, now)
    if (note === undefined) return undefined
    if (this.notes.logDue(note.id, now)) {
      const text = problemLine(note, problem.detail === undefined ? undefined : cutFailedLoads(scrub(problem.detail), this.env.isPrivate))
      this.notes.logged(note.id, now, logLines('warn', text, new Date(now))[0] ?? text)
      console.warn(text)
    }
    return note
  }

  /** The problems noted in this run, newest first. */
  problems (): readonly ProblemNote[] {
    return this.notes.list()
  }

  /** The log line most recently written for a noted problem, which a report puts first when the ring has lost it. */
  problemLineOf (id: string): string | undefined {
    return this.notes.lineOf(id)
  }

  markReported (crashId: string, reportId: string | undefined): void {
    this.store.markReported(crashId, reportId)
  }

  /** The dump written within a minute of this crash, when Crashpad left one. A run that ended without one starts at its `at`, so nothing earlier is its. */
  dumpOf (record: CrashRecord): ReturnType<typeof dumpFor> {
    this.dropHostDumps()
    if (isHostCrash(record)) return undefined
    const at = Date.parse(record.at)
    return dumpFor(at, listDumps(this.env.crashDumpsDir), record.kind === 'unclean-exit' ? at : undefined)
  }
}
