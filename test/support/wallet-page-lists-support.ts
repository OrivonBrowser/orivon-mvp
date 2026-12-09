// What the specs of the wallet page's connections, address lists and signing log share: one shell that holds a Web3 Score provider rating two hashes (Level 4 and Level 2), the build's own Account
// on the published BIP-39 test phrase (or, started with `fixtures`, the fixture Account and the fixture Ethereum Crypto), and pages that are loopback origins in developer mode; and the steps that register a Web3site, open it in a tab of its own and ask the Ethereum code for an
// address there. The provider is a loopback server, so every address a spec reads is one a wallet vector knows.
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { expect } from 'vitest'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { answerQuestion, waitQuestion } from './question-support.js'
import { launchShell } from './qa-helpers.js'
import { waitFor } from './smoke-helpers.mjs'
import { closeSiteTab, visitInNewTab } from './web3site-data-support.js'
import { closeElectron } from './launch-electron.mjs'
import { bucketFile, bucketOf, listen } from '../web3/score-provider-support.js'
import { runCode } from '../integrations/code-support.js'
import { launchFixtureWallet } from '../integrations/fixture-wallet-support.js'
import type { AppServer } from '../integrations/code-support.js'
import { registerBareSite, startAppServer } from '../integrations/use-support.js'

export const LEVEL_4 = 'sha256:' + '4d'.repeat(32)
export const LEVEL_2 = 'sha256:' + '2b'.repeat(32)
export const ETH = 'ETH_0_1'
export const SETTLE_MS = 15_000

export interface Where { readonly server: AppServer, readonly origin: string }

export interface ListsRig {
  readonly app: ElectronApplication
  readonly chrome: Page
  /** A registered Web3site whose served DDOC tree gives it `hash`, which the score provider rates. */
  readonly siteAt: (id: string, hash: string) => Promise<Where>
  /** An app server the rig closes with the shell. */
  readonly track: (server: AppServer) => void
  /** The page's `orivon.use('ETH_0_1', { groups })` and one call, started now: `settled` says whether it came to an end without anyone answering. */
  readonly connect: (where: Where, view: Page, groups?: readonly string[], fn?: string, args?: readonly unknown[]) => { readonly address: Promise<string | undefined>, readonly settled: () => boolean }
  /** Opens the site in a tab of its own, runs `work` there, and closes the tab: the wallet page is brought back to the front by the next `openWallet`. */
  readonly inTab: <T>(where: Where, work: (view: Page, tabId: string) => Promise<T>) => Promise<T>
  /** The address the site is handed with no question, or undefined when it came to a question or nothing. */
  readonly addressOf: (where: Where) => Promise<string | undefined>
  /** Connects a site that is not connected yet by answering its question, optionally with an address of its own. */
  readonly allow: (where: Where, own?: boolean) => Promise<string | undefined>
  /** The wallet page at `path`, in front, with its view drawn. */
  readonly openWallet: (path: string, heading: string) => Promise<Page>
  readonly close: () => Promise<void>
}

/** Starts the provider and the shell; `close` ends both and every server the rig holds. With `fixtures` the Account is the fixture Account and the Crypto the fixture Ethereum Crypto (`launchFixtureWallet`), and the built-in Account holds none. */
export async function startListsRig (options: { readonly fixtures?: boolean } = {}): Promise<ListsRig> {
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
  const servers: AppServer[] = []

  async function siteAt (id: string, hash: string): Promise<Where> {
    const tree = JSON.stringify({ bundleHash: hash, leaves: { '/index.html': 'sha256:' + 'c'.repeat(64) } })
    const server = await startAppServer({ '/.well-known/orivon-ddoc.json': { type: 'application/json', body: tree } })
    servers.push(server)
    await registerBareSite(app, server.origin, id)
    return { server, origin: server.origin }
  }

  function connect (where: Where, view: Page, groups: readonly string[] = ['addresses'], fn = 'getAddresses', args: readonly unknown[] = []): { readonly address: Promise<string | undefined>, readonly settled: () => boolean } {
    let done = false
    const address = runCode(where.server, view, ETH, [{ fn, args: [...args] }], { groups: [...groups] })
      .then((run) => { const step = run.steps[0]; return step?.ok === true ? (step.value as string[])[0] : undefined })
      .catch(() => undefined)
      .finally(() => { done = true })
    return { address, settled: () => done }
  }

  async function inTab<T> (where: Where, work: (view: Page, tabId: string) => Promise<T>): Promise<T> {
    const opened = await visitInNewTab(app, chrome, `${where.origin}/`)
    try {
      return await work(opened.view, opened.tabId)
    } finally {
      await closeSiteTab(app, chrome, opened.tabId, where.origin)
    }
  }

  async function addressOf (where: Where): Promise<string | undefined> {
    return await inTab(where, async (view) => {
      const asked = connect(where, view)
      expect(await waitFor(() => asked.settled(), SETTLE_MS), 'the call came to an end without a question').toBe(true)
      return await asked.address
    })
  }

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

  async function openWallet (path: string, heading: string): Promise<Page> {
    await chrome.evaluate((where) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', where) }, path)
    expect(await waitFor(() => app.windows().some((window) => window.url() === `orivon://wallet${path}` && !window.isClosed()))).toBe(true)
    const page = app.windows().find((window) => window.url() === `orivon://wallet${path}` && !window.isClosed()) as Page
    await page.waitForLoadState('load')
    await page.locator('.view h2', { hasText: new RegExp(`^${heading}$`) }).waitFor()
    return page
  }

  return {
    app,
    chrome,
    siteAt,
    track: (server) => { servers.push(server) },
    connect,
    inTab,
    addressOf,
    allow,
    openWallet,
    close: async () => {
      await endShell()
      await Promise.all(servers.map(async (server) => { await server.close() }))
      await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
    }
  }
}

/** The connected site's card in the wallet page's Connections view. */
export const siteCard = (page: Page, origin: string): Locator => page.locator('li.site', { has: page.locator('.site-name', { hasText: origin.replace('http://', '') }) })

export const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase()
