// An installed Crypto in a private window follows its own 'Allow in private windows' switch, which is off until the person turns it on in
// a normal window. The profile is launched three times over one set of sites: normally, where an Account and a Crypto are installed, the
// Crypto is made the default for Nostr and a site connects to the Account; as a private window with the Account let in and the Crypto
// kept out, where the browser's own Crypto of Nostr answers (the Crypto the person made the default has no copy there, so the private
// registry makes the built-in one active) and a signature verifies under the key the Account has in the normal window; and as a private
// window with the Crypto let in too, where its copy answers and its host is the one that is asked.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-crypto-private.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../support/web3site-data-support.js'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import { KEYS_ORIGIN, NOSTR_ORIGIN, NOSTR_PRINCIPAL, NOSTR_ROW, cryptoState, installFrom, launchCryptoApp, startCryptoSites, verifies } from './third-party-crypto-support.js'
import type { Rig } from '../web3/app-update-support.js'

const GROUPS = ['public-key', 'sign']
const KEYS_ROW = `${KEYS_ORIGIN}#keys`
/** The rows of the packages the build carries that a private window runs only when the person turns each on: the resolver that opens the Account's site at its name, and Nostr's own Crypto and list. */
const ENS_ROW = 'https://ens.orivon.eth#ens'
const OWN_NOSTR_ROW = 'https://wallet.orivon.eth#crypto-nostr'
const OWN_NOSTR_LIST_ROW = 'https://wallet.orivon.eth#nostr-nip06'
const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed in a private window' }

let rig: Rig | undefined
let server: AppServer | undefined
const open: ElectronApplication[] = []

afterAll(async () => {
  for (const app of open) await closeElectron(app).catch(() => {})
  await server?.close()
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Launched { readonly app: ElectronApplication, readonly chrome: Page, view: Page }

/** A launch of the shell on the rig's profile `reuse` (a new one when absent), with the site opened in the tab in front. */
async function launch (reuse: string | undefined, args: readonly string[]): Promise<Launched> {
  if (rig === undefined || server === undefined) throw new Error('the rig is not started')
  const app = await launchCryptoApp(rig, { ...(reuse === undefined ? {} : { reuse }), args })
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

/** The names of the Cryptos listed for Nostr, and which one reads Default, on the page of the launch. */
async function nostrRows (launched: Launched): Promise<{ names: string[], isDefault: string }> {
  const page = await openIntegrations(launched.app, launched.chrome, '/type/crypto')
  await page.waitForSelector('.type-title:text-is("Crypto")')
  await page.reload()
  await page.waitForSelector('.type-title:text-is("Crypto")')
  const tab = await activeTabId(launched.chrome)
  try {
    const group = page.locator('section.group', { has: page.locator('h3.group-head', { hasText: 'NOSTR_0_1' }) })
    return {
      names: await group.locator('.irow .row-name').allTextContents(),
      isDefault: (await group.locator('.irow', { has: page.locator('.default-badge') }).locator('.row-name').textContent()) ?? ''
    }
  } finally {
    await closeSiteTab(launched.app, launched.chrome, tab, 'orivon://settings')
  }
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

it('answers from the built-in Crypto in a private window when the one made the default is kept out, and from its copy when it is let in', async () => {
  rig = await startCryptoSites()
  server = await startAppServer()

  // ---- 1. a normal window: an Account and a Crypto installed, the Crypto made the default, a site connected to the Account ----
  const normal = await launch(undefined, [])
  const account = await installFrom(normal.app, KEYS_ORIGIN, ['keys'])
  expect(account.outcome, JSON.stringify(account)).toBe('installed')
  const crypto = await installFrom(normal.app, NOSTR_ORIGIN, ['nostr'])
  expect(crypto.outcome, JSON.stringify(crypto)).toBe('installed')
  const page = await openIntegrations(normal.app, normal.chrome, '/type/crypto')
  await page.waitForSelector('.type-title:text-is("Crypto")')
  const tab = await activeTabId(normal.chrome)
  await page.locator('.irow', { hasText: 'Test Nostr' }).getByRole('button', { name: 'Make Test Nostr the default' }).click()
  await answerQuestion(normal.app, 'Replace')
  expect(await waitFor(async () => (await page.locator('.irow', { hasText: 'Test Nostr' }).locator('.default-badge').count()) === 1)).toBe(true)
  await closeSiteTab(normal.app, normal.chrome, tab, 'orivon://settings')
  const key = keyOf(await connect(normal, 1))
  expect(key).toMatch(/^[0-9a-f]{64}$/)
  const home = await leave(normal)

  // ---- 2. a private window, the Account let in and the Crypto kept out: the built-in Crypto of Nostr answers ----
  allowInPrivate(home, [KEYS_ROW, ENS_ROW, OWN_NOSTR_ROW, OWN_NOSTR_LIST_ROW])
  const kept = await launch(home, ['--orivon-private'])
  const rows = await nostrRows(kept)
  expect(rows.names, 'the Crypto that was not let in has no copy').toEqual(['Orivon Nostr'])
  expect(rows.isDefault).toBe('Orivon Nostr')
  expect(keyOf(await connect(kept))).toBe(key)
  const outside = await sign(kept)
  expect(outside.pubkey).toBe(key)
  expect(verifies(outside.sig, outside.id, outside.pubkey)).toBe(true)
  expect(await noNativeDialogs(kept.app)).toEqual([])
  await leave(kept)

  // ---- 3. the Crypto let in as well: its copy is the default there and its host is the one asked ----
  allowInPrivate(home, [NOSTR_ROW])
  const allowed = await launch(home, ['--orivon-private'])
  const copied = await nostrRows(allowed)
  expect(copied.names).toEqual(['Orivon Nostr', 'Test Nostr'])
  expect(copied.isDefault).toBe('Test Nostr')
  expect(keyOf(await connect(allowed))).toBe(key)
  const inside = await sign(allowed)
  expect(inside.pubkey).toBe(key)
  expect(verifies(inside.sig, inside.id, inside.pubkey)).toBe(true)
  expect((await cryptoState(allowed.app, NOSTR_PRINCIPAL)).calls.prepare, 'the copy of the Crypto built the request').toBe(1)
  expect(await noNativeDialogs(allowed.app)).toEqual([])
  await closeElectron(allowed.app)
  open.splice(open.indexOf(allowed.app), 1)
}, QA_TEST_TIMEOUT_MS * 5)
