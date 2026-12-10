// What the pinning page tells its package's main side for the bug report (`OFFER_REPORT`): whether a service is set, and how each of the page's own `setup` calls ended, by a closed word. One report holds
// the whole count of this load of the page, so a report that was lost is made up by the next, and it carries the stamp of the load, so the main side adds up the loads. Never an address, a token or a content id.
// Apart from `main/` because both read it, as `../publish-report.ts` is. Plain TypeScript for a Chromium page, and for plain vitest.
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { FAILURE_KINDS } from './pin-wire.js'
import type { PinningSetup, SetupOutcome } from './pinning-setup.js'

/** How a connect or a forget ended, in the words the report counts. */
export const SETUP_OUTCOMES: readonly SetupOutcome[] = ['kept', 'forgotten', 'bad-address', 'bad-token', 'bad-gateway', 'not-kept', ...FAILURE_KINDS]
/** Whether a service is set, as the page last said it; `unknown` before it has said. */
export const SERVICE_WORDS = ['set', 'none', 'unknown'] as const
export type PinningCounts = Readonly<Partial<Record<SetupOutcome, number>>>

const SET = 'pin.set'
const PAGE = 'pin.page'
/** The longest the page waits for the browser to take one report. */
export const REPORT_WAIT_MS = 2000

export interface PinningPart {
  readonly set: boolean
  readonly counts: PinningCounts
  /** The stamp of the load of the page that counted; undefined for a report with none. */
  readonly page: number | undefined
}

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** The stamp of this load of the page: the time it began, which no other load of the page shares. The main side only compares stamps. */
export const pageLoad = (): number => Math.round(performance.timeOrigin)

/** The report of whether a service is set and what the setup calls of this load counted. */
export function pinningReportOf (set: boolean, counts: PinningCounts, load: number): Record<string, string | number> {
  const report: Record<string, string | number> = { [SET]: set ? 1 : 0, [PAGE]: load }
  for (const outcome of SETUP_OUTCOMES) {
    const count = counts[outcome]
    if (whole(count)) report[`pin.${outcome}`] = count
  }
  return report
}

/** Whether a report is of the pinning page, whether or not its words are the closed ones. */
export const isPinningReport = (report: Readonly<Record<string, string | number | boolean>>): boolean => report[SET] !== undefined

/** What a report holds, or undefined when it is none of the pinning page's or its set word is not 0 or 1. */
export function partOfPinningReport (report: Readonly<Record<string, string | number | boolean>>): PinningPart | undefined {
  const set = report[SET]
  if (set !== 0 && set !== 1) return undefined
  const counts: Partial<Record<SetupOutcome, number>> = {}
  for (const outcome of SETUP_OUTCOMES) {
    const count = report[`pin.${outcome}`]
    if (whole(count)) counts[outcome] = count
  }
  const stamp = report[PAGE]
  return { set: set === 1, counts, page: whole(stamp) ? stamp : undefined }
}

/**
 * Tells the browser's side whether a service is set when the page starts, and again once `carried` has ended: taking in the connection an earlier version kept changes the answer, and a page that is not opened would
 * otherwise say `none` for the whole first run after the update. A carry that failed or never came leaves the answer as it was.
 */
export async function reportAround (setup: Pick<ReturnType<typeof reportingSetup>, 'start'>, carried: Promise<unknown>): Promise<void> {
  await setup.start().catch(() => undefined)
  await carried.catch(() => undefined)
  await setup.start().catch(() => undefined)
}

/**
 * `setup` told to the browser's side as it goes: whether a service is set, once the page knows, and each connect or forget by how it ended. A report that was not delivered is never a reason to fail the call it
 * was about.
 */
export function reportingSetup (setup: PinningSetup, post: (url: string, init: RequestInit) => Promise<unknown>, load: () => number = pageLoad): PinningSetup & { readonly start: () => Promise<void> } {
  const counts: Partial<Record<SetupOutcome, number>> = {}
  let set: boolean | undefined
  const tell = async (): Promise<void> => {
    if (set === undefined) return
    try {
      await post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: pinningReportOf(set, counts, load()) }), signal: AbortSignal.timeout(REPORT_WAIT_MS) })
    } catch {
      // The counts are for the report: nothing is failed for one that was not delivered.
    }
  }
  const learned = async (now: boolean): Promise<void> => {
    if (set === now) return
    set = now
    await tell()
  }
  const ended = async <T extends { readonly outcome: SetupOutcome, readonly ok: boolean }>(answer: T & { readonly view?: { readonly set: boolean } }): Promise<T> => {
    counts[answer.outcome] = (counts[answer.outcome] ?? 0) + 1
    if (answer.view !== undefined) set = answer.view.set
    await tell()
    return answer
  }
  return {
    view: async () => {
      const view = await setup.view()
      await learned(view.set)
      return view
    },
    connect: async (input, signal) => await ended(await setup.connect(input, signal)),
    forget: async () => await ended(await setup.forget()),
    start: async () => { await learned((await setup.view()).set) }
  }
}
