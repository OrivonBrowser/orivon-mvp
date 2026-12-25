// A Crypto and an Address list a site offers, from install to a signature, in the real shell. A Crypto that spells an address the coin
// does not is refused when it is added and writes nothing; one that passes is added idle beside the one in use, listed as a verified
// implementation, and is asked nothing while it is idle. Making it the default asks first, and the signature that follows is built by
// it, read on the sheet from the bytes the Account signs, and verifies under the key every site already had; a Crypto that answers a
// request of another key, or a field it has no business with, ends the call and shows nothing; going back to the Crypto it replaced
// asks again and leaves every site's key where it was. An Address list is offered among the lists of a site's address, for the site
// that picks it only. The Crypto in use before the fixture is added, and the Address lists the build lists, are read from the Crypto page and from the question, so the spec names them by what
// those say; the Account is the build's own, which holds the published test phrase.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-crypto.test.ts
import { mnemonicToAccount } from 'viem/accounts'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PHRASE } from '../../src/packages/coin-lib/btc/tests/psbt-fixtures.js'
import { shortAddress } from '../../src/main/wallet/address-views.js'
import { confirmGone, pressConfirm, pressReject, readByLine, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { cryptoGroup, cryptoNames, inUseOn } from './crypto-in-use-support.js'
import type { CryptoInUse } from './crypto-in-use-support.js'
import { closeSiteInfo, openSiteInfo, registerBareSite, startAppServer } from './use-support.js'
import { BAD_ORIGIN, LISTS_ORIGIN, LISTS_SITE, LIST_PRINCIPAL, LIST_ROW, NOSTR_ORIGIN, NOSTR_PRINCIPAL, NOSTR_ROW, cryptoState, installFrom, launchCryptoRig, listState, misbehave, verifies } from './third-party-crypto-support.js'
import type { CryptoRun } from './third-party-crypto-support.js'

const NOSTR = 'NOSTR_0_1'
const ETH = 'ETH_0_1'
const NOSTR_GROUPS = ['public-key', 'sign']
const servers: AppServer[] = []
let run: CryptoRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  run = await launchCryptoRig()
  app = run.app
  chrome = run.chrome
  await stubNativeDialogs(app)
}, 180_000)

afterAll(async () => {
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await run?.close().catch(() => {})
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Site { readonly server: AppServer, view: Page, readonly origin: string }
/** The origin the tab in front shows: a call runs in the page the tab shows now, so a site is entered again when another one was shown since. */
let inFront = ''

/** A loopback Web3site holding nothing, opened in the tab in front, so its first wallet call is asked. */
async function newSite (id: string): Promise<Site> {
  const server = await startAppServer()
  servers.push(server)
  await registerBareSite(app, server.origin, id)
  inFront = server.origin
  return { server, view: await visit(app, chrome, `${server.origin}/`), origin: server.origin }
}

async function enter (site: Site): Promise<Site> {
  if (inFront !== site.origin) {
    inFront = site.origin
    site.view = await visit(app, chrome, `${site.origin}/`)
  }
  return site
}

async function start (site: Site, code: string, steps: Parameters<typeof runCode>[3], groups: readonly string[]): Promise<CodeRun> {
  const where = await enter(site)
  return await runCode(where.server, where.view, code, steps, { groups })
}

const keyOf = (done: CodeRun): string => ((done.steps[0] as { value: { hex: string } }).value).hex

/** Answers the question a site is asked for Nostr with Allow on this site, with an address of its own when `own`, and returns the key the page was given. */
async function connectNostr (site: Site, own = false): Promise<string> {
  await enter(site)
  const pending = start(site, NOSTR, [{ fn: 'getPublicKey' }], NOSTR_GROUPS)
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  if (own) await panel.locator('.q-check input').check()
  await answerQuestion(app, 'Allow on this site')
  return keyOf(await pending)
}

/** The key a connected site is given now. */
async function keyNow (site: Site): Promise<string> {
  const done = await start(site, NOSTR, [{ fn: 'getPublicKey' }], NOSTR_GROUPS)
  expect(await questionGone(app), 'a connected site is asked nothing').toBe(true)
  return keyOf(done)
}

const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed through a Crypto a site offers' }

interface Signed { readonly pubkey: string, readonly id: string, readonly sig: string, readonly content: string }

/** Signs `event` on `site`: the sheet is read, confirmed, and the event the page was given is returned with what the sheet said. */
async function sign (site: Site, content = event.content): Promise<{ signed: Signed, said: string, readBy: string, headline: string }> {
  await enter(site)
  const pending = start(site, NOSTR, [{ fn: 'signEvent', args: [{ ...event, content }] }], NOSTR_GROUPS)
  const sheet = await waitConfirm(app)
  const shown = await readConfirm(sheet)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  const step = (await pending).steps[0] as { ok: boolean, value: Signed }
  expect(step.ok, JSON.stringify(step)).toBe(true)
  return { signed: step.value, said: `${shown.headline} ${shown.payloadRows.join(' ')}`, readBy: shown.readBy, headline: shown.headline }
}

/** A signature asked for that is refused before any sheet is shown: the page learns nothing. */
async function signRefused (site: Site): Promise<void> {
  await enter(site)
  const done = await start(site, NOSTR, [{ fn: 'signEvent', args: [event] }], NOSTR_GROUPS)
  expect((done.steps[0] as { ok: boolean }).ok).toBe(false)
  expect(await confirmGone(app), 'no sheet is shown for a request the browser refused').toBe(true)
}

const group = cryptoGroup
const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })
const makeDefault = (page: Page, name: string) => row(page, name).getByRole('button', { name: `Make ${name} the default` })

/** Opens orivon://settings/integrations at `path`, drawn again from the registry, runs `work` on it and closes its tab, so the tab of the site in front shows again. */
async function onIntegrations<T> (path: string, ready: string, work: (page: Page) => Promise<T>): Promise<T> {
  const page = await openIntegrations(app, chrome, path)
  await page.waitForSelector(ready)
  await page.reload()
  await page.waitForSelector(ready)
  const tab = await activeTabId(chrome)
  try {
    return await work(page)
  } finally {
    await closeSiteTab(app, chrome, tab, 'orivon://settings')
  }
}

const CRYPTO_PAGE = '.type-title:text-is("Crypto")'
const LISTS_PAGE = '.type-title:text-is("Address lists")'

/** The Crypto in use for Nostr before the fixture is added, and the names the page lists for Nostr then, both read from the page. */
let own: CryptoInUse = { name: '', host: '' }
let before: string[] = []
let siteA: Site
let siteB: Site
const keys: { a: string, b: string } = { a: '', b: '' }

it('refuses a Crypto that spells a Nostr address the coin does not and adds one that passes idle beside the Crypto in use, as a verified implementation', async () => {
  await onIntegrations('/type/crypto', CRYPTO_PAGE, async (page) => {
    own = await inUseOn(page, NOSTR)
    before = await cryptoNames(page, NOSTR)
  })
  expect(own.name, 'one Crypto is in use for Nostr before the fixture is added').not.toBe('')
  expect(before, 'the Crypto in use is one of those listed').toContain(own.name)
  const bad = await installFrom(app, BAD_ORIGIN, ['nostr'])
  expect(bad.outcome, JSON.stringify(bad)).not.toBe('installed')
  expect(JSON.stringify(bad)).toMatch(/Test Nostr did not pass the tests for NOSTR_0_1: \d+ of \d+ failed/)
  await onIntegrations('/type/crypto', CRYPTO_PAGE, async (page) => {
    expect(await cryptoNames(page, NOSTR), 'a Crypto that failed is not added').toEqual(before)
  })

  const good = await installFrom(app, NOSTR_ORIGIN, ['nostr'])
  expect(good.outcome, JSON.stringify(good)).toBe('installed')
  await onIntegrations('/type/crypto', CRYPTO_PAGE, async (page) => {
    expect(await cryptoNames(page, NOSTR)).toEqual([...before, 'Test Nostr'])
    expect(await inUseOn(page, NOSTR), 'the Crypto in use is the one that was').toEqual(own)
    expect(await row(page, 'Test Nostr').locator('.row-idle').textContent()).toBe('Idle')
    expect(await row(page, 'Test Nostr').locator('.row-verified').textContent()).toBe('Verified implementation')
    expect(await makeDefault(page, 'Test Nostr').count()).toBe(1)
  })
  await onIntegrations(entryPath(NOSTR_ROW), '#section-provides .verification', async (detail) => {
    expect(await detail.locator('#section-provides .verification').textContent()).toMatch(/^Verified implementation · \d+ tests passed at install$/)
  })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('answers a connected site from the Crypto in use while the added one is idle: it is asked nothing', async () => {
  siteA = await newSite('crypto-a')
  siteB = await newSite('crypto-b')
  keys.a = await connectNostr(siteA)
  keys.b = await connectNostr(siteB, true)
  expect(keys.a).toMatch(/^[0-9a-f]{64}$/)
  expect(keys.b, 'a site that asked for an address of its own was given one').not.toBe(keys.a)

  const { signed, said, readBy } = await sign(siteA)
  expect(said).toContain(event.content)
  expect(readBy, 'the sheet names the Crypto in use that read the request, as an installed one').toMatch(readByLine(own.name))
  expect(signed.pubkey).toBe(keys.a)
  expect(verifies(signed.sig, signed.id, signed.pubkey)).toBe(true)
  const asked = await cryptoState(app, NOSTR_PRINCIPAL)
  expect(asked.calls, 'an idle Crypto gets no call').toEqual({ addressFromKey: 0, prepare: 0, read: 0, finish: 0 })
}, QA_TEST_TIMEOUT_MS)

it('asks before it replaces the Crypto in use, changes nothing on Keep, and on Replace builds the next signature with the same keys for every site', async () => {
  await onIntegrations('/type/crypto', CRYPTO_PAGE, async (page) => {
    await makeDefault(page, 'Test Nostr').click()
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    const said = await readQuestion(panel)
    expect(said.title.startsWith(`Replace your Nostr support from ${own.name} with Test Nostr from `), said.title).toBe(true)
    expect(said.message).toContain(`${own.name} stays installed but idle`)
    expect(said.message).toContain('Integrations > Crypto')
    expect(said.buttons.map((label) => label.replace(/\s*\(.*\)$/, ''))).toEqual([`Keep ${own.name}`, 'Replace'])
    await answerQuestion(app, `Keep ${own.name}`)
    // The page always holds a second, hidden error banner (the kept list), so the notice is the one that is not it.
    await page.locator('.banner.error:not(.blocked):not([hidden])').waitFor()
    expect(await page.locator('.banner.error:not(.blocked)').textContent()).toBe(`${own.name} stays as it was: you did not replace it.`)
    expect(await row(page, own.name).locator('.default-badge').textContent()).toBe('Default')

    await makeDefault(page, 'Test Nostr').click()
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row(page, 'Test Nostr').locator('.default-badge').count()) === 1)).toBe(true)
    expect(await row(page, own.name).locator('.row-idle').textContent()).toBe('Idle')
    expect(await group(page, NOSTR).locator('.back-to').count(), 'the group offers the way back to the Crypto that shipped').toBe(1)
  })
  // Before it asked, the browser re-derived the address of the sites connected to the coin and found them unchanged.
  const replaced = (await cryptoState(app, NOSTR_PRINCIPAL)).calls
  expect(replaced.addressFromKey).toBeGreaterThan(0)
  expect(replaced.prepare, 'nothing was signed through it yet').toBe(0)
  expect(await keyNow(siteA)).toBe(keys.a)
  expect(await keyNow(siteB)).toBe(keys.b)

  const before = (await cryptoState(app, NOSTR_PRINCIPAL)).calls
  const { signed, said: sheet, readBy, headline } = await sign(siteA, 'signed under the rules of Test Nostr')
  expect(sheet, 'the sheet shows what the Crypto read of the event').toContain('signed under the rules of Test Nostr')
  expect(headline, 'the headline is the Crypto\'s own words').toContain('Test Nostr reads a note')
  expect(readBy, 'the sheet names the Crypto that read the request, not the browser\'s own').toContain('Read by Test Nostr')
  expect(signed.pubkey).toBe(keys.a)
  expect(verifies(signed.sig, signed.id, signed.pubkey)).toBe(true)
  const after = (await cryptoState(app, NOSTR_PRINCIPAL)).calls
  expect([after.prepare - before.prepare, after.read - before.read, after.finish - before.finish], 'one signature is prepared, read and finished once').toEqual([1, 1, 1])
}, QA_TEST_TIMEOUT_MS * 2)

it('draws the chips the Crypto answered as its own quoted words in the box that names it, and never as the browser\'s own pills', async () => {
  const theirs = [1, 2, 3, 4].map((number) => `Test Nostr warns ${String(number)}`)
  await misbehave(app, NOSTR_PRINCIPAL, { chips: true })
  try {
    await enter(siteA)
    const pending = start(siteA, NOSTR, [{ fn: 'signEvent', args: [{ ...event, content: 'a request the Crypto warns of' }] }], NOSTR_GROUPS)
    const sheet = await waitConfirm(app)
    const shown = await readConfirm(sheet)
    expect(shown.readBy, 'the sheet names the Crypto that read the request').toContain('Read by Test Nostr')
    expect(shown.saidBy, 'the Crypto\'s chips sit in the box that says whose words they are').toBe('Said by Test Nostr')
    expect(shown.saidChips, 'every chip the Crypto answered, verbatim, as a quoted line of that box').toEqual(theirs)
    expect(shown.chips, 'none of them is a pill: a pill is only ever the browser\'s own flag, and this request raises none').toEqual([])
    expect(shown.headline, 'the Crypto\'s own title stays its quote').toContain('Test Nostr reads a note')
    await pressReject(sheet)
    expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
    await pending.catch(() => undefined)
  } finally {
    await misbehave(app, NOSTR_PRINCIPAL, { chips: false })
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('ends a call whose request names another key or carries a field the standard does not have, and shows the person nothing', async () => {
  await misbehave(app, NOSTR_PRINCIPAL, { otherPath: true })
  await signRefused(siteA)
  await misbehave(app, NOSTR_PRINCIPAL, { otherPath: false, extraField: true })
  await signRefused(siteA)
  await misbehave(app, NOSTR_PRINCIPAL, { extraField: false })
  const { signed } = await sign(siteA, 'an honest answer again')
  expect(signed.pubkey).toBe(keys.a)
  expect(verifies(signed.sig, signed.id, signed.pubkey)).toBe(true)
}, QA_TEST_TIMEOUT_MS * 2)

it('shows a request the Crypto could not read as one the browser cannot read, naming nobody as its reader', async () => {
  await misbehave(app, NOSTR_PRINCIPAL, { noFacts: true })
  await enter(siteA)
  const pending = start(siteA, NOSTR, [{ fn: 'signEvent', args: [{ ...event, content: 'a request nobody read' }] }], NOSTR_GROUPS)
  const sheet = await waitConfirm(app)
  const shown = await readConfirm(sheet)
  expect(shown.readBy, 'no one is named as the reader of what nobody read').toBe('')
  expect(shown.headline).toBe('The browser cannot read this request')
  expect(shown.risk).toBe('Severe')
  await pressReject(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  await pending.catch(() => undefined)
  await misbehave(app, NOSTR_PRINCIPAL, { noFacts: false })
}, QA_TEST_TIMEOUT_MS * 2)

it('goes back to the Crypto it replaced by the same question, and no site\'s key moves', async () => {
  await onIntegrations('/type/crypto', CRYPTO_PAGE, async (page) => {
    await makeDefault(page, own.name).click()
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    expect((await readQuestion(panel)).title).toMatch(new RegExp(`^Replace your Nostr support from Test Nostr from \\S+ with ${own.name}\\?$`))
    await answerQuestion(app, 'Replace')
    expect(await waitFor(async () => (await row(page, own.name).locator('.default-badge').count()) === 1)).toBe(true)
    expect(await row(page, 'Test Nostr').locator('.row-idle').textContent()).toBe('Idle')
    expect(await group(page, NOSTR).locator('.back-to').count()).toBe(0)
  })
  const before = (await cryptoState(app, NOSTR_PRINCIPAL)).calls
  expect(await keyNow(siteA)).toBe(keys.a)
  expect(await keyNow(siteB)).toBe(keys.b)
  const { signed, readBy } = await sign(siteB, 'signed by the built-in rules again')
  expect(readBy, 'the Crypto that was in use reads again and is named as an installed one').toMatch(readByLine(own.name))
  expect(signed.pubkey).toBe(keys.b)
  expect(verifies(signed.sig, signed.id, signed.pubkey)).toBe(true)
  expect((await cryptoState(app, NOSTR_PRINCIPAL)).calls, 'the idle Crypto is asked nothing again').toEqual(before)
  expect(mainOutput(app)).not.toContain('uncaught exception')
}, QA_TEST_TIMEOUT_MS)

// ---- the Address list ----

const LIST_ADDRESS = mnemonicToAccount(PHRASE, { accountIndex: 0, changeIndex: 1, addressIndex: 0 }).address
const MAIN_ADDRESS = mnemonicToAccount(PHRASE).address
const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase()

interface Offered { readonly message: string, readonly detail: string, readonly on: boolean }

async function readLists (panel: Page): Promise<Offered[]> {
  return await panel.evaluate(() => Array.from(document.querySelectorAll('.q .q-option'), (option) => ({
    message: option.querySelector('.q-option-message')?.textContent ?? '',
    detail: option.querySelector('.q-option-detail')?.textContent ?? '',
    on: option.classList.contains('on')
  })))
}

/** The address a site is given for Ethereum now, asked on its own page. */
async function ethAddress (site: Site): Promise<string | undefined> {
  const done = await start(site, ETH, [{ fn: 'getAddresses' }], ['addresses'])
  const step = done.steps[0]
  return step?.ok === true ? (step.value as string[])[0] : undefined
}

/** Connects `site` to Ethereum, picks the list named `pick` when given, and returns what the question offered and the address the page was given. */
async function connectEth (site: Site, pick?: string): Promise<{ lists: Offered[], address: string | undefined }> {
  await enter(site)
  const asked = ethAddress(site)
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const lists = await readLists(panel)
  if (pick !== undefined) await panel.locator('.q .q-option', { hasText: pick }).click()
  await answerQuestion(app, 'Allow on this site')
  return { lists, address: await asked }
}

it('adds an Address list as a path template and offers it among the lists of an address, for the site that picks it only', async () => {
  let listed: string[] = []
  const installed = await installFrom(app, LISTS_ORIGIN, ['addresses'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  await onIntegrations('/type/address-list', LISTS_PAGE, async (page) => {
    listed = await cryptoNames(page, ETH)
    expect(listed).toContain('Test addresses')
    expect(listed.filter((name) => name !== 'Test addresses'), 'the build lists Address lists of its own beside the fixture').not.toEqual([])
    // A row of an Address list says the path it derives along ahead of where it comes from (`rowWords`), the fixture's template without its braces.
    expect(await row(page, 'Test addresses').locator('.row-origin').textContent()).toBe(`m/44'/60'/0'/1/i · ${LISTS_SITE}`)
    expect(await row(page, 'Test addresses').locator('.row-verified').textContent()).toBe('Verified implementation')
  })
  const builtInLists = listed.filter((name) => name !== 'Test addresses')
  expect((await listState(app, LIST_PRINCIPAL)).calls.describe, 'the browser asked the list what it derives').toBeGreaterThan(0)

  // A site picks the list in its question and is given the address at the template's first index.
  const picked = await newSite('crypto-list-picked')
  const first = await connectEth(picked, 'Test addresses')
  expect(first.lists.map((list) => list.message.replace(/ \(default\)$/, ''))).toEqual(expect.arrayContaining([...builtInLists, 'Test addresses']))
  expect(first.lists.find((list) => list.message === 'Test addresses')?.detail).toBe(shortAddress(LIST_ADDRESS))
  expect(same(first.address, LIST_ADDRESS), `the page was given ${String(first.address)}`).toBe(true)

  // Two sites keep the main address; one of them moves to the list from its site info, and only that one moves.
  const keeps = await newSite('crypto-list-keeps')
  expect(same((await connectEth(keeps)).address, MAIN_ADDRESS)).toBe(true)
  const moves = await newSite('crypto-list-moves')
  expect(same((await connectEth(moves)).address, MAIN_ADDRESS)).toBe(true)
  const popup = await openSiteInfo(app, chrome)
  try {
    await popup.click('#uses-summary')
    await popup.waitForSelector('#uses-page:not([hidden]) #wallet-list')
    await popup.click('#wallet-list .wallet-row .link-button')
    await popup.waitForSelector('#address-page:not([hidden]) #address-mode')
    const choice = popup.locator(`#address-list .radio-row[data-choice="${LIST_ROW}"]`)
    await choice.waitFor()
    expect((await choice.locator('.radio-detail').textContent())?.trim()).toBe(shortAddress(LIST_ADDRESS))
    await choice.click()
    await popup.waitForSelector(`#address-list .radio-row[data-choice="${LIST_ROW}"][aria-checked="true"]`)
  } finally {
    await closeSiteInfo(app, popup)
    await chrome.waitForTimeout(400)
  }
  expect(same(await ethAddress(moves), LIST_ADDRESS)).toBe(true)
  expect(same(await ethAddress(picked), LIST_ADDRESS)).toBe(true)
  expect(same(await ethAddress(keeps), MAIN_ADDRESS), 'a site that never chose the list keeps the main address').toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
  expect(mainOutput(app)).not.toContain('uncaught exception')
}, QA_TEST_TIMEOUT_MS * 3)
