// How a site is connected to the built-in wallet, from a real page in the real shell. A Web3site the person's Web3 Score provider rates
// Level 4 is connected without a question and the site info shows the address it was given; a Level 2 site draws the question with
// the address it would be given, a switch for an address of its own and the lists the address may come from. A choice for one site
// moves that site only. A mixed ask (a wallet code beside one that is not) is always asked, a code the person switched off is asked
// again, and Clear data and Delete forget the connection and the address chosen for the site, so the next connect is asked anew.
// The score provider is a loopback server; the pages are loopback origins in developer mode, whose served DDOC tree gives them an
// identifier the provider rates; the Account holds the published BIP-39 test phrase, so every address below is one a wallet vector knows.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-wallet-connect.test.ts
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import { mnemonicToAccount } from 'viem/accounts'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { MAX_ADDRESSES } from '../../src/wallet/address-groups.js'
import { shortAddress } from '../../src/main/wallet/address-views.js'
import { appManifest, grantApp } from '../app-behaviours/app-behaviour-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton, visitInNewTab } from '../support/web3site-data-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { openSettings } from '../support/web3sites-kept-support.js'
import { bucketFile, bucketOf, listen } from '../web3/score-provider-support.js'
import { runCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { askUseTracked, closeSiteInfo, openSiteInfo, readUses, registerBareSite, startAppServer } from './use-support.js'
import { retriesAreOver } from './preinstalled-support.js'
import { WALLET_ACCOUNT_NAME } from './wallet-package-support.js'

const LEVEL_4 = 'sha256:' + '4d'.repeat(32)
const LEVEL_2 = 'sha256:' + '2b'.repeat(32)
const ETH = 'ETH_0_1'
const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const LEGACY = 'https://wallet.orivon.eth#eth-legacy'
const WITH_ADDRESSES = ['addresses']
/** How long a connection that must not draw a question is given to settle. */
const SETTLE_MS = 15_000
/** How long the browser's background rounds over the sites it carries are given to end. */
const RETRIES_OVER_MS = 90_000

let app: ElectronApplication
let chrome: Page
let provider: { server: Server, port: number }
let userData = ''
const servers: AppServer[] = []
/** The origin of the site the tab in front shows. */
let inFront = ''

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
      userData = dir
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  // A score provider the browser carries joins in a round after the first window; the connections below are judged by every provider the profile holds, so the round comes first.
  expect(await waitFor(() => retriesAreOver(userData), RETRIES_OVER_MS), 'the sites the browser carries are all added or given up on before the first connection').toBe(true)
}, 120_000 + RETRIES_OVER_MS)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Where { readonly server: AppServer, readonly view: Page, readonly origin: string, readonly tabId?: string }

/** A registered Web3site whose served DDOC tree gives it `hash`, opened in the tab in front, or in a tab of its own when it keeps a folder (so Settings lists it to delete). */
async function siteAt (id: string, hash: string, folder = false): Promise<Where> {
  const tree = JSON.stringify({ bundleHash: hash, leaves: { '/index.html': 'sha256:' + 'c'.repeat(64) } })
  const server = await startAppServer({ '/.well-known/orivon-ddoc.json': { type: 'application/json', body: tree } })
  servers.push(server)
  inFront = server.origin
  if (!folder) {
    await registerBareSite(app, server.origin, id)
    return { server, view: await visit(app, chrome, `${server.origin}/`), origin: server.origin }
  }
  await grantApp(app, server.origin, appManifest(id, { fs: { quotaBytes: 1_048_576 } }), [{ capability: 'fs', patterns: [] }])
  const opened = await visitInNewTab(app, chrome, `${server.origin}/`)
  return { server, view: opened.view, origin: server.origin, tabId: opened.tabId }
}

/** The site in front of the person again: the tab that showed it may since have shown another site, and a call runs in the page the tab shows now. */
async function enter (where: Where): Promise<Where> {
  if (inFront === where.origin) return where
  inFront = where.origin
  return { ...where, view: await visit(app, chrome, `${where.origin}/`) }
}

/** The page's `orivon.use('ETH_0_1', { groups })` and one `getAddresses`, started now: `settled` says whether it came to an end without anyone answering. */
function connect (where: Where): { readonly address: Promise<string | undefined>, readonly settled: () => boolean } {
  let done = false
  const address = runCode(where.server, where.view, ETH, [{ fn: 'getAddresses' }], { groups: WITH_ADDRESSES })
    .then((run) => { const step = run.steps[0]; return step?.ok === true ? (step.value as string[])[0] : undefined })
    // A question answered Not now rejects the page's call.
    .catch(() => undefined)
    .finally(() => { done = true })
  return { address, settled: () => done }
}

/** What the wallet part of the question on screen says: the address lines, the switch for an address of its own and the lists. */
async function readWalletQuestion (panel: Page): Promise<{ facts: string[], checkbox: string, lists: Array<{ message: string, detail: string, on: boolean }> }> {
  return await panel.evaluate(() => ({
    facts: Array.from(document.querySelectorAll('.q .q-fact'), (fact) => fact.textContent ?? ''),
    checkbox: document.querySelector('.q .q-check span')?.textContent ?? '',
    lists: Array.from(document.querySelectorAll('.q .q-option'), (option) => ({
      message: option.querySelector('.q-option-message')?.textContent ?? '',
      detail: option.querySelector('.q-option-detail')?.textContent ?? '',
      on: option.classList.contains('on')
    }))
  }))
}

/** Answers the question of a site that is not connected yet, optionally with an address of its own or a list, and returns the address the page was given. */
async function allowAsked (site: Where, options: { own?: boolean, listAt?: number } = {}): Promise<{ address: string | undefined, said: Awaited<ReturnType<typeof readWalletQuestion>> }> {
  const asked = connect(await enter(site))
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const said = await readWalletQuestion(panel)
  if (options.own === true) await panel.locator('.q-check input').check()
  if (options.listAt !== undefined) await panel.locator('.q .q-option').nth(options.listAt).click()
  await answerQuestion(app, 'Allow on this site')
  return { address: await asked.address, said }
}

async function connectedAddress (site: Where): Promise<string | undefined> {
  const asked = connect(await enter(site))
  expect(await waitFor(() => asked.settled(), SETTLE_MS), 'the call came to an end without a question').toBe(true)
  return await asked.address
}

const sameAddress = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase()

/** The addresses of the test phrase a site gets of its own on the MetaMask path: past the main addresses, which end at `MAX_ADDRESSES`. */
const OWN_ADDRESSES = [0, 1, 2, 3, 4, 5].map((n) => mnemonicToAccount(PHRASE, { addressIndex: MAX_ADDRESSES + n }).address.toLowerCase())

async function openUsesPage (popup: Page): Promise<void> {
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-page:not([hidden]) #wallet-list')
}

async function readWalletRow (popup: Page): Promise<{ title: string, address: string, full: string, meta: string }> {
  return await popup.evaluate(() => {
    const row = document.querySelector('#wallet-list .wallet-row')
    return {
      title: row?.querySelector('.wallet-title')?.textContent ?? '',
      address: row?.querySelector('.wallet-address')?.textContent ?? '',
      full: row?.querySelector('.wallet-address')?.getAttribute('title') ?? '',
      meta: row?.querySelector('.wallet-meta')?.textContent ?? ''
    }
  })
}

/** Opens the page that changes the address of the site in front and picks `choice` in `group` ('address-mode' or 'address-list'). */
async function pickAddress (popup: Page, group: 'address-mode' | 'address-list', choice: string): Promise<void> {
  await popup.click('#wallet-list .wallet-row .link-button')
  await popup.waitForSelector('#address-page:not([hidden]) #address-mode')
  const radio = popup.locator(`#${group} .radio-row[data-choice="${choice}"]`)
  await radio.click()
  await popup.waitForSelector(`#${group} .radio-row[data-choice="${choice}"][aria-checked="true"]`)
}

/** The site info of the tab in front, opened on its Uses page, runs `read`, and is closed again. */
async function withUsesPage<T> (read: (popup: Page) => Promise<T>): Promise<T> {
  const popup = await openSiteInfo(app, chrome)
  try {
    await openUsesPage(popup)
    return await read(popup)
  } finally {
    await closeSiteInfo(app, popup)
    // Past the popover's reopen debounce, so the next click reads as a fresh open.
    await chrome.waitForTimeout(400)
  }
}

/** Opens Settings > Privacy, ticks only site settings and permissions and presses Clear, then closes that tab so the site's tab is in front again. */
async function clearSiteSettings (): Promise<void> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
  const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
  const settingsTab = await activeTabId(chrome)
  await settings.click('a.nav-item:has-text("Privacy")')
  const option = 'Site settings and permissions'
  await settings.locator('.clear-option', { hasText: option }).waitFor()
  await settings.locator('.clear-history input').uncheck()
  await settings.locator('.clear-option', { hasText: option }).locator('input').check()
  await settings.click('.clear-actions .btn.danger')
  await settings.click('.clear-actions .btn.danger.armed')
  await settings.waitForFunction(() => Array.from(document.querySelectorAll('.clear-actions p')).some((p) => p.textContent === 'Cleared.'))
  await closeSiteTab(app, chrome, settingsTab, 'orivon://settings')
}

it('[app:eth-0-1-connects-silently-at-level-4] connects a Level 4 site without a question and shows its address, and asks a Level 2 site, a mixed ask and a code the person switched off', async () => {
  const four = await siteAt('wallet-level-4', LEVEL_4)
  expect(sameAddress(await connectedAddress(four), ETH_ADDRESS_0), 'a Level 4 site is handed the main address with no question').toBe(true)
  expect(await questionGone(app)).toBe(true)
  const row = await withUsesPage(async (popup) => ({ wallet: await readWalletRow(popup), uses: await readUses(popup) }))
  expect(row.wallet.title).toBe('Ethereum address: ')
  expect(row.wallet.address).toBe(shortAddress(ETH_ADDRESS_0))
  expect(row.wallet.meta).toContain('Connected automatically')
  expect(row.uses.map((use) => `${use.code} ${use.group} ${use.on ? 'on' : 'off'}`)).toEqual([`${ETH} addresses on`])

  // A wallet code beside one that is not: the whole plan is asked, as it always is.
  const mixed = await siteAt('wallet-mixed', LEVEL_4)
  const asked = askUseTracked(mixed.server, mixed.view, [ETH, 'WEB3_SCORE_0_1'])
  const panel = await waitQuestion(app)
  expect((await readWalletQuestion(panel)).facts.some((fact) => fact.startsWith('Address:')), 'the question names the address the site would be given').toBe(true)
  await answerQuestion(app, 'Not now')
  expect(await asked.outcome).toEqual({ error: 'denied' })

  // A Level 2 site is asked, and the question names the address it would be given.
  const two = await siteAt('wallet-level-2', LEVEL_2)
  const second = await allowAsked(two)
  expect(second.said.facts).toContain(`Address: ${shortAddress(ETH_ADDRESS_0)} (${WALLET_ACCOUNT_NAME})`)
  expect(second.said.checkbox).toBe('Use a separate address for this site')
  expect(sameAddress(second.address, ETH_ADDRESS_0)).toBe(true)

  // The person switches the Level 4 site's group off in the site info: the next connect is asked, not made again by the rule.
  const here = await enter(four)
  await withUsesPage(async (popup) => {
    await popup.locator('#uses-list .use-row .switch').first().click()
    await popup.waitForSelector('#uses-list .use-row.off')
  })
  const back = connect(here)
  const again = await waitQuestion(app)
  expect(back.settled(), 'the call waits for the person').toBe(false)
  await again.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Not now')
  expect(await back.address).toBeUndefined()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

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
