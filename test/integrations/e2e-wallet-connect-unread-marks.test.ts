// How a site is connected to the built-in wallet while the file that holds what the person switched off holds a record this build cannot
// read. A site the person's Web3 Score provider rates Level 4 is not connected without a question then, the question has no Allow on this
// site and says why, an answer holds for this time only, so the next connect is asked again, the record stays in the file as it was
// written, and the report page lists how many records are kept. A site whose own record carries a key this build does not know is
// asked too, and a switch-off the person makes for a site while the file keeps an item for it is written beside the item. A Clear data of site settings over a file that cannot be read at all is told in Settings as written down. The score provider is a loopback server; the page is a loopback origin in
// developer mode; the Account is the fixture Account of test/apps/integrations/test-account/ (it holds no key: the spec gives it the public key of a device) and the Crypto that spells its address is
// the fixture Ethereum Crypto of a site (test/apps/integrations/eth-crypto-fixture/), installed and made the Ethereum Crypto in each launch that asks a question.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-wallet-connect-unread-marks.test.ts
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { getAddress } from 'viem'
import { shortAddress } from '../../src/main/wallet/address-views.js'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { closeSiteTab, visitInNewTab } from '../support/web3site-data-support.js'
import { bucketFile, bucketOf, listen } from '../web3/score-provider-support.js'
import { grantCode, runCode } from './code-support.js'
import type { AppServer } from './code-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import { ethCryptoState, installEthCrypto } from './eth-crypto-support.js'
import { FIXTURE_ACCOUNT_NAME, WAIT_ORIGIN, WAIT_PRINCIPAL, WAIT_SITE, installFrom, launchAccountRig } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { DEVICE_ADDRESS, giveDeviceKey } from './third-party-account-series-support.js'

const LEVEL_4 = 'sha256:' + '4d'.repeat(32)
const ETH = 'ETH_0_1'
/** The address of the device's key, spelled as the installed Crypto spells it. */
const ETH_ADDRESS_0 = getAddress(DEVICE_ADDRESS)
/** A record of a form this build does not know: it names no site that can be told, so no site's switch-offs are known. */
const UNREAD_RECORD = '{"principal":"future:somebody","code":"ETH_0_1","connectedAt":1,"how":"asked","switchedOff":["sign"],"since":"a later build"}'

const SHOP = 'https://shop.example'
/** An item of the file that names a non-local site and is in a form this build does not know. */
const UNREAD_SHOP_ITEM = `{"principal":"${SHOP}","code":"ETH_0_1","connectedAt":1,"how":"trusted","switchedOff":[],"since":"a later build"}`

let run: AccountRun
let app: ElectronApplication
let chrome: Page
let provider: { server: Server, port: number }
let server: AppServer
let userData = ''

/** The profile a launch starts with: the person's Web3 Score provider and a connections file that holds `records`. */
const seedProfile = (records: string) => async (dir: string): Promise<void> => {
  await mkdir(join(dir, 'wallet'), { recursive: true })
  await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.scoreProvider': `http://127.0.0.1:${String(provider.port)}/score` } }))
  await writeFile(join(dir, 'wallet', 'connections.json'), `{"version":1,"records":[${records}]}`)
}

/** Starts the shell on a profile seeded with `records`, and installs the fixture Account and the fixture Ethereum Crypto, which is made the one that answers Ethereum. */
async function launchWithFixtures (records: string): Promise<AccountRun> {
  const launched = await launchAccountRig({ ethCrypto: true, seed: seedProfile(records) })
  try {
    await stubNativeDialogs(launched.app)
    const installed = await installFrom(launched.app, WAIT_ORIGIN, ['keys'])
    expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
    // The wallet holds an Account to the key it answered first for a path, so the key the device has is given before anything reads it.
    await giveDeviceKey(launched.app, WAIT_PRINCIPAL)
    await installEthCrypto(launched.app, launched.chrome)
    expect((await ethCryptoState(launched.app)).behaviour, 'the installed Crypto answers, honestly').toMatchObject({ wrongAddress: false })
    return launched
  } catch (error) {
    await launched.close().catch(() => {})
    throw error
  }
}

beforeAll(async () => {
  provider = await listen((req, res) => {
    const files = new Map<string, string>([['/score/provider.json', JSON.stringify({ standard: 'orivon-web3-score/1', name: 'Fixture provider', bucketHexChars: 2 })], [`/score/website/${bucketOf(LEVEL_4)}.json`, bucketFile(LEVEL_4, 4)]])
    const body = files.get(req.url ?? '')
    if (body === undefined) res.writeHead(404).end()
    else res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  run = await launchWithFixtures(UNREAD_RECORD)
  app = run.app
  chrome = run.chrome
  userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  await stubNativeDialogs(app)
  const tree = JSON.stringify({ bundleHash: LEVEL_4, leaves: { '/index.html': 'sha256:' + 'c'.repeat(64) } })
  server = await startAppServer({ '/.well-known/orivon-ddoc.json': { type: 'application/json', body: tree } })
  await registerBareSite(app, server.origin, 'wallet-unread-marks')
}, 180_000)

afterAll(async () => {
  await run?.close().catch(() => {})
  await server?.close()
  if (provider !== undefined) await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The page's `orivon.use('ETH_0_1', { groups: ['addresses'] })` and one `getAddresses`, started now; a question answered Not now rejects it. */
function connect (view: Page): { readonly address: Promise<string | undefined>, readonly settled: () => boolean } {
  let done = false
  const address = runCode(server, view, ETH, [{ fn: 'getAddresses' }], { groups: ['addresses'] })
    .then((run) => { const step = run.steps[0]; return step?.ok === true ? (step.value as string[])[0] : undefined })
    .catch(() => undefined)
    .finally(() => { done = true })
  return { address, settled: () => done }
}

it('[app:eth-0-1-connect-asks-while-switch-offs-are-unread] asks a Level 4 site while a record of the connections file cannot be read, offers only this time, asks again next time, keeps the record as written, and lists it in the report', async () => {
  const { view, tabId } = await visitInNewTab(app, chrome, `${server.origin}/`)

  const first = connect(view)
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  expect(first.settled(), 'a Level 4 site waits for the person while a switch-off cannot be read').toBe(false)
  // Two Accounts could answer: the person picks the installed one, and the question names the address the site would be given from it.
  await panel.locator('.q .q-option').filter({ hasText: FIXTURE_ACCOUNT_NAME }).first().click()
  const said = await readQuestion(panel)
  expect(said.buttons).toEqual(['Not now', 'Only this time'])
  expect(said.detail).toContain('cannot tell which connections you switched off for this site')
  expect(said.detail).toContain('holds for this time only')
  expect(said.picked).toBe(FIXTURE_ACCOUNT_NAME)
  expect(await panel.locator('.q .q-option').allInnerTexts(), 'the question names the address the site would be given').toContain(`${FIXTURE_ACCOUNT_NAME}\n${WAIT_SITE} · ${shortAddress(ETH_ADDRESS_0)}`)
  await answerQuestion(app, 'Only this time')
  expect((await first.address)?.toLowerCase()).toBe(ETH_ADDRESS_0.toLowerCase())
  expect((await ethCryptoState(app)).calls.addressFromKey, 'the address the page was given was spelled by the installed Crypto').toBeGreaterThan(0)

  const text = await readFile(join(userData, 'wallet', 'connections.json'), 'utf8')
  expect(text, 'the record this build cannot read is in the file as it was written').toContain(UNREAD_RECORD)

  // The report page opens in a tab of its own, so the site's tab is still on the site.
  await clickAddressBarRetrying(chrome, 'orivon://report/')
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://report') && !w.isClosed()))).toBe(true)
  const report = app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed()) as Page
  await report.waitForSelector('#report-crash')
  expect(await waitFor(async () => (await report.locator('#report-crash optgroup[label="Noticed this session"] option').allTextContents()).some((label) => /keeps 1 item of the connections file it does not use\. No site is connected on its own/.test(label) && label.includes('(wallet,')))).toBe(true)

  // Closing the site's tab ends the visit, and with it what was given for this time only: nothing was kept, so the next visit is asked again.
  await closeSiteTab(app, chrome, tabId, server.origin)
  const again = connect((await visitInNewTab(app, chrome, `${server.origin}/`)).view)
  await waitQuestion(app)
  expect(again.settled(), 'an answer for this time only is not remembered').toBe(false)
  await answerQuestion(app, 'Not now')
  expect(await again.address).toBeUndefined()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

/** The wallet page, opened on `path`. */
async function openWallet (shell: ElectronApplication, window: Page, path: string): Promise<Page> {
  await window.evaluate((at) => { (globalThis as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('wallet', at) }, path)
  expect(await waitFor(() => shell.windows().some((w) => w.url().startsWith('orivon://wallet') && !w.isClosed()))).toBe(true)
  const page = shell.windows().find((w) => w.url().startsWith('orivon://wallet') && !w.isClosed()) as Page
  await page.waitForLoadState('load')
  await page.locator('.view h2').waitFor()
  return page
}

const walletAsk = async (page: Page, command: object): Promise<Record<string, unknown>> =>
  await page.evaluate(async (sent) => await (globalThis as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('wallet', sent), command) as Record<string, unknown>

it('[app:eth-0-1-connect-asks-for-a-site-whose-record-has-a-key-it-does-not-know] asks a Level 4 site whose own record carries a key this build does not know, offers only this time with the reason, and gives the page no address when the answer is Not now', async () => {
  // The first launch has done its part; a second one holds a record for the page's own origin with a mark in a key of a later build.
  await run.close().catch(() => {})
  const record = `{"principal":"${server.origin}","code":"ETH_0_1","connectedAt":1,"how":"level-4","switchedOff":[],"paused":true}`
  const second = await launchWithFixtures(record)
  try {
    await registerBareSite(second.app, server.origin, 'wallet-unknown-key')
    const { view } = await visitInNewTab(second.app, second.chrome, `${server.origin}/`)
    const asking = connect(view)
    const panel = await waitQuestion(second.app)
    await panel.waitForSelector('.q:not(.arming)')
    expect(asking.settled(), 'a Level 4 site waits for the person while a key of its record may hold a switch-off').toBe(false)
    const said = await readQuestion(panel)
    expect(said.buttons).toEqual(['Not now', 'Only this time'])
    expect(said.detail).toContain('cannot tell which connections you switched off for this site')
    await answerQuestion(second.app, 'Not now')
    expect(await asking.address).toBeUndefined()
    expect(await noNativeDialogs(second.app)).toEqual([])
  } finally {
    await second.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:eth-0-1-switch-off-is-written-beside-a-record-it-cannot-read] writes the switch-off of a non-local site into the file beside the item the file keeps for it, so a version that reads the item finds two records of the site and code, one read and the other a repeat', async () => {
  const third = await launchShell({
    env: { ORIVON_DEV_ORIGINS: '1' },
    seedProfile: async (dir: string) => {
      await mkdir(join(dir, 'wallet'), { recursive: true })
      await writeFile(join(dir, 'wallet', 'connections.json'), `{"version":1,"records":[${UNREAD_SHOP_ITEM}]}`)
    }
  })
  try {
    const dir = await third.app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    await registerBareSite(third.app, SHOP, 'wallet-switch-off-beside')
    await grantCode(third.app, SHOP, ETH, ['addresses'])
    const page = await openWallet(third.app, third.chrome, '/connections')
    await page.waitForSelector('.unread')
    expect(await page.locator('.unread-items li').allTextContents()).toEqual([`${SHOP} is in a form this version does not know`])

    expect(await walletAsk(page, { type: 'connections.turnOff', origin: SHOP })).toEqual({ ok: true })

    const text = await readFile(join(dir, 'wallet', 'connections.json'), 'utf8')
    expect(text, 'the item this build cannot read is in the file as it was written').toContain(UNREAD_SHOP_ITEM)
    const records = (JSON.parse(text) as { records: Array<Record<string, unknown>> }).records
    const mine = records.filter((each) => each['principal'] === SHOP && each['code'] === ETH && each['how'] === 'asked')
    expect(mine, 'the switch-off is a record of its own beside the item').toHaveLength(1)
    expect(mine[0]?.['switchedOff']).toContain('addresses')
    // The version that reads what this one could not finds the item and the switch-off as two records of the site and code: it reads one and keeps the other as a repeat, and the site's marks stay unknown whichever it reads.
    const later = (JSON.parse(text.replace('"trusted"', '"asked"')) as { records: Array<Record<string, unknown>> }).records.filter((each) => each['principal'] === SHOP && each['code'] === ETH)
    expect(later).toHaveLength(2)
    expect(later.map((each) => (each['switchedOff'] as string[]).includes('addresses')).sort()).toEqual([false, true])
  } finally {
    await closeElectron(third.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('says in Settings that a Clear data of site settings was written down, not that it failed, while the connections file cannot be read', async () => {
  const fourth = await launchShell({
    seedProfile: async (dir: string) => {
      await mkdir(join(dir, 'wallet'), { recursive: true })
      await writeFile(join(dir, 'wallet', 'connections.json'), '{"version":2,"records":[]}')
    }
  })
  try {
    const dir = await fourth.app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    await fourth.chrome.evaluate(() => { (globalThis as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
    expect(await waitFor(() => fourth.app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
    const settings = fourth.app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
    await settings.click('a.nav-item:has-text("Privacy")')
    await settings.locator('.clear-option', { hasText: 'Site settings and permissions' }).waitFor()
    await settings.locator('.clear-history input').uncheck()
    await settings.locator('.clear-option', { hasText: 'Site settings and permissions' }).locator('input').check()
    await settings.click('.clear-actions .btn.danger')
    await settings.click('.clear-actions .btn.danger.armed')
    await settings.waitForFunction(() => /^Cleared\./.test(document.querySelector('.clear-actions p')?.textContent ?? ''))

    const said = (await settings.locator('.clear-actions p').textContent()) ?? ''
    expect(said).toContain('Written down to be cleared at the first start that can read the file that holds them')
    expect(said).toContain('which sites are connected to your wallet')
    expect(said).not.toContain('Could not')
    const owed = JSON.parse(await readFile(join(dir, 'wallet', 'connections-owed.json'), 'utf8')) as { origins: string[] }
    expect(owed.origins).toHaveLength(1)
    expect(owed.origins[0]).toMatch(/^every-site @\d+$/)
    expect(await readFile(join(dir, 'wallet', 'connections.json'), 'utf8')).toBe('{"version":2,"records":[]}')
  } finally {
    await closeElectron(fourth.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
