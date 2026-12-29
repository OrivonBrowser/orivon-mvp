// What the specs that open a `.eth` name loaded through its `content.http` record share: the setting that turns the HTTP row on, a name opened in
// a tab with the page's script served by its record server, and what the payment sheet of such a page shows of its files being unprotected.
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { DEFAULT_LOAD_ORDER, encodeLoadOrder, setMode } from '../../src/protocols/resolution/load-order.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import type { RecordServer } from '../web3/record-server-support.js'
import { registerBareSite } from './use-support.js'
import type { AppServer } from './use-support.js'

/** How long a page named by a record is given to load. */
const LOAD_TIMEOUT_MS = 60_000

/** A page that is only its title. */
export const named = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

/** Seeds a fresh profile with the HTTP row of the load order turned on, which a `content.http` record needs to be tried at all. */
export async function seedHttpRowOn (profile: string): Promise<void> {
  const order = encodeLoadOrder(setMode(DEFAULT_LOAD_ORDER, 'http', 'on'))
  await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.loadOrder': order } }))
}

/** A `.eth` name whose record server serves the script the page's calls run in, as an app server does for a loopback site. */
export async function openName (app: ElectronApplication, chrome: Page, name: string, title: string, record: RecordServer, checked = false): Promise<{ site: AppServer, view: Page }> {
  const origin = `https://${name}`
  await registerBareSite(app, origin, `pay-${name.replace('.eth', '')}`)
  await clickAddressBarRetrying(chrome, name)
  expect((await waitForTab(chrome, { title }, LOAD_TIMEOUT_MS)).ok).toBe(true)
  expect(await waitFor(() => findViewShowing(app, chrome, `${origin}/`) !== undefined)).toBe(true)
  const view = findViewShowing(app, chrome, `${origin}/`) as Page
  await view.waitForLoadState('load')
  // A checked tree serves only the files it names, so the script goes to the page through the one it names.
  const setAsPageScript = checked
    ? (js: string): void => { void view.evaluate((code: string) => { (window as unknown as { __orivonNext: string }).__orivonNext = code }, js) }
    : (js: string): void => { record.set('/__as-page-script.js', { body: js, type: 'text/javascript' }) }
  return { site: { origin, setAsPageScript, close: async () => {} }, view }
}

/** The text of the sheet's confirm button. */
export const buttonOf = async (sheet: Page): Promise<string> => ((await sheet.locator('.cs-confirm').textContent()) ?? '').trim()

/** What the sheet shows of the page's files being unchecked: the mark's word and colour, the line under it, and the risk word. */
export async function readMark (sheet: Page): Promise<{ marks: string[], colour: string, line: string, risk: string }> {
  return await sheet.evaluate(() => {
    const marks = Array.from(document.querySelectorAll<HTMLElement>('.cs-facts .web3-mark'))
    return {
      marks: marks.map((mark) => `${mark.dataset['mark'] ?? ''}:${mark.textContent ?? ''}`),
      colour: marks[0] === undefined ? '' : getComputedStyle(marks[0]).backgroundColor,
      line: (document.querySelector('.cs-unprotected-line')?.textContent ?? '').trim(),
      risk: (document.querySelector('.cs-risk')?.textContent ?? '').trim()
    }
  })
}
