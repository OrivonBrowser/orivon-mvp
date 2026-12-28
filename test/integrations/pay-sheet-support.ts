// What the payment sheet's specs share: a fresh paying site, the page's ask for 25.00 USD, and the sheet's rows read back as text.
import type { ElectronApplication, Page } from 'playwright'
import { waitConfirm } from '../support/confirm-support.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { armButton, click, ETH_TO } from './pay-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import type { AppServer } from './use-support.js'

export interface Row {
  readonly number: string
  readonly text: string
  readonly broken: string
  readonly selected: boolean
  readonly steps: number
}

export const rowsOf = async (sheet: Page): Promise<Row[]> => await sheet.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('.cs-route')).map((item) => ({
  number: item.querySelector('.cs-route-num')?.textContent ?? '',
  text: ((item.querySelector('.cs-route-line') as HTMLElement | null)?.innerText ?? '').replace(/\s+/g, ' ').trim(),
  broken: (item.querySelector('.cs-route-broken')?.textContent ?? '').trim(),
  selected: item.hasAttribute('data-selected'),
  steps: Number(item.dataset['steps'] ?? '0')
})))

export const textOf = async (sheet: Page, selector: string): Promise<string> => await sheet.evaluate((css) => (document.querySelector(css)?.textContent ?? '').replace(/\s+/g, ' ').trim(), selector)

/** The sheet once it is drawn and past its guard, which a pick of a row or the rule starts over. */
export const settledSheet = async (sheet: Page): Promise<void> => { await sheet.waitForSelector('.cs[data-phase]:not(.arming)') }

/** A fresh site in its own tab, whose script the page owns: its own origin, so the answer about its right to ask never reaches another test. */
export async function newPaySite (app: ElectronApplication, chrome: Page, servers: AppServer[], id: string): Promise<{ site: AppServer, view: Page }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  return { site, view: await visit(app, chrome, `${site.origin}/`) }
}

/** The page asks to be paid, with what else `extra` adds to its request; the first time, the person allows the site to ask. */
export async function askPay (app: ElectronApplication, site: AppServer, view: Page, firstTime: boolean, extra: Record<string, unknown> = {}): Promise<Page> {
  await armButton(site, view, 1, { amount: { value: '25.00', unit: 'USD' }, accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }], reference: 'order-1042', ...extra })
  await click(view)
  if (firstTime) {
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Allow on this site')
  }
  const sheet = await waitConfirm(app)
  await settledSheet(sheet)
  return sheet
}

export const pickRow = async (sheet: Page, at: number): Promise<void> => {
  await sheet.locator('.cs-route').nth(at).locator('.cs-route-line').click()
  await sheet.waitForSelector(`.cs-route:nth-child(${String(at + 1)})[data-selected]`)
  await settledSheet(sheet)
}
