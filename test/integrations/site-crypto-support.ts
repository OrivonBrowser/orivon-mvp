// What the supports of the fixture Cryptos share (`eth-crypto-support.ts`, `btc-crypto-support.ts`, `nostr-crypto-support.ts`): the install of a Crypto from its site and the Replace that makes it
// the Crypto every call of its code goes through, and the reads and switches of its host. Each support names its own site, principal and code and calls these.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { seam } from './channel-support.js'

/** The Crypto of a site, as the install and its page name it: the site's origin, the id its manifest gives the Crypto, the name it shows, and the code it answers (`ETH_0_1`). */
export interface SiteCrypto {
  readonly origin: string
  readonly id: string
  readonly name: string
  readonly code: string
}

const CRYPTO_PAGE = '.type-title:text-is("Crypto")'

/**
 * Installs `crypto` from its site and makes it the Crypto that answers its code, as a person does on Integrations > Crypto: Make default, then Replace. It is done before any site is
 * connected, so the browser has no key or address to keep. The Crypto the build carries stays installed and idle. A Crypto is listed under its code and, a second time, under its plan
 * profile: the rows of the code itself are the ones that are made default.
 */
export async function installSiteCrypto (app: ElectronApplication, chrome: Page, crypto: SiteCrypto): Promise<void> {
  const installed = await seam<{ outcome: string }>(app, 'install', `${crypto.origin}/`, [crypto.id])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const page = await openIntegrations(app, chrome, '/type/crypto')
  await page.waitForSelector(CRYPTO_PAGE)
  await page.reload()
  await page.waitForSelector(CRYPTO_PAGE)
  const tab = await activeTabId(chrome)
  try {
    const row = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: new RegExp(`${crypto.code}$`) }) }).locator('.irow', { hasText: crypto.name })
    await row.getByRole('button', { name: `Make ${crypto.name} the default` }).click()
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row.locator('.default-badge').count()) === 1), `${crypto.name} was made the default`).toBe(true)
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}

/** What the host of the Crypto at `principal` says it was asked, as its own page reports it. */
export async function siteCryptoState<State> (app: ElectronApplication, principal: string): Promise<State> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', principal)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam<State>(app, 'call', principal, 'cryptoState')
}

/** Makes the host of the Crypto at `principal` dishonest or unable to read (`wrongAddress`, `otherPath`, `extraField`, `noFacts`, `chips`), or honest again. */
export async function misbehaveSiteCrypto (app: ElectronApplication, principal: string, change: Record<string, boolean | number>): Promise<void> {
  await seam(app, 'start', principal)
  await seam(app, 'call', principal, 'cryptoBehaviour', change)
}
