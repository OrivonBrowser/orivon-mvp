// What the specs that need an Ethereum Crypto of a site share: the site that offers the fixture Crypto (`test/apps/integrations/eth-crypto-fixture/`), its install, the Replace that makes it the Crypto
// every Ethereum call of the browser goes through, and the reads of what its host was asked. The Crypto is installed beside the one the build carries, which stays installed and idle.
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { testEthCryptoSiteFiles } from '../apps/integrations/eth-crypto-fixture/site.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { seam } from './channel-support.js'

export const ETH_CRYPTO_SITE = 'ethcrypto.eth'
export const ETH_CRYPTO_ORIGIN = `https://${ETH_CRYPTO_SITE}`
export const ETH_CRYPTO_ROW = `${ETH_CRYPTO_ORIGIN}#eth`
export const ETH_CRYPTO_PRINCIPAL = `integration:${ETH_CRYPTO_ORIGIN}#eth`
export const ETH_CRYPTO_NAME = 'Test Ethereum'
/** What the sheet says of the Crypto that read a request, as an installed one: "Read by <name>, <level>"; "(as it names itself)" follows the name only when the name claims the browser's or another provider's name. */
export const ETH_CRYPTO_READ_BY = `Read by ${ETH_CRYPTO_NAME}`

/** What the host of the fixture Crypto says it was asked, and how it behaves. */
export interface EthCryptoState {
  readonly calls: { readonly addressFromKey: number, readonly prepare: number, readonly read: number, readonly finish: number }
  /** The name of each call `prepare` was handed, in order. */
  readonly prepared: readonly string[]
  /** The function of the node's handle each read of the chain used, in order. */
  readonly reads: readonly string[]
  readonly behaviour: Record<string, boolean>
}

/** The files of the site that offers the fixture Crypto, with its tree declared as a site's is. */
export async function ethCryptoSite (options: Parameters<typeof testEthCryptoSiteFiles>[0] = {}): Promise<Awaited<ReturnType<typeof withDeclaredTree>>> {
  return await withDeclaredTree(testEthCryptoSiteFiles(options))
}

/** What the host of the fixture Crypto was asked, as its own page reports it. */
export async function ethCryptoState (app: ElectronApplication): Promise<EthCryptoState> {
  const started = await seam<{ ok: boolean, reason?: string }>(app, 'start', ETH_CRYPTO_PRINCIPAL)
  if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
  return await seam(app, 'call', ETH_CRYPTO_PRINCIPAL, 'cryptoState')
}

/** Makes the fixture Crypto dishonest or unable to read (`wrongAddress`, `otherPath`, `extraField`, `noFacts`, `chips`), or honest again. */
export async function misbehaveEthCrypto (app: ElectronApplication, change: Record<string, boolean>): Promise<void> {
  await seam(app, 'start', ETH_CRYPTO_PRINCIPAL)
  await seam(app, 'call', ETH_CRYPTO_PRINCIPAL, 'cryptoBehaviour', change)
}

const CRYPTO_PAGE = '.type-title:text-is("Crypto")'

/**
 * Installs the fixture Crypto from its site (the rig was launched with `ethCrypto`) and makes it the Crypto that answers Ethereum, as a person does on Integrations > Crypto: Make default, then
 * Replace. It is done before any site is connected, so the browser has no address to keep. The Crypto the build carries stays installed and idle.
 */
export async function installEthCrypto (app: ElectronApplication, chrome: Page): Promise<void> {
  const installed = await seam<{ outcome: string }>(app, 'install', `${ETH_CRYPTO_ORIGIN}/`, ['eth'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const page = await openIntegrations(app, chrome, '/type/crypto')
  await page.waitForSelector(CRYPTO_PAGE)
  await page.reload()
  await page.waitForSelector(CRYPTO_PAGE)
  const tab = await activeTabId(chrome)
  try {
    // The Crypto is listed under the Ethereum code and, a second time, under its plan profile: the rows of the code itself are the ones that are made default.
    const row = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: /ETH_0_1$/ }) }).locator('.irow', { hasText: ETH_CRYPTO_NAME })
    await row.getByRole('button', { name: `Make ${ETH_CRYPTO_NAME} the default` }).click()
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row.locator('.default-badge').count()) === 1), 'the fixture Crypto was made the default').toBe(true)
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}
