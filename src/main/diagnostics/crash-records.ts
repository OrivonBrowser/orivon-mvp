// What the browser knows about its own crashes: the record kept for each one, and the rules for which survive.
// Pure: reading and writing the file is crash-store.ts's, and the clock and the randomness come in as arguments.
import type { StallCounts } from './main-stalls.js'

export type CrashKind = 'main-error' | 'renderer' | 'child-process' | 'unclean-exit'

export interface CrashRecord {
  /** 16 lowercase hex characters. */
  readonly id: string
  /** The run that crashed: one value per start of the browser. */
  readonly sessionId: string
  readonly kind: CrashKind
  /** `YYYY-MM-DDTHH:MM:SSZ`, UTC. */
  readonly at: string
  readonly process: string
  readonly reason: string
  readonly exitCode: number | null
  readonly message: string
  readonly stack: string
  /** The crashed tab's address. Never stored in a private session. */
  readonly page?: string
  /** The page's own id in this run, which the sad-tab card uses to find its record. */
  readonly webContentsId?: number
  /** The report ID once the person has sent a report about this crash. */
  readonly reportedAs?: string
}

export const MAX_RECORDS = 30
export const RECORD_MAX_AGE_MS = 30 * 24 * 3600 * 1000

const KINDS: readonly CrashKind[] = ['main-error', 'renderer', 'child-process', 'unclean-exit']
const HEX16 = /^[0-9a-f]{16}$/
const STAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/

/** `YYYY-MM-DDTHH:MM:SSZ`: the one time format a record and a report carry. */
export function stamp (ms: number): string {
  return `${new Date(ms).toISOString().slice(0, 19)}Z`
}

export function stampMs (value: string): number {
  return Date.parse(value)
}

/** Sixteen hex characters from eight random bytes, which the caller supplies. */
export function idFromBytes (bytes: Uint8Array): string {
  return Array.from(bytes.subarray(0, 8), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** What an error object says, as text: a thrown string or a rejection with no stack still gives a message. */
export function errorFacts (error: unknown): { message: string, stack: string } {
  if (error instanceof Error) return { message: error.message, stack: error.stack ?? '' }
  if (typeof error === 'string') return { message: error, stack: '' }
  try {
    return { message: JSON.stringify(error) ?? String(error), stack: '' }
  } catch {
    return { message: String(error), stack: '' }
  }
}

function isRecord (value: unknown): value is CrashRecord {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return typeof record['id'] === 'string' && HEX16.test(record['id']) &&
    typeof record['sessionId'] === 'string' &&
    KINDS.includes(record['kind'] as CrashKind) &&
    typeof record['at'] === 'string' && STAMP.test(record['at']) &&
    typeof record['process'] === 'string' && typeof record['reason'] === 'string' &&
    (record['exitCode'] === null || typeof record['exitCode'] === 'number') &&
    typeof record['message'] === 'string' && typeof record['stack'] === 'string' &&
    (record['page'] === undefined || typeof record['page'] === 'string') &&
    (record['webContentsId'] === undefined || typeof record['webContentsId'] === 'number') &&
    (record['reportedAs'] === undefined || typeof record['reportedAs'] === 'string')
}

/** The records in a `crashes.json`; whatever is unreadable, or shaped wrongly, is dropped rather than trusted. */
export function parseRecords (text: string): CrashRecord[] {
  try {
    const parsed: unknown = JSON.parse(text)
    return Array.isArray(parsed) ? parsed.filter(isRecord) : []
  } catch {
    return []
  }
}

/** Without the records older than 30 days, and without all but the newest 30. Oldest first, as kept. */
export function pruneRecords (records: readonly CrashRecord[], nowMs: number): CrashRecord[] {
  const fresh = records.filter((record) => nowMs - stampMs(record.at) <= RECORD_MAX_AGE_MS)
  return fresh.slice(Math.max(0, fresh.length - MAX_RECORDS))
}

/** The newest `count`, newest first. */
export function newest (records: readonly CrashRecord[], count: number): CrashRecord[] {
  return [...records].sort((a, b) => stampMs(b.at) - stampMs(a.at)).slice(0, count)
}

export function withRecord (records: readonly CrashRecord[], record: CrashRecord, nowMs: number): CrashRecord[] {
  return pruneRecords([...records.filter((entry) => entry.id !== record.id), record], nowMs)
}

export function withReported (records: readonly CrashRecord[], id: string, reportId: string | undefined): CrashRecord[] {
  return records.map((record) => {
    if (record.id !== id) return record
    const { reportedAs: _dropped, ...rest } = record
    return reportId === undefined ? rest : { ...rest, reportedAs: reportId }
  })
}

/** The run marker: written at start, removed at an orderly quit. One left behind says that run did not end in one. */
export interface RunMarker {
  readonly sessionId: string
  readonly pid: number
  /** Milliseconds since the epoch. */
  readonly startedAt: number
  /** Written when the window system ended the shell window with no close, so the display connection is gone: the next start words that run's end. */
  readonly endedBy?: 'window-system'
  /** The main process's stalls up to that moment, with `endedBy`. */
  readonly stalls?: StallCounts
  /** When integration hosts ended with no crash record to name it (the newest ones, milliseconds since the epoch): a dump written about then is a host's and is deleted at the next start, however late it came. */
  readonly hostEnds?: readonly number[]
}

/** The `reason` of an unclean-exit record whose run the window system ended. */
export const DISPLAY_LOST = 'display-lost'

function isStallCounts (value: unknown): value is StallCounts {
  if (typeof value !== 'object' || value === null) return false
  const counts = value as Record<string, unknown>
  return ['over1s', 'over5s', 'longestMs'].every((key) => Number.isSafeInteger(counts[key]) && (counts[key] as number) >= 0)
}

export function parseMarker (text: string): RunMarker | undefined {
  try {
    const value = JSON.parse(text) as Partial<RunMarker> | null
    if (typeof value !== 'object' || value === null) return undefined
    const { sessionId, pid, startedAt, endedBy, stalls, hostEnds } = value
    if (typeof sessionId !== 'string' || sessionId === '' || typeof pid !== 'number' || typeof startedAt !== 'number') return undefined
    const ends = Array.isArray(hostEnds) ? hostEnds.filter((at): at is number => typeof at === 'number' && Number.isFinite(at)) : []
    const base = { sessionId, pid, startedAt, ...(ends.length === 0 ? {} : { hostEnds: ends }) }
    if (endedBy !== 'window-system') return base
    return { ...base, endedBy, ...(isStallCounts(stalls) ? { stalls: { over1s: stalls.over1s, over5s: stalls.over5s, longestMs: stalls.longestMs } } : {}) }
  } catch {
    return undefined
  }
}

/** The words of a window-system end: what ended it, and what the main process was doing before when it had stalled. */
function displayLostMessage (stalls: StallCounts | undefined): string {
  const ended = 'The desktop\'s display server ended its connection to Orivon\'s window, so Orivon could not go on.'
  if (stalls === undefined || stalls.over1s === 0) return ended
  const times = stalls.over1s === 1 ? 'once' : `${String(stalls.over1s)} times`
  return `${ended} Before that the main process had stalled ${times} for 1 s or more, the longest for ${(stalls.longestMs / 1000).toFixed(1)} s.`
}

/** The record for a previous run that did not end in an orderly quit, or undefined when there is nothing to record: no marker, or that run already left a fatal record of its own. `at` is when the run began, unless a native crash dump of that run says better; a dump also outranks a window-system end, which is the cause only when nothing crashed. */
export function uncleanExitRecord (marker: RunMarker | undefined, records: readonly CrashRecord[], id: string, dumpAtMs: number | undefined): CrashRecord | undefined {
  if (marker === undefined) return undefined
  if (records.some((record) => record.sessionId === marker.sessionId && record.kind === 'main-error')) return undefined
  const displayLost = dumpAtMs === undefined && marker.endedBy === 'window-system'
  return {
    id,
    sessionId: marker.sessionId,
    kind: 'unclean-exit',
    at: stamp(dumpAtMs ?? marker.startedAt),
    process: 'main',
    reason: dumpAtMs !== undefined ? 'crashed' : displayLost ? DISPLAY_LOST : 'abnormal-exit',
    exitCode: null,
    message: dumpAtMs !== undefined ? 'The previous run ended in a native crash.' : displayLost ? displayLostMessage(marker.stalls) : 'The previous run ended without an orderly quit.',
    stack: ''
  }
}

/** The crash of the run just before this one that the person may still report: a fatal error or an unclean exit not yet sent. */
export function lastRunCrash (records: readonly CrashRecord[], previousSessionId: string | undefined): CrashRecord | undefined {
  if (previousSessionId === undefined) return undefined
  return newest(records.filter((record) => record.sessionId === previousSessionId && (record.kind === 'main-error' || record.kind === 'unclean-exit') && record.reportedAs === undefined), 1)[0]
}
