// An installed Crypto in a private window follows its own 'Allow in private windows' switch, which is off until the person turns it on in
// a normal window. The browser's own Crypto is a row a packet of the build adds, which a private window runs only when its switch is on and
// it is the one in use (a fixture packet stands for it here, listed beside the build's own), and a private window chooses nothing: its
// Integrations page offers no Make default on a Crypto, so the choice is made in a normal window and each switch is turned on there, as a
// person does (the helper that writes the profile's file stands for that switch). The rows a private window needs besides, to open the
// Account's site at its name and to list its keys, are the build's own name resolvers and address lists, read from the profile by type.
// The profile is launched four times over one set of sites: normally, where an Account and a Crypto are installed and a site connects to
// the Account while the browser's own Crypto is the one in use; as a private window with the Account let in and the Crypto kept out, where
// the browser's own Crypto answers, has no Make default and a signature verifies under the key the Account has in the normal window;
// normally again, where the installed Crypto is made the default; and as a private window with the Crypto let in too, where its copy
// answers and its host is the one that is asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-crypto-private.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { testCryptoSiteFiles } from '../apps/integrations/crypto-fixture/site.mjs'
import { isPacketRow } from '../support/preinstalled-packets.js'
import { confirmGone, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { asOwnWallet, listFixtureSite, writeListing } from './preinstalled-support.js'
import type { Listing } from './preinstalled-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import { KEYS_ORIGIN, NOSTR_ORIGIN, NOSTR_PRINCIPAL, NOSTR_ROW, cryptoState, installFrom, launchCryptoApp, startCryptoSites, verifies } from './third-party-crypto-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'

const GROUPS = ['public-key', 'sign']
const KEYS_ROW = `${KEYS_ORIGIN}#keys`
/** The browser's own Crypto of this spec: a packet that answers `NOSTR_0_1` as the fixture Crypto does, under a name of its own, listed beside the packets the build carries. */
const BUILT_IN_SITE = 'builtin-crypto.eth'
const BUILT_IN_ORIGIN = `https://${BUILT_IN_SITE}`
const BUILT_IN_FOLDER = 'fixturecrypto'
const BUILT_IN_NAME = 'Built-in Nostr'
const BUILT_IN_ROW = `${BUILT_IN_ORIGIN}#nostr`
const BUILT_IN_PRINCIPAL = `integration:${BUILT_IN_ORIGIN}#nostr`
const BUILT_IN_OWNER = { kind: 'owner' as const, owner: `0x${'a1'.repeat(20)}` }
const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed in a private window' }

let rig: Rig | undefined
let server: AppServer | undefined
let listing: Listing | undefined
const open: ElectronApplication[] = []

afterAll(async () => {
  for (const app of open) await closeElectron(app).catch(() => {})
  await server?.close()
  await rig?.close()
  listing?.dispose()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Launched { readonly app: ElectronApplication, readonly chrome: Page, view: Page }

/** A launch of the shell on the rig's profile `reuse` (a new one when absent), with the site opened in the tab in front. */
async function launch (reuse: string | undefined, args: readonly string[]): Promise<Launched> {
  if (rig === undefined || server === undefined || listing === undefined) throw new Error('the rig is not started')
  const app = await launchCryptoApp(rig, { ...(reuse === undefined ? {} : { reuse }), args, env: listing.env })
  open.push(app)
  await stubNativeDialogs(app)
  const chrome = findChrome(app)
  await registerBareSite(app, server.origin, 'crypto-private')
  return { app, chrome, view: await visit(app, chrome, `${server.origin}/`) }
}

/** Ends a launch and keeps its profile for the next. */
async function leave (launched: Launched): Promise<string> {
  const dir = profileDirOf(launched.app) ?? ''
  await closeElectron(launched.app, { keepProfile: true })
  open.splice(open.indexOf(launched.app), 1)
  return dir
}

/** Asks for the Nostr key from the site, answers the question Allow on this site (picking the Account at `pick` when it is given), and returns what the page saw. */
async function connect (launched: Launched, pick?: number): Promise<CodeRun> {
  if (server === undefined) throw new Error('the rig is not started')
  const pending = runCode(server, launched.view, 'NOSTR_0_1', [{ fn: 'getPublicKey' }], { groups: GROUPS })
  const panel = await waitQuestion(launched.app)
  await panel.waitForSelector('.q:not(.arming)')
  if (pick !== undefined) await panel.locator('.q .q-option').nth(pick).click()
  await answerQuestion(launched.app, 'Allow on this site')
  return await pending
}

const keyOf = (done: CodeRun): string => ((done.steps[0] as { value: { hex: string } }).value).hex

/** Signs the event on the site and returns the event the page was given. */
async function sign (launched: Launched): Promise<{ pubkey: string, id: string, sig: string }> {
  if (server === undefined) throw new Error('the rig is not started')
  const signing = runCode(server, launched.view, 'NOSTR_0_1', [{ fn: 'signEvent', args: [event] }], { groups: GROUPS })
  const sheet = await waitConfirm(launched.app)
  const shown = await readConfirm(sheet)
  expect(`${shown.headline} ${shown.payloadRows.join(' ')}`).toContain(event.content)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(launched.app), 20_000)).toBe(true)
  const step = (await signing).steps[0] as { ok: boolean, value: { pubkey: string, id: string, sig: string } }
  expect(step.ok, JSON.stringify(step)).toBe(true)
  return step.value
}

/** The names of the Cryptos listed for Nostr, which one reads Default, and how many Make default buttons the page offers, on the page of the launch. */
async function nostrRows (launched: Launched): Promise<{ names: string[], isDefault: string, makeDefaultButtons: number }> {
  const page = await openIntegrations(launched.app, launched.chrome, '/type/crypto')
  await page.waitForSelector('.type-title:text-is("Crypto")')
  await page.reload()
  await page.waitForSelector('.type-title:text-is("Crypto")')
  const tab = await activeTabId(launched.chrome)
  try {
    const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: 'NOSTR_0_1' }) })
    return {
      names: await group.locator('.irow .row-name').allTextContents(),
      isDefault: (await group.locator('.irow', { has: page.locator('.default-badge') }).locator('.row-name').textContent()) ?? '',
      makeDefaultButtons: await group.getByRole('button', { name: /^Make .* the default$/ }).count()
    }
  } finally {
    await closeSiteTab(launched.app, launched.chrome, tab, 'orivon://settings')
  }
}

/** In a normal window, makes the Crypto named `name` the one that answers Nostr, answering the question the press asks. */
async function makeDefault (launched: Launched, name: string): Promise<void> {
  const page = await openIntegrations(launched.app, launched.chrome, '/type/crypto')
  await page.waitForSelector('.type-title:text-is("Crypto")')
  const tab = await activeTabId(launched.chrome)
  await page.locator('.irow', { hasText: name }).getByRole('button', { name: `Make ${name} the default` }).click()
  await answerQuestion(launched.app, 'Replace')
  expect(await waitFor(async () => (await page.locator('.irow', { hasText: name }).locator('.default-badge').count()) === 1), `${name} is the default once the person made it so`).toBe(true)
  await closeSiteTab(launched.app, launched.chrome, tab, 'orivon://settings')
}

/** The ids of the rows the build's own packets added to the profile `profile` (not running) whose declaration is one of `types`. */
function packetRowsOfType (profile: string, types: readonly string[]): string[] {
  return [...new Set(readInstalledEntries(profile).filter((entry) => isPacketRow(entry) && entry.declaration !== undefined && types.includes(entry.declaration.type)).map((entry) => entry.id))]
}

/** The files of the browser's own Crypto of this spec: the fixture Crypto under the name and the package name a packet of the build has. */
async function builtInFiles (): Promise<Record<string, string>> {
  const files = testCryptoSiteFiles({ name: BUILT_IN_NAME })
  const manifestPath = '.well-known/orivon.json'
  files[manifestPath] = JSON.stringify({ ...JSON.parse(files[manifestPath] as string) as Record<string, unknown>, id: `orivon.${BUILT_IN_FOLDER}` })
  return await withDeclaredTree(files) as Record<string, string>
}

/** Turns 'Allow in private windows' on for the rows `ids` in a profile that is not running, as the person does it in a normal window. */
function allowInPrivate (profile: string, ids: readonly string[]): void {
  const file = join(profile, 'integrations', 'installed.json')
  expect(existsSync(file)).toBe(true)
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
  for (const id of ids) {
    const rows = record.entries.filter((entry) => entry.id === id)
    expect(rows.length, `${id} is installed in the profile`).toBeGreaterThan(0)
    for (const entry of rows) entry.privateWindows = true
  }
  writeFileSync(file, JSON.stringify(record))
}

it('answers from the browser\'s own Crypto in a private window when the installed one is kept out, and from its copy when it is let in', async () => {
  rig = await startCryptoSites()
  server = await startAppServer()
  listing = writeListing([], [asOwnWallet(await listFixtureSite(BUILT_IN_SITE, ['nostr'], await builtInFiles(), BUILT_IN_OWNER, BUILT_IN_FOLDER))], undefined, true)

  // ---- 1. a normal window: an Account and a Crypto installed, the browser's own Crypto made the one in use, a site connected to the Account ----
  const normal = await launch(undefined, [])
  const account = await installFrom(normal.app, KEYS_ORIGIN, ['keys'])
  expect(account.outcome, JSON.stringify(account)).toBe('installed')
  const crypto = await installFrom(normal.app, NOSTR_ORIGIN, ['nostr'])
  expect(crypto.outcome, JSON.stringify(crypto)).toBe('installed')
  await makeDefault(normal, BUILT_IN_NAME)
  const key = keyOf(await connect(normal, 1))
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  const home = await leave(normal)

  // ---- 2. a private window, the Account let in and the Crypto kept out: the browser's own Crypto answers, and nothing in the window can choose another ----
  const neededTypes = ['name-resolution', 'address-list']
  for (const type of neededTypes) expect(packetRowsOfType(home, [type]).length, `the build lists a row of type ${type}, which the Account's site is opened through at its name`).toBeGreaterThan(0)
  const needed = packetRowsOfType(home, neededTypes)
  allowInPrivate(home, [KEYS_ROW, BUILT_IN_ROW, ...needed])
  const kept = await launch(home, ['--orivon-private'])
  const rows = await nostrRows(kept)
  expect(rows.names, 'the Crypto that was not let in has no copy, and no other Crypto the build lists that was not let in has one').toEqual([BUILT_IN_NAME])
  expect(rows.isDefault).toBe(BUILT_IN_NAME)
  expect(keyOf(await connect(kept))).toBe(key)
  const outside = await sign(kept)
  expect(outside.pubkey).toBe(key)
  expect(verifies(outside.sig, outside.id, outside.pubkey)).toBe(true)
  expect((await cryptoState(kept.app, BUILT_IN_PRINCIPAL)).calls, 'the browser\'s own Crypto built the request, read it and finished it, once').toMatchObject({ prepare: expect.any(Number), read: 1, finish: 1 })
  expect(await noNativeDialogs(kept.app)).toEqual([])
  await leave(kept)

  // ---- 3. a normal window: the installed Crypto made the default, as a person makes it ----
  const again = await launch(home, [])
  await makeDefault(again, 'Test Nostr')
  await leave(again)

  // ---- 4. a private window with the Crypto let in as well: its copy is the default there and its host is the one asked ----
  allowInPrivate(home, [NOSTR_ROW])
  const allowed = await launch(home, ['--orivon-private'])
  const copied = await nostrRows(allowed)
  expect(copied.names).toEqual([BUILT_IN_NAME, 'Test Nostr'])
  expect(copied.isDefault).toBe('Test Nostr')
  expect(copied.makeDefaultButtons, 'a private window offers no Make default on a Crypto: it would only be refused').toBe(0)
  expect(keyOf(await connect(allowed))).toBe(key)
  const inside = await sign(allowed)
  expect(inside.pubkey).toBe(key)
  expect(verifies(inside.sig, inside.id, inside.pubkey)).toBe(true)
  expect((await cryptoState(allowed.app, NOSTR_PRINCIPAL)).calls, 'the copy of the Crypto built the request, read it and finished it, once').toMatchObject({ prepare: expect.any(Number), read: 1, finish: 1 })
  expect((await cryptoState(allowed.app, BUILT_IN_PRINCIPAL)).calls.prepare, 'the browser\'s own Crypto, no longer the one in use, was not asked').toBe(0)
  expect(await noNativeDialogs(allowed.app)).toEqual([])
  await closeElectron(allowed.app)
  open.splice(open.indexOf(allowed.app), 1)
}, QA_TEST_TIMEOUT_MS * 6)
