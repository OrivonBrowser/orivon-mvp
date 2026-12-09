// How a site is connected to the built-in wallet, from a real page in the real shell: the address the wallet gives it. A site that asks for an address of its own is given
// one of the Account's other addresses, and no two sites are given one; a choice made for one site in its site info moves that site only. When more than one list of addresses is
// on, the question offers them and the address comes from the list the person picked for that site, and Clear data and Delete forget the connection and the address chosen for the
// site, so the next connect is asked anew. The score provider is a loopback server; the pages are loopback origins in developer mode, whose served DDOC tree gives them an
// identifier the provider rates; the Account holds the published BIP-39 test phrase, so every address below is one a wallet vector knows.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-connect-addresses.test.ts
import { mnemonicToAccount } from 'viem/accounts'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { MAX_ADDRESSES } from '../../../wallet/address-groups.js'
import { shortAddress } from '../../../main/wallet/address-views.js'
import { appManifest, grantApp } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { questionGone } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { closeSiteTab, deleteButton, visitInNewTab } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { closeSiteInfo, openSiteInfo } from '../../../../test/integrations/use-support.js'
import { WALLET_ACCOUNT_NAME } from '../../../../test/integrations/wallet-package-support.js'
import { ETH_ADDRESS_0, LEVEL_2, LEVEL_4, launchConnectRig, openUsesPage, pickAddress, readWalletRow, sameAddress } from '../../../../test/integrations/wallet-connect-support.js'
import type { ConnectRig, Where } from '../../../../test/integrations/wallet-connect-support.js'

const LEGACY = 'https://wallet.orivon.eth#eth-legacy'

let rig: ConnectRig
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  rig = await launchConnectRig()
  app = rig.app
  chrome = rig.chrome
}, 120_000)

afterAll(async () => {
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const siteAt = async (id: string, hash: string, folder = false): Promise<Where> => await rig.siteAt(id, hash, folder)
const enter = async (where: Where): Promise<Where> => await rig.enter(where)
const allowAsked = async (site: Where, options: { own?: boolean, listAt?: number } = {}): ReturnType<ConnectRig['allowAsked']> => await rig.allowAsked(site, options)
const connectedAddress = async (site: Where): Promise<string | undefined> => await rig.connectedAddress(site)
const withUsesPage = async <T>(read: (popup: Page) => Promise<T>): Promise<T> => await rig.withUsesPage(read)
const clearSiteSettings = async (): Promise<void> => { await rig.clearSiteSettings() }

/** The addresses of the test phrase a site gets of its own on the MetaMask path: past the main addresses, which end at `MAX_ADDRESSES`. */
const OWN_ADDRESSES = [0, 1, 2, 3, 4, 5].map((n) => mnemonicToAccount(PHRASE, { addressIndex: MAX_ADDRESSES + n }).address.toLowerCase())

it('[app:eth-0-1-separate-address-per-site] gives a site the address of its own it asked for, and moves only that site when it changes', async () => {
  const shared = await siteAt('wallet-shared', LEVEL_2)
  expect(sameAddress((await allowAsked(shared)).address, ETH_ADDRESS_0)).toBe(true)

  const own = await siteAt('wallet-own', LEVEL_2)
  const asked = await allowAsked(own, { own: true })
  expect(OWN_ADDRESSES, 'a site that asked for an address of its own is given one of the Account\'s other addresses').toContain(asked.address?.toLowerCase())
  const otherOwn = await siteAt('wallet-other-own', LEVEL_2)
  const second = await allowAsked(otherOwn, { own: true })
  expect(second.address?.toLowerCase(), 'no two sites are given one address').not.toBe(asked.address?.toLowerCase())

  await enter(own)
  const shown = await withUsesPage(async (popup) => await readWalletRow(popup))
  expect(shown.full.toLowerCase()).toBe(asked.address?.toLowerCase())
  expect(shown.meta).toContain('Address of its own')

  // Back to the main address from the site info: this site moves, the others do not.
  await enter(own)
  const popup = await openSiteInfo(app, chrome)
  await openUsesPage(popup)
  await pickAddress(popup, 'address-mode', 'main')
  await closeSiteInfo(app, popup)
  await chrome.waitForTimeout(400)
  expect(sameAddress(await connectedAddress(own), ETH_ADDRESS_0)).toBe(true)
  expect(sameAddress(await connectedAddress(shared), ETH_ADDRESS_0)).toBe(true)
  expect((await connectedAddress(otherOwn))?.toLowerCase()).toBe(second.address?.toLowerCase())
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-address-list-per-site] takes the address from the list the person picked for that site only, and Clear data and Delete forget the choice', async () => {
  const picked = await siteAt('wallet-list', LEVEL_2)
  const first = await allowAsked(picked)
  expect(first.said.lists.length, 'more than one list is on, so the question offers them').toBeGreaterThan(1)
  expect(first.said.lists.filter((list) => list.on)).toHaveLength(1)
  expect(first.said.lists.some((list) => list.detail !== shortAddress(ETH_ADDRESS_0)), 'one of the lists gives another address').toBe(true)
  expect(sameAddress(first.address, ETH_ADDRESS_0)).toBe(true)

  const bystander = await siteAt('wallet-list-other', LEVEL_2)
  expect(sameAddress((await allowAsked(bystander)).address, ETH_ADDRESS_0)).toBe(true)

  // The person picks that list for the first site in its site info: its address moves to the one the page showed, the other site's does not.
  await enter(picked)
  const popup = await openSiteInfo(app, chrome)
  await openUsesPage(popup)
  await pickAddress(popup, 'address-list', LEGACY)
  const detail = (await popup.locator(`#address-list .radio-row[data-choice="${LEGACY}"] .radio-detail`).textContent())?.trim()
  await closeSiteInfo(app, popup)
  await chrome.waitForTimeout(400)
  const moved = await connectedAddress(picked)
  expect(sameAddress(moved, ETH_ADDRESS_0)).toBe(false)
  expect(shortAddress(moved ?? '')).toBe(detail)
  expect(sameAddress(await connectedAddress(bystander), ETH_ADDRESS_0)).toBe(true)

  // Clear data forgets site settings, the grants with them: the next connect is asked, and offers the main address and the default list again.
  const rated = await siteAt('wallet-level-4-cleared', LEVEL_4)
  expect(sameAddress(await connectedAddress(rated), ETH_ADDRESS_0), 'a Level 4 site is connected before the clear').toBe(true)
  await clearSiteSettings()
  const afterClear = await allowAsked(picked)
  expect(afterClear.said.facts).toContain(`Address: ${shortAddress(ETH_ADDRESS_0)} (${WALLET_ACCOUNT_NAME})`)
  expect(sameAddress(afterClear.address, ETH_ADDRESS_0)).toBe(true)

  // The Level 4 site reconnects silently, by design: the rule, not a remembered grant, connects it.
  expect(sameAddress(await connectedAddress(rated), ETH_ADDRESS_0), 'a Level 4 site is connected again without a question').toBe(true)
  expect(await questionGone(app)).toBe(true)
  expect((await withUsesPage(async (popup) => await readWalletRow(popup))).meta).toContain('Connected automatically')

  // Delete forgets it for one site: the address it was given of its own is not given again.
  const kept = await siteAt('wallet-delete', LEVEL_2, true)
  const ownKept = await allowAsked(kept, { own: true })
  expect(sameAddress(ownKept.address, ETH_ADDRESS_0)).toBe(false)
  if (kept.tabId !== undefined) await closeSiteTab(app, chrome, kept.tabId, kept.origin)
  const page = await openSettings(app, chrome, '/apps')
  const row = await openWeb3site(page, 'Behaviour wallet-delete')
  const remove: Locator = deleteButton(row)
  await remove.click()
  await waitFor(async () => (await remove.textContent()) === 'Click again to delete')
  await remove.click()
  expect(await waitFor(async () => await page.locator('li.w3s-site', { hasText: 'Behaviour wallet-delete' }).count() === 0, 30_000)).toBe(true)
  await grantApp(app, kept.origin, appManifest('wallet-delete', { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
  const reopened = await visitInNewTab(app, chrome, `${kept.origin}/`)
  const afterDelete = await allowAsked({ ...kept, view: reopened.view })
  expect(afterDelete.said.facts, 'the address it was given of its own is gone with the site').toContain(`Address: ${shortAddress(ETH_ADDRESS_0)} (${WALLET_ACCOUNT_NAME})`)
  expect(sameAddress(afterDelete.address, ETH_ADDRESS_0)).toBe(true)
}, QA_TEST_TIMEOUT_MS * 3)
