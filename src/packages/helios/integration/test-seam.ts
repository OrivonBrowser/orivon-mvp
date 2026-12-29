// Test builds only: what a run lends the page through `orivonIntegration.testValue` (the browser hands it only to a host of a test build, and only the value given for this package's name): the beacon
// servers Ethereum's client asks for a fresh checkpoint in place of Orivon's, and how old the release's own checkpoint is taken to be, so a suite reaches the state of an old release at any date. The value
// is a JSON object of `beaconApis`, `checkpointRootApis`, `executionRpcs` and `lightBeacons` (loopback origins), `shippedCheckpointAgeDays`, `shippedCheckpointRoot`, `clockOffsetMs` and `gnosisClockMs`; anything else, and any origin that is not on this computer, is left out.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'
import type { CheckpointReading } from './checkpoints.js'
import { BLOCK_ROOT_PATTERN } from './light-client/protocol.js'

/** The name a test run gives this package's value under. */
export const TEST_VALUE_NAME = 'orivon.helios'

/** What the page offers a test of the checkpoint it would start from: a global function of the page, called through the host seam. */
export const READING_GLOBAL = 'orivonHeliosCheckpoint'

/** What the page offers a test that must read why a Gnosis Chain read was refused, which a page is never told: a global function of the page, called through the host seam. */
export const READ_GLOBAL = 'orivonHeliosRead'

export interface HeliosTest {
  readonly beaconApis?: readonly string[]
  readonly shippedAgeDays?: number
  /** Loopback origins standing in for the servers that give a block root only, asked beside `beaconApis`. */
  readonly rootApis?: readonly string[]
  /** Loopback origins Ethereum's light client asks in place of Orivon's: its execution servers, and its beacon servers, the first and then the fallbacks. Both or neither. */
  readonly lightClient?: { readonly executionRpcs: readonly string[], readonly logRpcs: readonly string[], readonly consensusRpc: string, readonly consensusFallbackRpcs: readonly string[] }
  /** The block root the release's checkpoint is taken to be, for a light client started on recorded answers. */
  readonly shippedRoot?: string
  /** How far off this computer's clock is made to be, for the light client's page. */
  readonly clockOffsetMs?: number
  /** The instant, in ms, Gnosis Chain's client reads as the time, so answers recorded from the chain at that instant are replayed for as long as they are checked. */
  readonly gnosisClockMs?: number
}

const LOOPBACK_ORIGIN = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/

/** The stand-ins the text names, or undefined for no text, text that is not a JSON object, and an object that names none. */
export function heliosTestOf (text: string | undefined): HeliosTest | undefined {
  if (text === undefined || text.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const { beaconApis, checkpointRootApis, clockOffsetMs, shippedCheckpointAgeDays, gnosisClockMs, executionRpcs, lightBeacons, shippedCheckpointRoot } = parsed as Readonly<Record<string, unknown>>
  const loopback = (list: unknown): string[] => Array.isArray(list) ? list.filter((origin): origin is string => typeof origin === 'string' && LOOPBACK_ORIGIN.test(origin)) : []
  const servers = loopback(beaconApis)
  const roots = loopback(checkpointRootApis)
  const offset = typeof clockOffsetMs === 'number' && Number.isInteger(clockOffsetMs) && clockOffsetMs !== 0 ? clockOffsetMs : undefined
  const days = typeof shippedCheckpointAgeDays === 'number' && Number.isFinite(shippedCheckpointAgeDays) && shippedCheckpointAgeDays >= 0 ? shippedCheckpointAgeDays : undefined
  const clock = typeof gnosisClockMs === 'number' && Number.isInteger(gnosisClockMs) && gnosisClockMs > 0 ? gnosisClockMs : undefined
  const rpcs = loopback(executionRpcs)
  const [consensusRpc, ...consensusFallbackRpcs] = loopback(lightBeacons)
  const lightClient = rpcs.length === 0 || consensusRpc === undefined ? undefined : { executionRpcs: rpcs, logRpcs: [], consensusRpc, consensusFallbackRpcs }
  const root = typeof shippedCheckpointRoot === 'string' && BLOCK_ROOT_PATTERN.test(shippedCheckpointRoot) ? shippedCheckpointRoot : undefined
  if (lightClient === undefined && root === undefined && servers.length === 0 && roots.length === 0 && offset === undefined && days === undefined && clock === undefined) return undefined
  return { ...(lightClient === undefined ? {} : { lightClient }), ...(root === undefined ? {} : { shippedRoot: root }), ...(servers.length === 0 ? {} : { beaconApis: servers }), ...(roots.length === 0 ? {} : { rootApis: roots }), ...(offset === undefined ? {} : { clockOffsetMs: offset }), ...(days === undefined ? {} : { shippedAgeDays: days }), ...(clock === undefined ? {} : { gnosisClockMs: clock }) }
}

/** The test value this run gave the package, when the browser is a test build that gave one. */
export function heliosTestFrom (surface: OrivonIntegrationHost & { readonly testValue?: (name: string) => string | undefined }): HeliosTest | undefined {
  return heliosTestOf(surface.testValue?.(TEST_VALUE_NAME))
}

/** Sets the page's clock off by `clockOffsetMs`, as a computer with a wrong system clock would have it. Call before anything wraps `Date.now`. */
export function offsetClock (test: HeliosTest | undefined): void {
  const offset = test?.clockOffsetMs
  if (offset === undefined) return
  const real = Date.now
  Date.now = () => real.call(Date) + offset
}

/** Puts the reading where a test can call it, and nowhere else: a page that was given no test value has no such function. */
export function offerReading (target: object, test: HeliosTest | undefined, read: () => CheckpointReading): void {
  if (test === undefined) return
  Reflect.defineProperty(target, READING_GLOBAL, { value: read, configurable: true, enumerable: false })
}

/** One read of Gnosis Chain as the router would ask it of the page's client, answered as the page's source answers it: the value, or the failure and the client's own reason. */
export type RawRead = (request: { readonly method: string, readonly params: readonly unknown[] }) => Promise<unknown>

/** Puts the raw read where a test can call it, and nowhere else: a page that was given no test value has no such function. */
export function offerRead (target: object, test: HeliosTest | undefined, read: RawRead): void {
  if (test === undefined) return
  Reflect.defineProperty(target, READ_GLOBAL, { value: read, configurable: true, enumerable: false })
}
