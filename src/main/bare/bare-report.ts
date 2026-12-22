// What `orivon://report` says of the Bare workers: which are running, the runtime's pin state, the allow-list's state and the
// last refusals with the gate that made each. A page's address is never in it: a worker is named by its publisher's key (public,
// on the list) or as a page on this computer. Electron-free; `bare-subsystem.ts` registers where the facts are read from.
import type { BareWorkerConsentStatus } from '../consent/bare-worker-consent.js'
import type { RefusalRecord, RunningWorker } from './worker-host.js'

export interface RuntimePin {
  /** `ok`, or why the pinned runtime cannot be started. */
  readonly state: string
  readonly version: string | null
  readonly detail: string
}

export interface AllowListState {
  readonly state: string
  readonly readAt: number | null
  readonly keys: number
  readonly lastError: string | null
}

/** The broker's worker handles: open ones, and those whose process has gone while the page has not drained its streams. */
export interface HandleCounts {
  readonly held: number
  readonly exitedAwaitingPage: number
}

export interface BareReportSources {
  readonly running: readonly RunningWorker[]
  readonly handles: HandleCounts
  readonly refusals: readonly RefusalRecord[]
  readonly runtime: RuntimePin
  readonly allowList: AllowListState
  /** What the consent holds; undefined when it says nothing of itself. */
  readonly consent: BareWorkerConsentStatus | undefined
}

export interface BareWorkersReading {
  /** `not-started` before the subsystem has run, or where it failed to start. */
  readonly state: 'running' | 'not-started'
  readonly workers: ReadonlyArray<{ readonly kind: 'listed' | 'loopback', readonly key: string | null, readonly entry: string, readonly pid: number | null, readonly startedAt: string }>
  readonly runtime: RuntimePin
  readonly allowList: { readonly state: string, readonly readAt: string | null, readonly keys: number, readonly lastError: string | null }
  readonly handles: HandleCounts
  /** `off` names each listed app the person turned off by its publisher's key; pages on this computer are counted, never named. */
  readonly consent: { readonly off: readonly string[], readonly offError: string | null, readonly sessionGrants: number, readonly asking: number }
  readonly refusals: ReadonlyArray<{ readonly at: string, readonly kind: 'listed' | 'loopback' | 'other', readonly gate: string, readonly code: string }>
}

/** The most of each list a report holds. */
export const REPORTED_WORKERS = 16
const LINE_CHARS = 160

/** `text` as one short printable-ASCII line: what an app named, or a program printed, may not be trusted to be. */
const oneLine = (text: string): string => text.replace(/[^\x20-\x7e]/g, '?').slice(0, LINE_CHARS)

const iso = (at: number): string => new Date(at).toISOString()

const NO_CONSENT: BareWorkersReading['consent'] = { off: [], offError: null, sessionGrants: 0, asking: 0 }

/** The publisher's key an app's origin is labelled with. */
const keyOfOrigin = (origin: string): string => oneLine(origin.replace(/^https:\/\//, '').split('.')[0] ?? '')

function consentReading (status: BareWorkerConsentStatus | undefined): BareWorkersReading['consent'] {
  if (status === undefined) return NO_CONSENT
  return { off: status.off.slice(0, REPORTED_WORKERS).map(keyOfOrigin), offError: status.offError === null ? null : oneLine(status.offError), sessionGrants: status.sessionGrants.length, asking: status.asking.length }
}

const NOT_STARTED: BareWorkersReading = {
  state: 'not-started',
  workers: [],
  runtime: { state: 'unread', version: null, detail: 'the worker host has not started' },
  allowList: { state: 'unread', readAt: null, keys: 0, lastError: null },
  handles: { held: 0, exitedAwaitingPage: 0 },
  consent: NO_CONSENT,
  refusals: []
}

/** The report's block from what the host knows now; every field is picked by name and shaped. */
export function bareWorkersReading (sources: BareReportSources): BareWorkersReading {
  return {
    state: 'running',
    workers: sources.running.slice(0, REPORTED_WORKERS).map(({ kind, key, entry, pid, startedAt }) => ({ kind, key: key === null ? null : oneLine(key), entry: oneLine(entry), pid: pid ?? null, startedAt: iso(startedAt) })),
    runtime: { state: oneLine(sources.runtime.state), version: sources.runtime.version === null ? null : oneLine(sources.runtime.version), detail: oneLine(sources.runtime.detail) },
    allowList: { state: oneLine(sources.allowList.state), readAt: sources.allowList.readAt === null ? null : iso(sources.allowList.readAt), keys: sources.allowList.keys, lastError: sources.allowList.lastError === null ? null : oneLine(sources.allowList.lastError) },
    handles: { held: sources.handles.held, exitedAwaitingPage: sources.handles.exitedAwaitingPage },
    consent: consentReading(sources.consent),
    refusals: sources.refusals.slice(-REPORTED_WORKERS).map(({ at, kind, gate, code }) => ({ at: iso(at), kind, gate: oneLine(gate), code }))
  }
}

let read: (() => Promise<BareReportSources>) | undefined

/** `bare-subsystem.ts` registers where the report reads from, and removes it at quit. */
export function setBareReportSource (source: (() => Promise<BareReportSources>) | undefined): void {
  read = source
}

/** The block `orivon://report` carries: never throws, so a report that cannot read the runtime is still a report. */
export async function currentBareWorkers (): Promise<BareWorkersReading> {
  if (read === undefined) return NOT_STARTED
  try {
    return bareWorkersReading(await read())
  } catch (error) {
    return { ...NOT_STARTED, runtime: { state: 'unread', version: null, detail: oneLine(error instanceof Error ? error.message : String(error)) } }
  }
}
