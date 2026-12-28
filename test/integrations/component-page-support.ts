// What the specs of the logic component's site share: the test build's hosting seam, and a page of the site asking for a function
// of a code through `orivon.use` by a message its entry script (test/apps/integrations/component-logic/site.mjs) listens for.
import type { ElectronApplication } from 'playwright'
import { waitFor } from '../support/smoke-helpers.mjs'
import { pageValue } from '../web3/first-visit-support.js'

/** Calls a method of the integration hosting seam, which only a test build carries; the lists of hosts leave out the packets' (`channel-support.ts` says how). */
export { seam } from './channel-support.js'

export interface PageAnswer { value?: unknown, error?: string, message?: string }

/**
 * Sends the page open at `pageUrl` the message that makes it call `fn` of `code`, and resolves with the value it got or the error
 * it was refused with; undefined when the page said nothing in `timeoutMs`.
 */
export async function askFromPage (app: ElectronApplication, pageUrl: string, code: string, fn: string, args: unknown[], timeoutMs = 30_000): Promise<PageAnswer | undefined> {
  await pageValue(app, pageUrl, `window.__call = undefined; window.postMessage({ call: ${JSON.stringify({ code, fn, args })} }, '*'); 1`)
  let outcome: unknown
  await waitFor(async () => { outcome = await pageValue(app, pageUrl, 'JSON.stringify(window.__call ?? null)'); return typeof outcome === 'string' && outcome !== 'null' }, timeoutMs)
  return typeof outcome === 'string' && outcome !== 'null' ? JSON.parse(outcome) as PageAnswer : undefined
}
