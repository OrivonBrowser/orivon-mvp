// Disk persistence for one profile's telemetry state: the counted time, the record of what was sent,
// each report's schedule and the random stream that belongs to the profile alone. The consent
// and the install ID are not here: they are the same for every profile and live in system-store.ts.
// Shaped after src/main/bookmarks.ts's own idiom: tolerant read on load, in-memory truth the rest of
// the app reads synchronously, explicit writes. See README.md, Design notes, for why this file
// diverges from bookmarks.ts on debouncing.
//
// STORAGE TIER: ADR-0003's "Browser state" row, plain JSON under <userData>, no safeStorage: a random
// stream and counted seconds are not secrets the way the identity seed is.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { INTERNAL_SITE, initialState, type AccountingState } from './accounting.js'
import { initialHistoryState, type HistoryEntry, type HistoryState } from './history.js'
import { initialKindSchedule, type KindSchedule } from './schedule.js'
import { PAYLOAD_SCHEMA, type PayloadKind } from './disclosure.js'
import { initialPackageUse, parsePackageUse, type PackageUse } from './packages.js'

export interface SchedulesDisk {
  readonly usage: KindSchedule
  readonly sites: KindSchedule
  readonly packages: KindSchedule
}

export interface TelemetryDisk {
  /** Random, made once per profile: two profiles open at once both count, and the server sums them under the one install ID. */
  readonly stream: string
  readonly accounting: AccountingState
  /** Which packages added through a Featured site are installed and the days of each month they were used. Absent from a file older than this field, which reads as none. */
  readonly packages: PackageUse
  readonly history: HistoryState
  readonly schedules: SchedulesDisk
  /** The last "Delete my data" this profile has followed, as the shared consent record dates it. */
  readonly erasedAtMs?: number
}

/** The layout of telemetry.json; a file without it predates consent and is not read for counting. */
const DISK_SCHEMA = 2

export const randomHex32 = (): string => randomBytes(16).toString('hex')

function freshDisk (generateId: () => string): TelemetryDisk {
  return {
    stream: generateId(),
    accounting: initialState,
    packages: initialPackageUse,
    history: initialHistoryState,
    schedules: { usage: initialKindSchedule, sites: initialKindSchedule, packages: initialKindSchedule }
  }
}

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * Validates only shape (object? array? typeof?), not every leaf number: a malformed accounting number
 * cannot execute anything, and the worst a corrupt file can do is misreport this one profile's own
 * telemetry, so falling back to the well-typed default WHOLESALE on any doubt is proportionate.
 */
function parseAccountingState (raw: unknown): AccountingState {
  if (!isRecord(raw)) return initialState
  if (!isRecord(raw['perApp']) || !isRecord(raw['openSessions'])) return initialState
  if (raw['suspended'] !== true && raw['suspended'] !== false) return initialState

  return {
    perApp: raw['perApp'] as AccountingState['perApp'],
    perSite: isRecord(raw['perSite']) ? raw['perSite'] as AccountingState['perSite'] : {},
    currentSite: typeof raw['currentSite'] === 'string' ? raw['currentSite'] : INTERNAL_SITE,
    openSessions: raw['openSessions'] as AccountingState['openSessions'],
    focusedApp: typeof raw['focusedApp'] === 'string' ? raw['focusedApp'] : undefined,
    lastInteractionAt: typeof raw['lastInteractionAt'] === 'number' ? raw['lastInteractionAt'] : undefined,
    suspended: raw['suspended'],
    lastAccountedAt: typeof raw['lastAccountedAt'] === 'number' ? raw['lastAccountedAt'] : undefined
  }
}

/** An entry written under another payload schema is dropped: it describes a payload that is no longer sent. */
function parseHistoryState (raw: unknown): HistoryState {
  if (!isRecord(raw) || !Array.isArray(raw['entries'])) return initialHistoryState
  const entries = raw['entries'].filter((entry): entry is HistoryEntry => isRecord(entry) && isRecord(entry['payload']) && entry['payload']['schema'] === PAYLOAD_SCHEMA && typeof entry['sentAtMs'] === 'number')
  return { entries }
}

function parseKindSchedule (raw: unknown): KindSchedule {
  if (!isRecord(raw)) return initialKindSchedule
  return {
    offsetPeriod: typeof raw['offsetPeriod'] === 'string' ? raw['offsetPeriod'] : undefined,
    offsetMs: typeof raw['offsetMs'] === 'number' && Number.isFinite(raw['offsetMs']) ? raw['offsetMs'] : 0,
    lastSentAtMs: typeof raw['lastSentAtMs'] === 'number' ? raw['lastSentAtMs'] : undefined,
    closedPeriod: typeof raw['closedPeriod'] === 'string' ? raw['closedPeriod'] : undefined
  }
}

/**
 * Parses the on-disk JSON, falling back to a fresh default for anything malformed: a corrupt telemetry
 * file must never stop the browser from starting, same policy as parseBookmarksFile. `generateId` is
 * injected so a test can pin the value.
 */
export function parseTelemetryFile (raw: string, generateId: () => string): TelemetryDisk {
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return freshDisk(generateId)
  }
  if (!isRecord(data)) return freshDisk(generateId)
  // A file written before this layout holds time counted before any consent: nothing of it is kept but the stream.
  if (data['schema'] !== DISK_SCHEMA) return { ...freshDisk(generateId), stream: typeof data['stream'] === 'string' && /^[0-9a-f]{32}$/.test(data['stream']) ? data['stream'] : generateId() }
  const schedules = isRecord(data['schedules']) ? data['schedules'] : {}
  const stream = typeof data['stream'] === 'string' && /^[0-9a-f]{32}$/.test(data['stream']) ? data['stream'] : generateId()
  return {
    stream,
    accounting: parseAccountingState(data['accounting']),
    packages: parsePackageUse(data['packages']),
    history: parseHistoryState(data['history']),
    schedules: { usage: parseKindSchedule(schedules['usage']), sites: parseKindSchedule(schedules['sites']), packages: parseKindSchedule(schedules['packages']) },
    ...(typeof data['erasedAtMs'] === 'number' ? { erasedAtMs: data['erasedAtMs'] } : {})
  }
}

export function serializeTelemetryFile (disk: TelemetryDisk): string {
  return JSON.stringify({ schema: DISK_SCHEMA, ...disk }, null, 2)
}

export class TelemetryStore {
  private disk: TelemetryDisk

  constructor (
    private readonly filePath: string,
    private readonly generateId: () => string = randomHex32
  ) {
    this.disk = freshDisk(generateId)
  }

  /**
   * Reads the file once at startup. Missing (first launch) or corrupt both yield fresh defaults. A newly
   * made stream is persisted before load() resolves: losing it to a crash between "made" and the first
   * checkpoint would start a second stream for the same profile.
   */
  async load (): Promise<void> {
    let raw: string | null
    try {
      raw = await readFile(this.filePath, 'utf8')
    } catch {
      raw = null
    }
    this.disk = raw === null ? freshDisk(this.generateId) : parseTelemetryFile(raw, this.generateId)
    if (raw === null) await this.writeNow()
  }

  getStream (): string { return this.disk.stream }
  getAccountingState (): AccountingState { return this.disk.accounting }
  getPackageUse (): PackageUse { return this.disk.packages }
  getHistoryState (): HistoryState { return this.disk.history }
  getSchedule (kind: PayloadKind): KindSchedule { return this.disk.schedules[kind] }
  getErasedAtMs (): number { return this.disk.erasedAtMs ?? 0 }

  /** In-memory only. Call checkpoint() to persist. */
  setAccountingState (accounting: AccountingState): void {
    this.disk = { ...this.disk, accounting }
  }

  /** In-memory only. Call checkpoint() to persist. */
  setPackageUse (packages: PackageUse): void {
    this.disk = { ...this.disk, packages }
  }

  /** In-memory only. Call checkpoint() to persist. */
  setHistoryState (history: HistoryState): void {
    this.disk = { ...this.disk, history }
  }

  /** In-memory only. Call checkpoint() to persist. */
  setSchedule (kind: PayloadKind, schedule: KindSchedule): void {
    this.disk = { ...this.disk, schedules: { ...this.disk.schedules, [kind]: schedule } }
  }

  /** Forgets everything counted and sent, keeping the stream: what "Delete my data" does on this computer. */
  async eraseMeasurements (erasedAtMs: number = this.getErasedAtMs()): Promise<void> {
    this.disk = { ...freshDisk(this.generateId), stream: this.disk.stream, ...(erasedAtMs > 0 ? { erasedAtMs } : {}) }
    await this.writeNow()
  }

  /** Persists everything together. The caller decides the cadence: this class has no timer of its own. */
  async checkpoint (): Promise<void> {
    await this.writeNow()
  }

  /** Writes queue behind one another: a send finishing and a checkpoint can both write, and two writes to one file at once leave it torn. */
  private writing: Promise<void> = Promise.resolve()

  private writeNow (): Promise<void> {
    const next = this.writing.then(async () => {
      try {
        await mkdir(dirname(this.filePath), { recursive: true })
        // Written beside and renamed over: a quit can end the process mid-write, and a torn file would be read back as a fresh one.
        const tmp = `${this.filePath}.${String(process.pid)}.tmp`
        await writeFile(tmp, serializeTelemetryFile(this.disk), 'utf8')
        await rename(tmp, this.filePath)
      } catch (error) {
        // Loud, never silent, as bookmarks.ts: losing a write costs at most one checkpoint interval of activeSec.
        console.error('[orivon] failed to persist telemetry state:', error)
      }
    })
    this.writing = next
    return next
  }
}
