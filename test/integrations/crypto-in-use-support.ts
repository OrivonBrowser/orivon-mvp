// What a spec reads of the Crypto the browser has in use for a coin before the spec installs one: the page of Integrations > Crypto shows it, the row of the group of the coin
// that wears Default, so a spec names it by what the page says and never by a name of its own.
import type { ElectronApplication, Page } from 'playwright'
import { openIntegrations } from '../support/integrations-page-support.js'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'

const CRYPTO_PAGE = '.type-title:text-is("Crypto")'

/** A Crypto as the page lists it: its name and the host it comes from. An empty name is no Crypto in use. */
export interface CryptoInUse { readonly name: string, readonly host: string }

/** The group of the Crypto page that lists the Cryptos of `code`. */
export const cryptoGroup = (page: Page, code: string) => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: code }) })

/** The Crypto in use for `code` on the open Crypto page: the one row of its group that wears Default, an empty name when no row, or more than one, does. */
export async function inUseOn (page: Page, code: string): Promise<CryptoInUse> {
  const found = cryptoGroup(page, code).locator('.irow', { has: page.locator('.default-badge') })
  if (await found.count() !== 1) return { name: '', host: '' }
  return { name: ((await found.locator('.row-name').first().textContent()) ?? '').trim(), host: ((await found.locator('.row-origin').first().textContent()) ?? '').trim() }
}

/** The names of the Cryptos listed for `code` on the open Crypto page, in the order the page draws them. */
export async function cryptoNames (page: Page, code: string): Promise<string[]> {
  return (await cryptoGroup(page, code).locator('.irow .row-name').allTextContents()).map((name) => name.trim())
}

/** Opens the Crypto page drawn again from the registry, reads the Crypto in use for `code` and its host, and closes the tab it opened. */
export async function cryptoInUse (app: ElectronApplication, chrome: Page, code: string): Promise<CryptoInUse> {
  const page = await openIntegrations(app, chrome, '/type/crypto')
  await page.waitForSelector(CRYPTO_PAGE)
  await page.reload()
  await page.waitForSelector(CRYPTO_PAGE)
  const tab = await activeTabId(chrome)
  try {
    return await inUseOn(page, code)
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}
