// Test builds only: what a run lends the package's pages that ask the node, the reader's and the node's own, through `orivonIntegration.testValue` (the browser hands it only to a host of a test build, and only the value given for this package's name):
// how long they wait on the node before they ask again for a block or a record the node could not give, so a suite that stands a node in for the real one reaches the second ask without waiting out the
// node's own memory of a failed lookup. The value is a JSON object with `retryWaitMs`, a whole number of milliseconds; anything else is left out.
import type { OrivonIntegrationHost } from '../../../contracts/index.js'

/** The name a test run gives this package's value under. */
export const TEST_VALUE_NAME = 'orivon.ipfs'

export interface IpfsTest {
  /** The wait before a block the node could not give is asked for again, in place of the node's own memory of an empty lookup. */
  readonly retryWaitMs?: number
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
  const { retryWaitMs } = parsed as { retryWaitMs?: unknown }
  return typeof retryWaitMs === 'number' && Number.isSafeInteger(retryWaitMs) && retryWaitMs > 0 ? { retryWaitMs } : undefined
}

/** The test value this run gave the package, when the browser is a test build that gave one. */
export function ipfsTestFrom (surface: OrivonIntegrationHost & { readonly testValue?: (name: string) => string | undefined }): IpfsTest | undefined {
  return ipfsTestOf(surface.testValue?.(TEST_VALUE_NAME))
}
