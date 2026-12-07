// The addresses sites are given, on orivon://wallet: the lists and the table of addresses, the default list, the address groups, the
// connected sites and the signing log. A change of the default list moves the sites that follow it and no site that took a list of
// its own; a site's own list moves that site only; a site switched off is asked again at its next request, a Level 4 site included, and
// a handle it held fails. The log lists a signature and a rejection, and orivon://wallet/activity is the Activity view. The score
// provider is a loopback server; the pages are loopback origins in developer mode; the Account holds the published BIP-39 test phrase,
// so every address below is one a wallet vector knows.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/shell-pages/e2e-wallet-page-lists.test.ts
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import { mnemonicToAccount } from 'viem/accounts'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { shortAddress } from '../../src/main/wallet/address-views.js'
import { confirmGone, pressConfirm, pressReject, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, visitInNewTab } from '../support/web3site-data-support.js'
import { bucketFile, bucketOf, listen } from '../web3/score-provider-support.js'
import { bytesOf, grantCode, runCode } from '../integrations/code-support.js'
import type { AppServer } from '../integrations/code-support.js'
import { callHeld, holdHandle, registerBareSite, startAppServer } from '../integrations/use-support.js'
import { WALLET_ACCOUNT_NAME } from '../integrations/wallet-package-support.js'

const LEVEL_4 = 'sha256:' + '4d'.repeat(32)
const LEVEL_2 = 'sha256:' + '2b'.repeat(32)
const ETH = 'ETH_0_1'
const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const SETTLE_MS = 15_000
/** A separate group's index starts above the twenty addresses the main group shows. The cases share one app, so the first separate group takes it and the next takes the one above. */
const FIRST_SEPARATE = 20

/** The address of the test phrase at a path the lists spell. */
const at = (path: `m/44'/60'/${string}`): string => mnemonicToAccount(PHRASE, { path }).address.toLowerCase()
const METAMASK = (index: number): string => at(`m/44'/60'/0'/0/${String(index)}`)
const LEDGER = (index: number): string => at(`m/44'/60'/${String(index)}'/0/0`)
const LEGACY = (index: number): string => at(`m/44'/60'/0'/${String(index)}`)

let app: ElectronApplication
let chrome: Page
let provider: { server: Server, port: number }
const servers: AppServer[] = []

beforeAll(async () => {
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: 'Fixture provider', bucketHexChars: 2 })]])
  for (const [id, level] of [[LEVEL_4, 4], [LEVEL_2, 2]] as const) files.set(`/score/website/${bucketOf(id)}.json`, bucketFile(id, level))
  provider = await listen((req, res) => {
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  const launched = await launchShell({
    env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: PHRASE },
    seedProfile: async (dir: string) => {
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Where { readonly server: AppServer, readonly origin: string }

/** A registered Web3site whose served DDOC tree gives it `hash`, which the score provider rates. */
async function siteAt (id: string, hash: string): Promise<Where> {
  const tree = JSON.stringify({ bundleHash: hash, leaves: { '/index.html': 'sha256:' + 'c'.repeat(64) } })
  const server = await startAppServer({ '/.well-known/orivon-ddoc.json': { type: 'application/json', body: tree } })
  servers.push(server)
  await registerBareSite(app, server.origin, id)
  return { server, origin: server.origin }
}

/** The page's `orivon.use('ETH_0_1', { groups: ['addresses'] })` and one `getAddresses`, started now: `settled` says whether it came to an end without anyone answering. */
function connect (where: Where, view: Page, groups: readonly string[] = ['addresses'], fn = 'getAddresses', args: readonly unknown[] = []): { readonly address: Promise<string | undefined>, readonly settled: () => boolean } {
  let done = false
  const address = runCode(where.server, view, ETH, [{ fn, args: [...args] }], { groups: [...groups] })
    .then((run) => { const step = run.steps[0]; return step?.ok === true ? (step.value as string[])[0] : undefined })
    .catch(() => undefined)
    .finally(() => { done = true })
  return { address, settled: () => done }
}

/** Opens the site in a tab of its own, runs `work` there, and closes the tab: the wallet page is brought back to the front by the next `openWallet`. */
async function inTab<T> (where: Where, work: (view: Page, tabId: string) => Promise<T>): Promise<T> {
  const opened = await visitInNewTab(app, chrome, `${where.origin}/`)
  try {
    return await work(opened.view, opened.tabId)
  } finally {
    await closeSiteTab(app, chrome, opened.tabId, where.origin)
  }
}

/** The address the site is handed with no question, or undefined when it came to a question or nothing. */
async function addressOf (where: Where): Promise<string | undefined> {
  return await inTab(where, async (view) => {
    const asked = connect(where, view)
    expect(await waitFor(() => asked.settled(), SETTLE_MS), 'the call came to an end without a question').toBe(true)
    return await asked.address
  })
}

/** Connects a site that is not connected yet by answering its question, optionally with an address of its own. */
async function allow (where: Where, own = false): Promise<string | undefined> {
  return await inTab(where, async (view) => {
    const asked = connect(where, view)
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    if (own) await panel.locator('.q-check input').check()
    await answerQuestion(app, 'Allow on this site')
    return await asked.address
  })
}

const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase()

/** The wallet page at `path`, in front, with its view drawn. */
async function openWallet (path: string, heading: string): Promise<Page> {
  await chrome.evaluate((where) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', where) }, path)
  expect(await waitFor(() => app.windows().some((window) => window.url() === `orivon://wallet${path}` && !window.isClosed()))).toBe(true)
  const page = app.windows().find((window) => window.url() === `orivon://wallet${path}` && !window.isClosed()) as Page
  await page.waitForLoadState('load')
  await page.locator('.view h2', { hasText: new RegExp(`^${heading}$`) }).waitFor()
  return page
}

const crypto = (page: Page, title: string): Locator => page.locator('section.crypto', { has: page.locator('h3', { hasText: new RegExp(`^${title}$`) }) })
const siteCard = (page: Page, origin: string): Locator => page.locator('li.site', { has: page.locator('.site-name', { hasText: origin.replace('http://', '') }) })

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
  const shared = await siteAt('lists-shared', LEVEL_2)
  const own = await siteAt('lists-own', LEVEL_2)
  expect(same(await allow(shared), ETH_ADDRESS_0)).toBe(true)
  expect((await allow(own, true))?.toLowerCase()).toBe(METAMASK(FIRST_SEPARATE).toLowerCase())

  const page = await openWallet('/addresses', 'Addresses')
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
  await app.evaluate(({ clipboard }) => { clipboard.clear() })
  await ethereum.locator('tbody tr').first().getByRole('button', { name: /^Copy/ }).click()
  expect(await waitFor(async () => (await app.evaluate(({ clipboard }) => clipboard.readText())) === ETH_ADDRESS_0)).toBe(true)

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
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

it('moves a site to the list the person picked for it only, and a change of the default list moves the sites that follow it and none that took a list', async () => {
  const followed = await siteAt('lists-follows', LEVEL_2)
  const picked = await siteAt('lists-picks', LEVEL_2)
  expect(same(await allow(followed), ETH_ADDRESS_0)).toBe(true)
  expect((await allow(picked, true))?.toLowerCase()).toBe(METAMASK(FIRST_SEPARATE + 1).toLowerCase())

  // The Connections view: the site takes the Ledger Live path; the other does not move.
  let page = await openWallet('/connections', 'Connections')
  const row = siteCard(page, picked.origin)
  await row.waitFor()
  expect((await row.locator('.addr').textContent())?.toLowerCase()).toBe(shortAddress(METAMASK(FIRST_SEPARATE + 1)))
  expect(await row.locator('input[type="checkbox"]').first().isChecked()).toBe(true)
  expect(await row.locator('input[type="checkbox"]').nth(1).isChecked()).toBe(true)
  await row.locator('select').selectOption({ label: 'Ledger Live path' })
  expect(await waitFor(async () => (await row.locator('.addr').getAttribute('title'))?.toLowerCase() === LEDGER(FIRST_SEPARATE + 1))).toBe(true)
  expect(same(await addressOf(picked), LEDGER(FIRST_SEPARATE + 1))).toBe(true)
  expect(same(await addressOf(followed), ETH_ADDRESS_0)).toBe(true)

  // The Addresses view: Legacy becomes the default after a question; the site that followed moves, the site that took a list does not.
  page = await openWallet('/addresses', 'Addresses')
  const ethereum = crypto(page, 'Ethereum')
  await ethereum.locator('select').selectOption({ label: 'Legacy path' })
  await ethereum.getByRole('button', { name: 'Use for new sites' }).click()
  const question = await waitQuestion(app)
  expect(await readQuestion(question)).toMatchObject({ title: 'Use Legacy path for new addresses?', buttons: ['Cancel', 'Use this path'] })
  await answerQuestion(app, 'Cancel')
  expect(await ethereum.locator('select option').first().textContent()).toBe('Ethereum (MetaMask path), default')
  await ethereum.getByRole('button', { name: 'Use for new sites' }).click()
  await waitQuestion(app)
  await answerQuestion(app, 'Use this path')
  expect(await waitFor(async () => (await ethereum.locator('select option').first().textContent()) === 'Legacy path, default')).toBe(true)
  expect(await ethereum.getByRole('button', { name: 'Use for new sites' }).count()).toBe(0)
  expect(same(await addressOf(followed), LEGACY(0))).toBe(true)
  expect(same(await addressOf(picked), LEDGER(FIRST_SEPARATE + 1))).toBe(true)

  // The switch for an address of its own, off: the site is on the main group again, still on the list it picked.
  page = await openWallet('/connections', 'Connections')
  const again = siteCard(page, picked.origin)
  await again.locator('.site-switch', { hasText: 'Separate address for this site' }).locator('input').uncheck()
  expect(await waitFor(async () => (await again.locator('.site-switch', { hasText: 'Separate address for this site' }).locator('input').isChecked()) === false)).toBe(true)
  expect(same(await addressOf(picked), LEDGER(0))).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 4)

it('switches a site off: its handle fails, its next request is asked even at Level 4, and a Level 4 site never switched off still connects without a question', async () => {
  const off = await siteAt('lists-off', LEVEL_4)
  const stays = await siteAt('lists-stays', LEVEL_4)
  expect(await addressOf(stays), 'a Level 4 site is connected by the rule').toBeDefined()

  const opened = await visitInNewTab(app, chrome, `${off.origin}/`)
  await holdHandle(off.server, opened.view, ETH)
  expect(await callHeld(off.server, opened.view, 'getAddresses', [])).toBe('ok')

  const page = await openWallet('/connections', 'Connections')
  const row = siteCard(page, off.origin)
  await row.waitFor()
  expect(await row.textContent()).toContain('Connected without a question because its Web3 Score is Level 4.')
  // A click, not uncheck(): the card is gone once the switch is off, and uncheck() waits to read the state of the element it pressed.
  await row.locator('.site-switch', { hasText: 'Connected' }).locator('input').click()
  expect(await waitFor(async () => (await siteCard(page, off.origin).count()) === 0)).toBe(true)
  expect(await siteCard(page, stays.origin).count()).toBe(1)

  // The handle the page held before is no longer let through.
  await chrome.evaluate((id) => { document.querySelector<HTMLElement>(`.tab[data-id="${id}"]`)?.click() }, opened.tabId)
  expect(await waitFor(async () => (await activeTabId(chrome)) === opened.tabId)).toBe(true)
  expect(await callHeld(off.server, opened.view, 'getAddresses', [])).not.toBe('ok')

  // Its next orivon.use is a question, not the rule again, also for a group it did not hold when it was switched off. A Not now ends the asking for the visit, so each is asked in a visit of its own.
  const other = connect(off, opened.view, ['sign'], 'signMessage', [bytesOf('after switch-off')])
  const first = await waitQuestion(app)
  await first.waitForSelector('.q:not(.arming)')
  expect(other.settled(), 'the call waits for the person').toBe(false)
  await answerQuestion(app, 'Not now')
  await other.address
  await closeSiteTab(app, chrome, opened.tabId, off.origin)

  const again = await visitInNewTab(app, chrome, `${off.origin}/`)
  const asked = connect(off, again.view)
  const question = await waitQuestion(app)
  await question.waitForSelector('.q:not(.arming)')
  expect(asked.settled(), 'the call waits for the person').toBe(false)
  await answerQuestion(app, 'Not now')
  expect(await asked.address).toBeUndefined()
  await closeSiteTab(app, chrome, again.tabId, off.origin)

  // The other Level 4 site is still connected without one.
  expect(await addressOf(stays)).toBeDefined()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

/** A site holding the addresses and the signing group of the Ethereum code, open in a tab of its own, that asks the person to sign `text`. */
async function signer (id: string): Promise<{ readonly sign: (text: string, answer: 'confirm' | 'reject') => Promise<void>, readonly origin: string, readonly tabId: string }> {
  const site = await startAppServer()
  servers.push(site)
  await registerBareSite(app, site.origin, id)
  await grantCode(app, site.origin, ETH, ['addresses', 'sign'])
  const opened = await visitInNewTab(app, chrome, `${site.origin}/`)
  return {
    origin: site.origin,
    tabId: opened.tabId,
    sign: async (text, answer) => {
      await chrome.evaluate((tab) => { document.querySelector<HTMLElement>(`.tab[data-id="${tab}"]`)?.click() }, opened.tabId)
      expect(await waitFor(async () => (await activeTabId(chrome)) === opened.tabId)).toBe(true)
      const pending = runCode(site, opened.view, ETH, [{ fn: 'signMessage', args: [bytesOf(text)] }], { groups: ['addresses', 'sign'] })
      const sheet = await waitConfirm(app)
      if (answer === 'confirm') await pressConfirm(sheet)
      else await pressReject(sheet)
      expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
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

  const page = await openWallet('/activity', 'Activity')
  expect(page.url()).toBe('orivon://wallet/activity')
  expect(await page.locator('.side-item[aria-current="page"]').textContent()).toBe('Activity')
  await page.locator('.atable.log tbody tr').nth(2).waitFor()
  const rows = await page.locator('.atable.log tbody tr').evaluateAll((trs) => trs.map((tr) => Array.from(tr.children, (cell) => cell.textContent ?? '')))
  expect(rows.map((cells) => cells.slice(2))).toEqual([[WALLET_ACCOUNT_NAME, 'Sign a message', 'Signed'], [WALLET_ACCOUNT_NAME, 'Sign a message', 'Rejected'], [WALLET_ACCOUNT_NAME, 'Sign a message', 'Signed']])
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
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)

it('shows a signature made while the Activity view is open, with no reload', async () => {
  const site = await signer('lists-signs-live')
  await site.sign('before opening', 'confirm')
  const page = await openWallet('/activity', 'Activity')
  // The page may be the one an earlier case filtered to one site: show every site again.
  if (await page.getByLabel('Site').count() > 0) await page.getByLabel('Site').selectOption('')
  const host = site.origin.replace('http://', '')
  expect(await waitFor(async () => ((await page.locator('.atable.log tbody').textContent()) ?? '').includes(host))).toBe(true)
  const held = await page.locator('.atable.log tbody tr').count()
  const walletTab = await activeTabId(chrome)
  await page.evaluate(() => { (window as unknown as { keptAcrossSigning: boolean }).keptAcrossSigning = true })
  await site.sign('while open', 'reject')
  await chrome.evaluate((id) => { document.querySelector<HTMLElement>(`.tab[data-id="${id}"]`)?.click() }, walletTab)
  expect(await waitFor(async () => (await activeTabId(chrome)) === walletTab)).toBe(true)
  await waitFor(async () => (await page.locator('.atable.log tbody tr').count()) === held + 1, 20_000)
  expect(await page.locator('.atable.log tbody tr').count()).toBe(held + 1)
  expect(await page.locator('.atable.log tbody tr td:nth-child(5)').first().textContent()).toBe('Rejected')
  expect(await page.evaluate(() => (window as unknown as { keptAcrossSigning?: boolean }).keptAcrossSigning), 'the page was not reloaded').toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
