// What an end-to-end spec uses to drive the Web3sites section of Settings (orivon://settings/apps): a site's row is
// found by the text it shows, opened onto its panel, and handed back so the spec reads or moves what the panel holds.
import type { Locator, Page } from 'playwright'

/**
 * The row of the site whose name or address contains `text`, open. The panel (`.w3s-panel`) holds its permission
 * switches (`.perm`), its tunnel choice (`.app-route select`) and its stored and kept lines. A row already open is
 * left open, so calling this twice for one site does not close it.
 */
export async function openWeb3site (page: Page, text: string): Promise<Locator> {
  const row = page.locator('li.w3s-site', { hasText: text })
  await row.first().waitFor()
  const toggle = row.first().locator('.w3s-toggle')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
  await row.first().locator('.w3s-panel').waitFor()
  return row.first()
}
