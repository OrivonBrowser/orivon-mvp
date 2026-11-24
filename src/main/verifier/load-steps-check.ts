// The shape check of the one message the verifier host posts for every load: `load-progress`, the steps a load has taken. It is checked
// whole and against every limit `LoadProgress` keeps its steps to, so a host that sends more than a person can be shown is dropped, never trimmed.

import { LOAD_STAGES, MAX_LOAD_STEPS, MAX_STEP_BY, MAX_STEP_DETAIL, MAX_STEP_LABEL } from '../../protocols/resolution/progress.js'
import type { LoadSteps, PageFiles } from '../../protocols/resolution/progress.js'
import { MAX_ADDRESS_NAME } from '../../protocols/address.js'
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { MAX_LOAD_PARTITION } from '../../protocols/verifier-host/load-notices-protocol.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'

const STEP_KEYS: ReadonlySet<string> = new Set(['stage', 'by', 'label', 'state', 'detail', 'fraction', 'startedMs', 'endedMs', 'limitMs'])
const STEPS_KEYS: ReadonlySet<string> = new Set(['startedAt', 'steps', 'folded', 'ended', 'files'])
const FILES_KEYS: ReadonlySet<string> = new Set(['asked', 'served', 'failed', 'cancelled', 'bytes', 'waiting', 'lastEndedMs'])
const MESSAGE_KEYS: ReadonlySet<string> = new Set(['type', 'host', 'partition', 'route', 'steps'])
/** How a load's fetches leave: direct, or through one of the tunnels. */
export const LOAD_ROUTES: ReadonlySet<unknown> = new Set<FetchRoute>(['direct', 'nym', 'socks5', 'integration'])
const RUNNING_STATES: ReadonlySet<unknown> = new Set(['running', 'asking'])
const ENDED_STATES: ReadonlySet<unknown> = new Set(['done', 'failed', 'skipped'])
/** The host of a request as the verifier host reads it (every printable character but the colon of a port), at the longest an address's name is. */
const HOST = new RegExp(`^[\\x21-\\x39\\x3b-\\x7e]{1,${String(MAX_ADDRESS_NAME)}}$`)
/** The page a load is for, as an origin: what the shell names a request's top-level page. */
const PARTITION = /^[a-z][a-z0-9+.-]*:\/\/[\x21-\x7e]{1,253}$/
/** Control, format and unpaired surrogate characters: text a person is shown carries none. */
const UNSHOWABLE = /[\p{Cc}\p{Cf}\p{Cs}]/u

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null
const hasOnly = (value: Record<string, unknown>, keys: ReadonlySet<string>): boolean => Object.keys(value).every((key) => keys.has(key))
/** A list that holds its items and nothing else: structured cloning carries a property parked on an array, and a hole is not an item. */
const isPlainList = (value: unknown): value is unknown[] => Array.isArray(value) && Object.keys(value).length === value.length
const isLine = (value: unknown, max: number): boolean => typeof value === 'string' && value.length > 0 && value.length <= max && !UNSHOWABLE.test(value)
const isDuration = (value: unknown): boolean => typeof value === 'number' && Number.isFinite(value) && value >= 0
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** One step as `LoadProgress` lists it: the text within its limits, an end time only on a step that ended and never before it started, a fraction from 0 to 1. */
function isStep (step: unknown): step is Record<string, unknown> {
  if (!isRecord(step) || !hasOnly(step, STEP_KEYS)) return false
  const { state, endedMs, fraction } = step
  return LOAD_STAGES.includes(step['stage'] as never) && isLine(step['by'], MAX_STEP_BY) && isLine(step['label'], MAX_STEP_LABEL) &&
    (RUNNING_STATES.has(state) ? endedMs === undefined : ENDED_STATES.has(state) && isDuration(endedMs) && (endedMs as number) >= (step['startedMs'] as number)) &&
    (step['detail'] === undefined || isLine(step['detail'], MAX_STEP_DETAIL)) &&
    (fraction === undefined || (typeof fraction === 'number' && fraction >= 0 && fraction <= 1)) &&
    isDuration(step['startedMs']) && (step['limitMs'] === undefined || isDuration(step['limitMs']))
}

/** The files a page asked for after its document: counts (a file is served, failed or cancelled once, so the three never exceed what was asked), and the path of the latest one still being sent. */
function isPageFiles (value: unknown): boolean {
  if (!isRecord(value) || !hasOnly(value, FILES_KEYS)) return false
  const { asked, served, failed, cancelled, bytes, waiting, lastEndedMs } = value
  return isCount(asked) && isCount(served) && isCount(failed) && (cancelled === undefined || isCount(cancelled)) && isCount(bytes) && asked > 0 && served + failed + (cancelled ?? 0) <= asked &&
    (waiting === undefined || isLine(waiting, MAX_STEP_LABEL)) && (lastEndedMs === undefined || isDuration(lastEndedMs))
}

/** The steps of a load: at most `MAX_LOAD_STEPS`, each valid, the stages in the order they are listed, and none still running once the load ended (the core settles them). */
function isLoadSteps (value: unknown): boolean {
  if (!isRecord(value) || !hasOnly(value, STEPS_KEYS)) return false
  const { steps, folded, ended } = value
  if (!isDuration(value['startedAt']) || !isPlainList(steps) || steps.length > MAX_LOAD_STEPS) return false
  if (folded !== undefined && !(typeof folded === 'number' && Number.isSafeInteger(folded) && folded >= 0)) return false
  if (ended !== undefined && ended !== 'loaded' && ended !== 'failed') return false
  if (value['files'] !== undefined && !isPageFiles(value['files'])) return false
  let rank = 0
  for (const step of steps) {
    if (!isStep(step)) return false
    const at = LOAD_STAGES.indexOf(step['stage'] as never)
    if (at < rank || (ended !== undefined && step['state'] === 'running')) return false
    rank = at
  }
  return true
}

/** Whether `message` is a `load-progress` for a host the verifier serves, in the space of a page's origin, over a route the host knows, with steps `isLoadSteps` accepts. */
export function isLoadProgress (message: Record<string, unknown>): boolean {
  const { host, partition } = message
  return hasOnly(message, MESSAGE_KEYS) && typeof host === 'string' && HOST.test(host) && host === host.toLowerCase() && BUILTIN_ADDRESSES.servedName(host) !== undefined &&
    typeof partition === 'string' && partition.length <= MAX_LOAD_PARTITION && PARTITION.test(partition) && LOAD_ROUTES.has(message['route']) && isLoadSteps(message['steps'])
}

/**
 * The steps of a `load-progress` that `isLoadProgress` accepted, rebuilt from their fields alone. What main keeps and tells is this copy, never the
 * object the host's message was cloned into: nothing a host parked on it beside the fields can outlive the message.
 */
export function copyOfLoadSteps (steps: LoadSteps): LoadSteps {
  return {
    startedAt: steps.startedAt,
    steps: steps.steps.map((step) => ({
      stage: step.stage,
      by: step.by,
      label: step.label,
      state: step.state,
      ...(step.detail !== undefined && { detail: step.detail }),
      ...(step.fraction !== undefined && { fraction: step.fraction }),
      startedMs: step.startedMs,
      ...(step.endedMs !== undefined && { endedMs: step.endedMs }),
      ...(step.limitMs !== undefined && { limitMs: step.limitMs })
    })),
    ...(steps.folded !== undefined && { folded: steps.folded }),
    ...(steps.ended !== undefined && { ended: steps.ended }),
    ...(steps.files !== undefined && { files: copyOfFiles(steps.files) })
  }
}

function copyOfFiles (files: PageFiles): PageFiles {
  return {
    asked: files.asked,
    served: files.served,
    failed: files.failed,
    ...(files.cancelled !== undefined && { cancelled: files.cancelled }),
    bytes: files.bytes,
    ...(files.waiting !== undefined && { waiting: files.waiting }),
    ...(files.lastEndedMs !== undefined && { lastEndedMs: files.lastEndedMs })
  }
}
