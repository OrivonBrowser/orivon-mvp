// What the specs of a site's own integration that uses the person's Account share (the site of test/apps/integrations/onthefly-crypto/): the page of the
// site that is driven by posting it a message, what it settled on, the first visit, and the "Account (specific)" question as the person reads it.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { ONTHEFLY_CRYPTO_CODE } from '../apps/integrations/onthefly-crypto/site.mjs'
import { confirmGone, pressReject, waitConfirm } from '../support/confirm-support.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { answerQuestion, questionGone, readQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId } from '../support/web3site-data-support.js'
import { runsAsApp } from '../web3/app-update-support.js'
import { pageValue } from '../web3/first-visit-support.js'

const CODE = ONTHEFLY_CRYPTO_CODE

export interface PageState { handles: Array<{ code: string, functions: string[] } | null> | null, result: { value?: string, error?: string } | null, error: string | null }

export async function openSite (app: ElectronApplication, chrome: Page, url: string, options: { firstVisit?: boolean } = {}): Promise<{ tabId: string }> {
  await clickAddressBarRetrying(chrome, url)
  if (options.firstVisit === true) {
    await waitQuestion(app, 60_000)
    await answerQuestion(app, 'Grant all')
  }
  const ready = await waitFor(async () => (options.firstVisit !== true || await runsAsApp(app, url)) && await pageValue(app, url, 'typeof window.__state === "object"') === true, 90_000)
  expect(ready, `${url} opens and runs as an app`).toBe(true)
  return { tabId: await activeTabId(chrome) }
}

export async function post (app: ElectronApplication, url: string, message: Record<string, unknown>): Promise<void> {
  const ready = await waitFor(async () => await pageValue(app, url, 'typeof window.orivon === "object" && typeof window.__state === "object"') === true, 30_000)
  expect(ready, `the page at ${url} runs as an app`).toBe(true)
  await pageValue(app, url, `window.__state.handles = null; window.__state.result = null; window.__state.price = null; window.__state.error = null; window.postMessage(${JSON.stringify(message)}, '*'); 1`)
}

export async function stateAt (app: ElectronApplication, url: string): Promise<PageState | undefined> {
  const text = await pageValue(app, url, 'JSON.stringify(window.__state)')
  return typeof text === 'string' ? JSON.parse(text) as PageState : undefined
}

export async function settled (app: ElectronApplication, url: string, field: 'handles' | 'result', ms = 60_000): Promise<PageState | undefined> {
  let found: PageState | undefined
  await waitFor(async () => { found = await stateAt(app, url); return found !== undefined && (found[field] !== null || found.error !== null) }, ms)
  return found
}

export const hasSettled = (state: PageState | undefined, field: 'handles' | 'result'): boolean => state !== undefined && (state[field] !== null || state.error !== null)

/**
 * The page's `orivon.use` for the token code, with the person's Allow on this site when `allow` is true. A page that was replaced after the message
 * was posted never asks and never answers, so a message the page does not settle is posted again.
 */
export async function useCode (app: ElectronApplication, url: string, allow: boolean): Promise<PageState | undefined> {
  let asked = false
  for (let attempt = 0; attempt < 3 && !asked; attempt += 1) {
    await post(app, url, { op: 'use', codes: [CODE] })
    if (!allow) {
      const state = await settled(app, url, 'handles', 12_000)
      if (hasSettled(state, 'handles')) return state
      console.log(`[on-the-fly-account] no answer from ${url} after attempt ${String(attempt + 1)}: ${JSON.stringify(state)}`)
      continue
    }
    asked = await waitFor(async () => !(await questionGone(app)), 12_000)
    if (!asked) console.log(`[on-the-fly-account] no question for ${url} after attempt ${String(attempt + 1)}: ${JSON.stringify(await stateAt(app, url))}`)
  }
  expect(asked || !allow, `the page at ${url} asks to use the coin`).toBe(true)
  if (asked) {
    await waitQuestion(app, 30_000)
    await answerQuestion(app, 'Allow on this site')
  }
  return await settled(app, url, 'handles')
}

/** Closes whatever the person is asked, the way a Not now or a Reject does, so a step that failed leaves the next one a free panel. */
export async function clearPanels (app: ElectronApplication): Promise<void> {
  try {
    if (!(await questionGone(app))) await (await waitQuestion(app, 2_000)).locator('.q .btn-row .btn').first().click()
    if (!(await confirmGone(app))) await pressReject(await waitConfirm(app, true, 3_000))
  } catch {
    // Nothing is left to close, or the panel went by itself.
  }
}

export const callCode = async (app: ElectronApplication, url: string, fn: string, args: readonly unknown[] = []): Promise<void> => { await post(app, url, { op: 'call', code: CODE, fn, args }) }

/** The "Account (specific)" question as the person reads it, and the text of its row. */
export async function readAsk (app: ElectronApplication): Promise<{ said: Awaited<ReturnType<typeof readQuestion>>, row: string }> {
  const panel = await waitQuestion(app, 60_000)
  await panel.waitForSelector('.q:not(.arming)')
  const said = await readQuestion(panel)
  const row = (await panel.locator('.q .q-choice').first().innerText()).replace(/\s+/g, ' ')
  return { said, row }
}
