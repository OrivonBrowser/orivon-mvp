// The addresses sites are given, on orivon://wallet: the lists and the table of addresses, the default list, the address groups, the connected sites and the signing log. A change of the default
// list moves the sites that follow it and no site that took a list of its own; a site's own list moves that site only. The log lists a signature and a rejection, and orivon://wallet/activity
// is the Activity view. The score provider is a loopback server; the pages are loopback origins in developer mode; the Account holds the published BIP-39 test phrase, so every address below is
// one a wallet vector knows.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-page-lists.test.ts
import type { Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { mnemonicToAccount } from 'viem/accounts'
import { PHRASE } from '../../coin-lib/btc/tests/psbt-fixtures.js'
import { shortAddress } from '../../../main/wallet/address-views.js'
import { confirmGone, pressConfirm, pressReject, waitConfirm } from '../../../../test/support/confirm-support.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, visitInNewTab } from '../../../../test/support/web3site-data-support.js'
import { ETH, LEVEL_2, same, siteCard, startListsRig } from '../../../../test/support/wallet-page-lists-support.js'
import type { ListsRig } from '../../../../test/support/wallet-page-lists-support.js'
import { bytesOf, grantCode, runCode } from '../../../../test/integrations/code-support.js'
import { registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import { WALLET_ACCOUNT_NAME } from '../../../../test/integrations/wallet-package-support.js'

const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
/** A separate group's index starts above the twenty addresses the main group shows. The cases share one app, so the first separate group takes it and the next takes the one above. */
const FIRST_SEPARATE = 20

/** The address of the test phrase at a path the lists spell. */
const at = (path: `m/44'/60'/${string}`): string => mnemonicToAccount(PHRASE, { path }).address.toLowerCase()
const METAMASK = (index: number): string => at(`m/44'/60'/0'/0/${String(index)}`)
const LEDGER = (index: number): string => at(`m/44'/60'/${String(index)}'/0/0`)
const LEGACY = (index: number): string => at(`m/44'/60'/0'/${String(index)}`)

let rig: ListsRig

beforeAll(async () => {
  rig = await startListsRig()
  await stubNativeDialogs(rig.app)
}, 120_000)

afterAll(async () => {
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const crypto = (page: Page, title: string): Locator => page.locator('section.crypto', { has: page.locator('h3', { hasText: new RegExp(`^${title}$`) }) })

/** Presses 'Show 5 more' until the table holds `rows` rows. */
async function growTo (section: Locator, rows: number): Promise<void> {
  for (let held = await section.locator('tbody tr').count(); held < rows; held += 5) {
    await section.getByRole('button', { name: 'Show 5 more' }).click()
    await section.locator('tbody tr').nth(held + 4).waitFor()
  }
}

async function tableOf (section: Locator): Promise<Array<{ index: string, address: string, path: string, label: string }>> {
  return await section.locator('tbody tr').evaluateAll((rows) => rows.map((row) => ({
    index: row.children[0]?.textContent ?? '',
    address: row.querySelector('.addr')?.textContent ?? '',
    path: row.children[2]?.textContent ?? '',
    label: row.children[3]?.textContent ?? ''
  })))
}

it('shows each list\'s addresses five at a time, labels them by group, copies one, and renames a group', async () => {
  const shared = await rig.siteAt('lists-shared', LEVEL_2)
  const own = await rig.siteAt('lists-own', LEVEL_2)
  expect(same(await rig.allow(shared), ETH_ADDRESS_0)).toBe(true)
  expect((await rig.allow(own, true))?.toLowerCase()).toBe(METAMASK(FIRST_SEPARATE).toLowerCase())

  const page = await rig.openWallet('/addresses', 'Addresses')
  expect(await page.locator('.side-item[aria-current="page"]').textContent()).toBe('Addresses')
  const ethereum = crypto(page, 'Ethereum')
  await ethereum.locator('tbody tr').nth(4).waitFor()
  expect(await ethereum.locator('select option').allTextContents()).toEqual(['Ethereum (MetaMask path), default', 'Ledger Live path', 'Legacy path'])
  const first = await tableOf(ethereum)
  expect(first.map((row) => row.path)).toEqual([0, 1, 2, 3, 4].map((index) => `m/44'/60'/0'/0/${String(index)}`))
  expect(first[0]).toMatchObject({ index: '0', address: ETH_ADDRESS_0, label: 'Main' })
  expect(first[1]?.address.toLowerCase()).toBe(METAMASK(1))
  expect(first[1]?.label).toBe('')

  // Each press derives five more; the index the second site was given lies above the twenty of the main group.
  await growTo(ethereum, 25)
  const grown = await tableOf(ethereum)
  expect(grown.map((row) => row.index)).toEqual(Array.from({ length: 25 }, (_, index) => String(index)))
  expect(grown[FIRST_SEPARATE]?.address.toLowerCase()).toBe(METAMASK(FIRST_SEPARATE))
  expect(grown[FIRST_SEPARATE]?.label).toMatch(/^Separate for /)
  expect(grown[FIRST_SEPARATE - 1]?.label).toBe('')

  // Another list shows its own paths, and the default stays the one it was.
  await ethereum.locator('select').selectOption({ label: 'Ledger Live path' })
  await ethereum.locator('tbody tr').nth(4).waitFor()
  expect((await tableOf(ethereum)).slice(0, 2).map((row) => row.path)).toEqual(['m/44\'/60\'/0\'/0/0', 'm/44\'/60\'/1\'/0/0'])
  await ethereum.locator('select').selectOption({ index: 0 })

  // Copy puts the address on the clipboard.
  await rig.app.evaluate(({ clipboard }) => { clipboard.clear() })
  await ethereum.locator('tbody tr').first().getByRole('button', { name: /^Copy/ }).click()
  expect(await waitFor(async () => (await rig.app.evaluate(({ clipboard }) => clipboard.readText())) === ETH_ADDRESS_0)).toBe(true)

  // The groups: Main and the one the second site was given; renaming it changes the label of its index.
  const groups = page.locator('.groups .group')
  expect(await groups.count()).toBe(2)
  expect(await groups.first().textContent()).toContain('Every site that has not been given an address of its own.')
  const site = groups.nth(1)
  expect(await site.textContent()).toContain(own.origin.replace('http://', ''))
  await site.getByRole('button', { name: /^Rename/ }).click()
  await site.locator('input').fill('Bisq')
  await site.getByRole('button', { name: 'Save' }).click()
  await page.locator('.group-name', { hasText: 'Bisq' }).waitFor()
  await growTo(ethereum, 25)
  expect(await waitFor(async () => (await tableOf(ethereum))[FIRST_SEPARATE]?.label === 'Bisq')).toBe(true)
  await site.getByRole('button', { name: /^Rename/ }).click()
  await site.locator('input').fill('x'.repeat(61))
  await site.getByRole('button', { name: 'Save' }).click()
  expect(await page.locator('.banner.error').textContent()).toBe('That name cannot be used. Use one line of 1 to 60 characters.')
  expect(await noNativeDialogs(rig.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

it('moves a site to the list the person picked for it only, and a change of the default list moves the sites that follow it and none that took a list', async () => {
  const followed = await rig.siteAt('lists-follows', LEVEL_2)
  const picked = await rig.siteAt('lists-picks', LEVEL_2)
  expect(same(await rig.allow(followed), ETH_ADDRESS_0)).toBe(true)
  expect((await rig.allow(picked, true))?.toLowerCase()).toBe(METAMASK(FIRST_SEPARATE + 1).toLowerCase())

  // The Connections view: the site takes the Ledger Live path; the other does not move.
  let page = await rig.openWallet('/connections', 'Connections')
  const row = siteCard(page, picked.origin)
  await row.waitFor()
  expect((await row.locator('.addr').textContent())?.toLowerCase()).toBe(shortAddress(METAMASK(FIRST_SEPARATE + 1)))
  expect(await row.locator('input[type="checkbox"]').first().isChecked()).toBe(true)
  expect(await row.locator('input[type="checkbox"]').nth(1).isChecked()).toBe(true)
  await row.locator('select').selectOption({ label: 'Ledger Live path' })
  expect(await waitFor(async () => (await row.locator('.addr').getAttribute('title'))?.toLowerCase() === LEDGER(FIRST_SEPARATE + 1))).toBe(true)
  expect(same(await rig.addressOf(picked), LEDGER(FIRST_SEPARATE + 1))).toBe(true)
  expect(same(await rig.addressOf(followed), ETH_ADDRESS_0)).toBe(true)

  // The Addresses view: Legacy becomes the default after a question; the site that followed moves, the site that took a list does not.
  page = await rig.openWallet('/addresses', 'Addresses')
  const ethereum = crypto(page, 'Ethereum')
  await ethereum.locator('select').selectOption({ label: 'Legacy path' })
  await ethereum.getByRole('button', { name: 'Use for new sites' }).click()
  const question = await waitQuestion(rig.app)
  expect(await readQuestion(question)).toMatchObject({ title: 'Use Legacy path for new addresses?', buttons: ['Cancel', 'Use this path'] })
  await answerQuestion(rig.app, 'Cancel')
  expect(await ethereum.locator('select option').first().textContent()).toBe('Ethereum (MetaMask path), default')
  await ethereum.getByRole('button', { name: 'Use for new sites' }).click()
  await waitQuestion(rig.app)
  await answerQuestion(rig.app, 'Use this path')
  expect(await waitFor(async () => (await ethereum.locator('select option').first().textContent()) === 'Legacy path, default')).toBe(true)
  expect(await ethereum.getByRole('button', { name: 'Use for new sites' }).count()).toBe(0)
  expect(same(await rig.addressOf(followed), LEGACY(0))).toBe(true)
  expect(same(await rig.addressOf(picked), LEDGER(FIRST_SEPARATE + 1))).toBe(true)

  // The switch for an address of its own, off: the site is on the main group again, still on the list it picked.
  page = await rig.openWallet('/connections', 'Connections')
  const again = siteCard(page, picked.origin)
  await again.locator('.site-switch', { hasText: 'Separate address for this site' }).locator('input').uncheck()
  expect(await waitFor(async () => (await again.locator('.site-switch', { hasText: 'Separate address for this site' }).locator('input').isChecked()) === false)).toBe(true)
  expect(same(await rig.addressOf(picked), LEDGER(0))).toBe(true)
  expect(await noNativeDialogs(rig.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 4)

/** A site holding the addresses and the signing group of the Ethereum code, open in a tab of its own, that asks the person to sign `text`. */
async function signer (id: string): Promise<{ readonly sign: (text: string, answer: 'confirm' | 'reject') => Promise<void>, readonly origin: string, readonly tabId: string }> {
  const site = await startAppServer()
  rig.track(site)
  await registerBareSite(rig.app, site.origin, id)
  await grantCode(rig.app, site.origin, ETH, ['addresses', 'sign'])
  const opened = await visitInNewTab(rig.app, rig.chrome, `${site.origin}/`)
  return {
    origin: site.origin,
    tabId: opened.tabId,
    sign: async (text, answer) => {
      await rig.chrome.evaluate((tab) => { document.querySelector<HTMLElement>(`.tab[data-id="${tab}"]`)?.click() }, opened.tabId)
      expect(await waitFor(async () => (await activeTabId(rig.chrome)) === opened.tabId)).toBe(true)
      const pending = runCode(site, opened.view, ETH, [{ fn: 'signMessage', args: [bytesOf(text)] }], { groups: ['addresses', 'sign'] })
      const sheet = await waitConfirm(rig.app)
      if (answer === 'confirm') await pressConfirm(sheet)
      else await pressReject(sheet)
      expect(await waitFor(async () => await confirmGone(rig.app), 20_000)).toBe(true)
      await pending
    }
  }
}

it('lists a signature and a rejection at orivon://wallet/activity, newest first, and keeps the site filter to one site', async () => {
  const first = await signer('lists-signs-a')
  const second = await signer('lists-signs-b')
  await first.sign('first message', 'confirm')
  await first.sign('second message', 'reject')
  await second.sign('third message', 'confirm')

  const page = await rig.openWallet('/activity', 'Activity')
  expect(page.url()).toBe('orivon://wallet/activity')
  expect(await page.locator('.side-item[aria-current="page"]').textContent()).toBe('Activity')
  await page.locator('.atable.log tbody tr').nth(2).waitFor()
  const rows = await page.locator('.atable.log tbody tr').evaluateAll((trs) => trs.map((tr) => Array.from(tr.children, (cell) => cell.textContent ?? '')))
  // The words of a line are the Crypto's, so it is named before them; its name holds the browser's, so it is said to be its own.
  const what = 'Orivon Ethereum (as it names itself): Sign a message'
  expect(rows.map((cells) => cells.slice(2))).toEqual([[WALLET_ACCOUNT_NAME, what, 'Signed'], [WALLET_ACCOUNT_NAME, what, 'Rejected'], [WALLET_ACCOUNT_NAME, what, 'Signed']])
  expect(rows[0]?.[1]).toContain(second.origin.replace('http://', ''))
  expect(rows[1]?.[1]).toContain(first.origin.replace('http://', ''))
  expect(await page.locator('.atable.log th').allTextContents()).toEqual(['Time', 'Site', 'Account', 'What', 'Result'])
  expect(await page.getByRole('button', { name: 'Load older' }).count()).toBe(0)
  // No payload is kept, so none is shown.
  expect(await page.locator('.view').textContent()).not.toContain('first message')

  const options = await page.getByLabel('Site').locator('option').allTextContents()
  expect(options).toHaveLength(3)
  await page.getByLabel('Site').selectOption({ index: options.findIndex((text) => text.includes(first.origin.replace('http://', ''))) })
  expect(await waitFor(async () => (await page.locator('.atable.log tbody tr').count()) === 2)).toBe(true)
  expect(await page.locator('.atable.log tbody tr td:nth-child(5)').allTextContents()).toEqual(['Rejected', 'Signed'])
  expect(await noNativeDialogs(rig.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

it('shows a signature made while the Activity view is open, with no reload', async () => {
  const site = await signer('lists-signs-live')
  await site.sign('before opening', 'confirm')
  const page = await rig.openWallet('/activity', 'Activity')
  // The page may be the one an earlier case filtered to one site: show every site again.
  if (await page.getByLabel('Site').count() > 0) await page.getByLabel('Site').selectOption('')
  const host = site.origin.replace('http://', '')
  expect(await waitFor(async () => ((await page.locator('.atable.log tbody').textContent()) ?? '').includes(host))).toBe(true)
  const held = await page.locator('.atable.log tbody tr').count()
  const walletTab = await activeTabId(rig.chrome)
  await page.evaluate(() => { (window as unknown as { keptAcrossSigning: boolean }).keptAcrossSigning = true })
  await site.sign('while open', 'reject')
  await rig.chrome.evaluate((id) => { document.querySelector<HTMLElement>(`.tab[data-id="${id}"]`)?.click() }, walletTab)
  expect(await waitFor(async () => (await activeTabId(rig.chrome)) === walletTab)).toBe(true)
  await waitFor(async () => (await page.locator('.atable.log tbody tr').count()) === held + 1, 20_000)
  expect(await page.locator('.atable.log tbody tr').count()).toBe(held + 1)
  expect(await page.locator('.atable.log tbody tr td:nth-child(5)').first().textContent()).toBe('Rejected')
  expect(await page.evaluate(() => (window as unknown as { keptAcrossSigning?: boolean }).keptAcrossSigning), 'the page was not reloaded').toBe(true)
  expect(await noNativeDialogs(rig.app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
