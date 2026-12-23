// The question a website asks under the address bar, as a spec reads and answers it.
import type { ElectronApplication, Page } from 'playwright'
import { popoverShown, waitFor } from './smoke-helpers.mjs'

const MARK = 'overlay=site-prompt'

export const sitePromptShown = async (app: ElectronApplication): Promise<boolean> => await popoverShown(app, MARK)

/** The newest question on screen. A closed overlay's page stays listed for a moment, so one that dies under the wait is skipped. */
export async function waitSitePrompt (app: ElectronApplication): Promise<Page> {
  let found: Page | undefined
  await waitFor(async () => {
    if (!(await sitePromptShown(app))) return false
    for (const candidate of app.windows().filter((w) => w.url().includes(MARK) && !w.isClosed()).reverse()) {
      try {
        await candidate.waitForSelector('.site-prompt .btn-row', { timeout: 2_000 })
        found = candidate
        return true
      } catch {
        // Closed under the wait.
      }
    }
    return false
  }, 15_000)
  if (found === undefined) throw new Error('no site question was shown')
  return found
}

/** Waits out the half second the buttons ignore presses, then presses one. */
export async function pressSitePrompt (page: Page, label: 'Allow' | 'Block'): Promise<void> {
  await page.waitForSelector('.site-prompt:not(.arming)')
  try { await page.click(`.btn-row .btn:text-is("${label}")`) } catch (error) { if (!/closed|destroyed/.test(String(error))) throw error }
}
