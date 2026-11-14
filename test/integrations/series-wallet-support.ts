// What the specs of a series in the wallet popover share: a site holding the `series` group of ETH_0_1, the call that asks for a series and answers its sheet, the popover opened on
// its page of series, and the rows read off it as plain data.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { confirmGone, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import type { ConfirmText } from '../support/confirm-support.js'
import { popoverShown, waitFor } from '../support/smoke-helpers.mjs'
import { openSite, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'

export { WALLET_ADDRESS } from './ethfs-support.js'

const CODE = 'ETH_0_1'
const GROUPS: readonly string[] = ['series']
const PART = '/wallet-popover/'

export const PAYEE = '0x3333333333333333333333333333333333333333'
export const CONTRACT = '0x7777777777777777777777777777777777777777'
/** The data of a call of `deposit(uint256)` with 1, to a contract no reader of the wallet's own claims. */
export const DEPOSIT = `0xb6b55f25${'00'.repeat(31)}01`

export interface SeriesSite {
  readonly server: AppServer
  readonly view: Page
}

export interface Step {
  readonly to: string
  readonly value?: string
  readonly data?: { readonly $hex: string }
  readonly gas: number
  readonly label?: string
}

export const transfer = (extra: Partial<Step> = {}): Step => ({ to: PAYEE, value: '0x16345785d8a0000', gas: 21_000, ...extra })
export const deposit = (extra: Partial<Step> = {}): Step => ({ to: CONTRACT, data: { $hex: DEPOSIT.slice(2) }, gas: 100_000, ...extra })

/** A fresh site holding the `series` group, on a loopback origin of its own. The caller closes `server` when the spec ends. */
export async function seriesSite (app: ElectronApplication, chrome: Page, id: string): Promise<SeriesSite> {
  const opened = await openSite(app, chrome, id, [{ code: CODE, groups: GROUPS }])
  return { server: opened.site, view: opened.view }
}

export interface Progress {
  readonly id: string
  readonly state: string
  readonly steps: ReadonlyArray<{ readonly state: string, readonly reason: string | null }>
}

/** The call's outcome as the page saw it: the progress, or the code of the error. */
async function call (site: SeriesSite, fn: string, args: readonly unknown[]): Promise<{ readonly ok: true, readonly value: unknown } | { readonly ok: false, readonly code: string }> {
  const run = await runCode(site.server, site.view, CODE, [{ fn, args }], { groups: GROUPS })
  return run.steps[0] as { ok: true, value: unknown } | { ok: false, code: string }
}

export interface Sent {
  readonly progress: Progress
  readonly sheet: ConfirmText
}

/** Asks for a series on the site's tab, reads its one sheet, presses Send all and returns what the page was answered. */
export async function sendSeries (app: ElectronApplication, site: SeriesSite, steps: readonly Step[], extra: Record<string, unknown> = {}): Promise<Sent> {
  const pending = call(site, 'sendSeries', [{ chainId: 1, steps, ...extra }])
  const sheet = await waitConfirm(app)
  const read = await readConfirm(sheet)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  const answered = await pending
  if (!answered.ok) throw new Error(`sendSeries was refused: ${answered.code}`)
  return { progress: answered.value as Progress, sheet: read }
}

export async function seriesStatus (site: SeriesSite, id: string): Promise<Progress | null> {
  const answered = await call(site, 'seriesStatus', [id])
  if (!answered.ok) throw new Error(`seriesStatus was refused: ${answered.code}`)
  return answered.value as Progress | null
}

export const popoverOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/renderer/wallet-popover/index.html') && !w.isClosed())

/** Opens the wallet popover under the toolbar's button and returns its page. */
export async function openWalletPopover (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.locator('#identity').click()
  expect(await waitFor(async () => await popoverShown(app, PART))).toBe(true)
  return popoverOf(app) as Page
}

/** Presses the popover's line that leads to the series, and waits for the page. */
export async function openSeriesPage (popover: Page): Promise<void> {
  await popover.locator('[data-key="series"]').waitFor({ timeout: 30_000 })
  await popover.locator('[data-key="series"]').click()
  await popover.locator('[data-key="series-back"]').waitFor({ timeout: 10_000 })
}

export interface Row {
  readonly status: string
  readonly site: string
  readonly now: string
  readonly then: string
  readonly stop: boolean
}

/** The rows of the series page as drawn, newest or going first. */
export async function seriesRows (popover: Page): Promise<Row[]> {
  return await popover.locator('.series-row').evaluateAll((rows) => rows.map((row) => ({
    status: (row as HTMLElement).dataset['status'] ?? '',
    site: row.querySelector('.series-site')?.textContent ?? '',
    now: row.querySelector('.series-now')?.textContent ?? '',
    then: row.querySelector('.series-then')?.textContent ?? '',
    stop: row.querySelector('[data-key^="stop-series-"]') !== null
  })))
}

/** Waits for the rows to satisfy `holds`, as the page draws them without being asked again; returns the rows. */
export async function untilRows (popover: Page, label: string, holds: (rows: readonly Row[]) => boolean, timeoutMs = 30_000): Promise<Row[]> {
  let last: Row[] = []
  const ok = await waitFor(async () => {
    last = await seriesRows(popover).catch(() => [])
    return holds(last)
  }, timeoutMs)
  expect(ok, `${label}: the rows read ${JSON.stringify(last)}`).toBe(true)
  return last
}
