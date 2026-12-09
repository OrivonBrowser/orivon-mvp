// What the specs of how a site is connected to the built-in wallet share: a shell whose Web3 Score provider is a loopback server that rates two Web3sites (Level 4 and Level 2) and whose
// Account holds the published BIP-39 test phrase, sites opened in the tab in front, the question a connect draws read and answered, and the Uses page of the site info.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication, Page } from 'playwright'
import { expect } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { appManifest, grantApp } from '../app-behaviours/app-behaviour-support.js'
import { closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, visitInNewTab } from '../support/web3site-data-support.js'
import { bucketFile, bucketOf, listen } from '../web3/score-provider-support.js'
import { runCode } from './code-support.js'
import { launchFixtureWallet } from './fixture-wallet-support.js'
import type { AppServer } from './code-support.js'
import { closeSiteInfo, openSiteInfo, registerBareSite, startAppServer } from './use-support.js'

export const LEVEL_4 = 'sha256:' + '4d'.repeat(32)
export const LEVEL_2 = 'sha256:' + '2b'.repeat(32)
export const ETH = 'ETH_0_1'
export const ETH_ADDRESS_0 = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const WITH_ADDRESSES = ['addresses']
/** How long a connection that must not draw a question is given to settle. */
const SETTLE_MS = 15_000

export interface Where { readonly server: AppServer, readonly view: Page, readonly origin: string, readonly tabId?: string }

/** What the wallet part of the question on screen says: the address lines, the switch for an address of its own and the lists. */
export async function readWalletQuestion (panel: Page): Promise<{ facts: string[], checkbox: string, lists: Array<{ message: string, detail: string, on: boolean }> }> {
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

export const sameAddress = (a: string | undefined, b: string | undefined): boolean => a !== undefined && b !== undefined && a.toLowerCase() === b.toLowerCase()

export async function openUsesPage (popup: Page): Promise<void> {
  await popup.click('#uses-summary')
  await popup.waitForSelector('#uses-page:not([hidden]) #wallet-list')
}

export async function readWalletRow (popup: Page): Promise<{ title: string, address: string, full: string, meta: string }> {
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
export async function pickAddress (popup: Page, group: 'address-mode' | 'address-list', choice: string): Promise<void> {
  await popup.click('#wallet-list .wallet-row .link-button')
  await popup.waitForSelector('#address-page:not([hidden]) #address-mode')
  const radio = popup.locator(`#${group} .radio-row[data-choice="${choice}"]`)
  await radio.click()
  await popup.waitForSelector(`#${group} .radio-row[data-choice="${choice}"][aria-checked="true"]`)
}

export interface ConnectRig {
  readonly app: ElectronApplication
  readonly chrome: Page
  /** A registered Web3site whose served DDOC tree gives it `hash`, opened in the tab in front, or in a tab of its own when it keeps a folder (so Settings lists it to delete). */
  readonly siteAt: (id: string, hash: string, folder?: boolean) => Promise<Where>
  /** The site in front of the person again: the tab that showed it may since have shown another site, and a call runs in the page the tab shows now. */
  readonly enter: (where: Where) => Promise<Where>
  /** The page's `orivon.use('ETH_0_1', { groups })` and one `getAddresses`, started now: `settled` says whether it came to an end without anyone answering. */
  readonly connect: (where: Where) => { readonly address: Promise<string | undefined>, readonly settled: () => boolean }
  readonly allowAsked: (site: Where, options?: { own?: boolean, listAt?: number }) => Promise<{ address: string | undefined, said: Awaited<ReturnType<typeof readWalletQuestion>> }>
  readonly connectedAddress: (site: Where) => Promise<string | undefined>
  readonly withUsesPage: <T>(read: (popup: Page) => Promise<T>) => Promise<T>
  readonly clearSiteSettings: () => Promise<void>
  readonly close: () => Promise<void>
}

/**
 * Launches the shell of these specs: the score provider rates `LEVEL_4` at Level 4 and `LEVEL_2` at Level 2, developer origins are on, and native dialogs are recorded. The Account is the build's own,
 * holding the published test phrase; with `fixtures` it is the fixture Account and the Ethereum Crypto the fixture Crypto (`launchFixtureWallet`), and the built-in Account holds none.
 */
export async function launchConnectRig (options: { readonly fixtures?: boolean } = {}): Promise<ConnectRig> {
  const servers: AppServer[] = []
  /** The origin of the site the tab in front shows. */
  let inFront = ''
  const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: 'Fixture provider', bucketHexChars: 2 })]])
  for (const [id, level] of [[LEVEL_4, 4], [LEVEL_2, 2]] as const) files.set(`/score/website/${bucketOf(id)}.json`, bucketFile(id, level))
  const provider: { server: Server, port: number } = await listen((req, res) => {
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  const seedProfile = async (dir: string): Promise<void> => {
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
  }
  let endShell: () => Promise<void>
  let app: ElectronApplication
  let chrome: Page
  if (options.fixtures === true) {
    const run = await launchFixtureWallet({ seed: seedProfile })
    app = run.app
    chrome = run.chrome
    endShell = async () => { await run.close().catch(() => {}) }
  } else {
    const launched = await launchShell({ env: { ORIVON_DEV_ORIGINS: '1', ORIVON_TEST_WALLET_MNEMONIC: PHRASE }, seedProfile })
    app = launched.app
    chrome = launched.chrome
    endShell = async () => { await closeElectron(launched.app).catch(() => {}) }
  }
  await stubNativeDialogs(app)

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

  return {
    app,
    chrome,
    siteAt,
    enter,
    connect,
    allowAsked,
    connectedAddress,
    withUsesPage,
    clearSiteSettings,
    close: async () => {
      await endShell()
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
    }
  }
}
