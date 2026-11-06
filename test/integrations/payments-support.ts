// What the end-to-end specs of the payments in progress share: the test build's hook that starts a payment over fake facilitators
// (src/main/payments/dev-fake-executor.ts), what it reads back, and a site in a tab of its own that is the one that pays.
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import type { DevPayments } from '../../src/main/payments/dev-fake-executor.js'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { confirmGone, pressConfirm, pressReject } from '../support/confirm-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { userDataOf, visitInNewTab } from '../support/web3site-data-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './code-support.js'

export const ANCHOR = 'orivon://wallet/activity'

/** The launch environment: the Account's test phrase, an Ethereum fixture chain, and a poll short enough for a leg to confirm in seconds. */
export const paymentsEnv = (rpcUrl: string, pollMs = 700): Record<string, string> => ({
  ORIVON_TEST_WALLET_MNEMONIC: PHRASE,
  ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
  ORIVON_TEST_ETH_RPC: rpcUrl,
  ORIVON_TEST_PAYMENTS_POLL_MS: String(pollMs)
})

export const begin = async (app: ElectronApplication, plan: Parameters<DevPayments['begin']>[0]): Promise<ReturnType<DevPayments['begin']>> =>
  await app.evaluate((_electron, request) => (globalThis as unknown as { __orivonDevPayments: DevPayments }).__orivonDevPayments.begin(request), plan)
export const view = async (app: ElectronApplication): Promise<ReturnType<DevPayments['view']>> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevPayments: DevPayments }).__orivonDevPayments.view())
export const problems = async (app: ElectronApplication): Promise<ReturnType<DevPayments['problems']>> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevPayments: DevPayments }).__orivonDevPayments.problems())
export const outcomes = async (app: ElectronApplication): Promise<DevPayments['outcomes']> =>
  await app.evaluate(() => [...(globalThis as unknown as { __orivonDevPayments: DevPayments }).__orivonDevPayments.outcomes])
export const takeRefundIndex = async (app: ElectronApplication): Promise<number> =>
  await app.evaluate(() => (globalThis as unknown as { __orivonDevPayments: DevPayments }).__orivonDevPayments.takeRefundIndex())
export const dismiss = async (app: ElectronApplication, id: string): Promise<boolean> =>
  await app.evaluate((_electron, which) => (globalThis as unknown as { __orivonDevPayments: DevPayments }).__orivonDevPayments.dismiss(which), id)

export const setAside = async (app: ElectronApplication, id: string): Promise<boolean> =>
  await app.evaluate((_electron, which) => (globalThis as unknown as { __orivonDevPayments: DevPayments }).__orivonDevPayments.setAside(which), id)

/** Whether a tab shows the wallet's activity page: the shell's pages are found by the address a person reads, not by the address the tab loads. */
export const anchorOpen = (app: ElectronApplication): boolean => app.windows().some((window) => !window.isClosed() && window.url() === ANCHOR)

/** Waits for the activity page to be loaded in a tab: a sheet that is asked on a tab being opened may be drawn a moment before its page. */
export const anchorLoaded = async (app: ElectronApplication): Promise<boolean> => await waitFor(() => anchorOpen(app), 15_000)

/** The count the wallet button carries while payments are in progress, or null. */
export const markOf = async (chrome: Page): Promise<string | null> => await chrome.locator('#identity').getAttribute('data-payments')

export async function stored (app: ElectronApplication): Promise<{ payments: Array<{ legs: Array<{ state: string, held?: { phase: string, signedHex: string } }> }> }> {
  return JSON.parse(await readFile(join(await userDataOf(app), 'payments', 'in-progress.json'), 'utf8')) as never
}

export const hostOf = (origin: string): string => origin.replace('http://', '')

/** A fresh site in a tab of its own, and the web contents id of that tab, which is what a payment names as the one that pays. The caller closes `site`. */
export async function payingTab (app: ElectronApplication, chrome: Page, id: string): Promise<{ site: AppServer, origin: string, tabId: string, sender: number }> {
  const site = await startAppServer()
  await registerBareSite(app, site.origin, id)
  const { tabId } = await visitInNewTab(app, chrome, `${site.origin}/`)
  const sender = await app.evaluate(({ webContents }, origin) => webContents.getAllWebContents().find((wc) => !wc.isDestroyed() && wc.getURL().startsWith(origin))?.id, site.origin)
  if (sender === undefined) throw new Error('the paying tab has no web contents')
  return { site, origin: site.origin, tabId, sender }
}

/** Answers the sheet that is up and waits for it to go. */
export async function answer (app: ElectronApplication, sheet: Page, how: 'confirm' | 'reject'): Promise<void> {
  if (how === 'confirm') await pressConfirm(sheet)
  else await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 30_000)).toBe(true)
}
