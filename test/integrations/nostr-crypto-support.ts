// What the specs that need a Nostr Crypto of a site share: the site that offers the fixture Crypto (`test/apps/integrations/crypto-fixture/`), its install, the Replace that makes it the Crypto
// every Nostr call of the browser goes through, and the reads of what its host was asked. The Crypto is installed beside the one the build carries, which stays installed and idle.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { testCryptoSiteFiles } from '../apps/integrations/crypto-fixture/site.mjs'
import { readByLine } from '../support/confirm-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'

export const NOSTR_CRYPTO_SITE = 'nostrcrypto.eth'
export const NOSTR_CRYPTO_ORIGIN = `https://${NOSTR_CRYPTO_SITE}`
export const NOSTR_CRYPTO_ROW = `${NOSTR_CRYPTO_ORIGIN}#nostr`
export const NOSTR_CRYPTO_PRINCIPAL = `integration:${NOSTR_CRYPTO_ORIGIN}#nostr`
export const NOSTR_CRYPTO_NAME = 'Test Nostr'
/** The line of a sheet that names the fixture Crypto as the one that read the request: "Read by <name>, <level>". */
export const NOSTR_CRYPTO_READ_BY = readByLine(NOSTR_CRYPTO_NAME)

/** What the host of the fixture Crypto says it was asked, and how it behaves. */
export interface NostrCryptoState {
  readonly calls: { readonly addressFromKey: number, readonly prepare: number, readonly read: number, readonly finish: number }
  readonly behaviour: Record<string, boolean>
}

/** The files of the site that offers the fixture Crypto, with its tree declared as a site's is. */
export async function nostrCryptoSite (options: Parameters<typeof testCryptoSiteFiles>[0] = {}): Promise<Awaited<ReturnType<typeof withDeclaredTree>>> {
  return await withDeclaredTree(testCryptoSiteFiles(options))
}

/** What the host of the fixture Crypto was asked, as its own page reports it. */
export async function nostrCryptoState (app: ElectronApplication): Promise<NostrCryptoState> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', NOSTR_CRYPTO_PRINCIPAL)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', NOSTR_CRYPTO_PRINCIPAL, 'cryptoState')
}

/** Makes the fixture Crypto dishonest or unable to read (`wrongAddress`, `otherPath`, `extraField`, `noFacts`, `chips`), or honest again. */
export async function misbehaveNostrCrypto (app: ElectronApplication, change: Record<string, boolean>): Promise<void> {
  await seam(app, 'start', NOSTR_CRYPTO_PRINCIPAL)
  await seam(app, 'call', NOSTR_CRYPTO_PRINCIPAL, 'cryptoBehaviour', change)
}

const CRYPTO_PAGE = '.type-title:text-is("Crypto")'

/**
 * Installs the fixture Crypto from its site (the rig was launched with `nostrCrypto`) and makes it the Crypto that answers Nostr, as a person does on Integrations > Crypto: Make default, then
 * Replace. It is done before any site is connected, so the browser has no key to keep. The Crypto the build carries stays installed and idle.
 */
export async function installNostrCrypto (app: ElectronApplication, chrome: Page): Promise<void> {
  const installed = await seam<{ outcome: string }>(app, 'install', `${NOSTR_CRYPTO_ORIGIN}/`, ['nostr'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const page = await openIntegrations(app, chrome, '/type/crypto')
  await page.waitForSelector(CRYPTO_PAGE)
  await page.reload()
  await page.waitForSelector(CRYPTO_PAGE)
  const tab = await activeTabId(chrome)
  try {
    const row = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: /NOSTR_0_1$/ }) }).locator('.irow', { hasText: NOSTR_CRYPTO_NAME })
    await row.getByRole('button', { name: `Make ${NOSTR_CRYPTO_NAME} the default` }).click()
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row.locator('.default-badge').count()) === 1), 'the fixture Crypto was made the default').toBe(true)
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}
