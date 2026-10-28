// Opening the site info popover on its Loaded from block, shared by the specs that read it.

import type { ElectronApplication, Page } from 'playwright'
import { popoverShown, waitFor } from './smoke-helpers.mjs'

export const findSiteInfo = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))

/** The site info popover on its main page with the Loaded from block drawn; a popover the shell closes as the page settles is opened again. */
export async function openLoadedFrom (app: ElectronApplication, chrome: Page): Promise<Page> {
  for (let attempt = 0; ; attempt++) {
    try {
      await chrome.waitForTimeout(600)
      await chrome.click('#web3-score-btn')
      if (!await waitFor(async () => await popoverShown(app, '/site-info/'), 8_000)) throw new Error('the site info popover did not open')
      const popup = findSiteInfo(app) as Page
      await popup.locator('#web3-page .back-row').click({ timeout: 8_000 })
      await popup.locator('#loaded-from').waitFor({ timeout: 15_000 })
      return popup
    } catch (error) {
      if (attempt >= 3) throw error
      await waitFor(async () => !(await popoverShown(app, '/site-info/')), 3_000)
    }
  }
}
