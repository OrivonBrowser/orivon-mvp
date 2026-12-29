// Test builds only: what a run lends the package's pages that ask the node, the reader's and the node's own, through `orivonIntegration.testValue` (the browser hands it only to a host of a test build, and only the value given for this package's name):
// how long they wait on the node before they ask again for a block or a record the node could not give, so a suite that stands a node in for the real one reaches the second ask without waiting out the
// node's own memory of a failed lookup, how long after the node starts its answer about being reached counts, so a suite that stands a node in for the real one need not wait out the real node's search, and
// whether the node's page starts the stand-in as it starts the real node, so the work the page does once the node runs (its reach watch, the names kept put again) happens against the stand-in too.
// The value is a JSON object with `retryWaitMs` and `settleMs`, whole numbers of milliseconds, and `starts`, true; anything else is left out.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'

/** The name a test run gives this package's value under. */
export const TEST_VALUE_NAME = 'orivon.ipfs'

export interface IpfsTest {
  /** The wait before a block the node could not give is asked for again, in place of the node's own memory of an empty lookup. */
  readonly retryWaitMs?: number
  /** How long after the node starts its answer about being reached counts, in place of the node's own search time; 0 counts it at once. */
  readonly settleMs?: number
  /** The node this run reaches is a stand-in that is always up: the page counts it as started once it holds the node's port, and starts no component. */
  readonly starts?: true
}

/** The stand-ins the text names, or undefined for no text, text that is not a JSON object, and an object that names none. */
export function ipfsTestOf (text: string | undefined): IpfsTest | undefined {
  if (text === undefined || text.trim() === '') return undefined
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined
  const { retryWaitMs, settleMs, starts } = parsed as { retryWaitMs?: unknown, settleMs?: unknown, starts?: unknown }
  const retry = typeof retryWaitMs === 'number' && Number.isSafeInteger(retryWaitMs) && retryWaitMs > 0 ? { retryWaitMs } : {}
  const settle = typeof settleMs === 'number' && Number.isSafeInteger(settleMs) && settleMs >= 0 ? { settleMs } : {}
  const standIn = starts === true ? { starts: true as const } : {}
  return Object.keys({ ...retry, ...settle, ...standIn }).length === 0 ? undefined : { ...retry, ...settle, ...standIn }
}

/** The test value this run gave the package, when the browser is a test build that gave one. */
export function ipfsTestFrom (surface: OrivonIntegrationHost & { readonly testValue?: (name: string) => string | undefined }): IpfsTest | undefined {
  return ipfsTestOf(surface.testValue?.(TEST_VALUE_NAME))
}
