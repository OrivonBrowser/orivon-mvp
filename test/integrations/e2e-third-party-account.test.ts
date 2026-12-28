// An Account a site offers, from install to a signature, in the real shell. The install of an Account is the severest the browser
// draws and is refused when it asks for more than its own transport; the question of a wallet code names every Account that could
// answer, the default first, and keeps the one the person picks for that site only; a signature is asked for on the sheet with the
// Account's own panel drawn in it and is checked against the key the browser was given before the page sees it; a lie about the
// signature ends the call and the page learns nothing; an Account and a node of one origin share no storage, worker, cache or channel; and removing an Account that keeps no keys here
// asks for the plain second press, with nothing said of recovery phrases (an Account that keeps its keys on this computer says they go with it, which another spec reads). The Account that is
// the default beside the fixture, and the Crypto of Nostr that reads what the fixture signs, are the ones the build carries: the spec names them by what the question, the sheet and the
// Crypto page say of them, so it holds for any default.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-account.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, readByLine, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { openIntegrations, pressRowMenu } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { windowViews } from './panel-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import { DEVICE_ORIGIN, DEVICE_SITE, GREEDY_ORIGIN, KEYS_ORIGIN, KEYS_PANEL, KEYS_PRINCIPAL, KEYS_SITE, PAIR_ACCOUNT, PAIR_NODE, PAIR_ORIGIN, accountState, accountsListed, installFrom, launchAccountRig, misbehave, verifies } from './third-party-account-support.js'
import type { AccountRun } from './third-party-account-support.js'
import { seam } from './channel-support.js'
import { cryptoInUse } from './crypto-in-use-support.js'

const NOSTR = 'NOSTR_0_1'
const GROUPS = ['public-key', 'sign']
const servers: AppServer[] = []
let run: AccountRun
let app: ElectronApplication
let chrome: Page

beforeAll(async () => {
  run = await launchAccountRig({ device: true })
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

/** The page's `orivon.use('NOSTR_0_1', { groups })` and the steps called on its handle, started now. */
async function start (site: Site, steps: Parameters<typeof runCode>[3]): Promise<CodeRun> {
  const where = await enter(site)
  return await runCode(where.server, where.view, NOSTR, steps, { groups: GROUPS })
}

interface Said { readonly options: Array<{ message: string, detail: string, on: boolean }>, readonly note: string, readonly lines: string[] }

async function readPicker (panel: Page): Promise<Said> {
  return await panel.evaluate(() => ({
    options: Array.from(document.querySelectorAll('.q .q-option'), (option) => ({
      message: option.querySelector('.q-option-message')?.textContent ?? '',
      detail: option.querySelector('.q-option-detail')?.textContent ?? '',
      on: option.classList.contains('on')
    })),
    note: document.querySelector('.q .q-detail')?.textContent ?? '',
    lines: Array.from(document.querySelectorAll('.q .q-fact'), (fact) => fact.textContent ?? '')
  }))
}

/** Answers the first question of `site` with Allow on this site, having picked option `at` when given, and returns what the question said. */
async function connectAs (site: Site, at?: number): Promise<{ said: Said, run: Promise<CodeRun> }> {
  await enter(site)
  const pending = start(site, [{ fn: 'getPublicKey' }])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  const said = await readPicker(panel)
  expect(said.options.length, await panel.locator('body').innerText()).toBeGreaterThan(0)
  if (at !== undefined) await panel.locator('.q .q-option').nth(at).click()
  await answerQuestion(app, 'Allow on this site')
  return { said, run: pending }
}

const keyOf = (done: CodeRun): string => ((done.steps[0] as { value: { hex: string } }).value).hex

const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed by a third-party account' }

it('refuses an Account that keeps its keys here and asks for a code, and installs one that asks for nothing, with the one grant that names what it can do', async () => {
  const greedy = await installFrom(app, GREEDY_ORIGIN, ['keys'])
  expect(greedy.outcome).not.toBe('installed')
  expect(JSON.stringify(greedy)).toMatch(/keeps its keys on this computer/i)

  const installed = await installFrom(app, KEYS_ORIGIN, ['keys'])
  expect(installed.outcome).toBe('installed')
  // The host is running before the first site asks, as it is in a browser that has been open a while: a cold one may answer after the wallet stopped waiting.
  await accountState(app, KEYS_PRINCIPAL)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('asks a site which Account answers when two could, the default first and preselected, each named with where it is kept; the pick is that site\'s alone', async () => {
  // The default is the Account the browser had before the fixture was added: Integrations > Accounts lists where each Account comes from, and the question must say the same of the default.
  const listed = await accountsListed(app, chrome)
  const first = await newSite('accounts-default')
  const kept = await connectAs(first)
  const said = JSON.stringify(kept.said)
  const [own, added] = kept.said.options
  expect(kept.said.options.length, said).toBe(2)
  expect(own?.message, said).toMatch(/^.+ \(default\)$/)
  const label = (own?.message ?? '').replace(/ \(default\)$/, '')
  expect(added?.message, said).toBe('Fixture Keys')
  expect(kept.said.options.map((option) => option.on)).toEqual([true, false])
  // The Accounts page names an Account by its integration and does not mark the default, so the default's place is checked against the places it lists for the Accounts other than the fixture's.
  const places = listed.filter((account) => account.where !== KEYS_SITE).map((account) => account.where)
  expect(places.length, `Integrations > Accounts lists an Account besides the fixture's: ${JSON.stringify(listed)}`).toBeGreaterThan(0)
  // The detail reads where the Account is kept, then the address it would give (the place may hold a space: "this computer").
  const where = (own?.detail ?? '').split(' · ')[0] ?? ''
  expect(places, `the default Account is kept where an Account of the Accounts page is: ${said}`).toContain(where)
  expect(own?.detail?.startsWith(`${where} · `), `the question gives the address the default Account would give, after where it is kept: ${said}`).toBe(true)
  expect(where, 'the default Account is not kept where the fixture is').not.toBe(KEYS_SITE)
  expect(added?.detail).toMatch(/^keys\.eth/)
  expect(kept.said.note).toContain('The address comes from the account picked above')
  expect(kept.said.lines.join(' '), 'the question does not name the default Account in brackets').not.toContain(`(${label} from ${where})`)
  const alone = keyOf(await kept.run)

  const second = await newSite('accounts-picked')
  const picked = await connectAs(second, 1)
  const withKeys = keyOf(await picked.run)
  expect(withKeys).toMatch(/^[0-9a-f]{64}$/)
  expect(withKeys).not.toBe(alone)

  // Asked again, neither site is asked about its Account, and each still has its own key.
  const again = await start(first, [{ fn: 'getPublicKey' }])
  expect(keyOf(again)).toBe(alone)
  expect(await accountState(app, KEYS_PRINCIPAL).then((state) => state.keyReads)).toBeGreaterThan(0)
}, QA_TEST_TIMEOUT_MS)

it('draws the Account\'s own panel in the sheet it signs on, and the page is given a signature that verifies under the key it was given', async () => {
  // The Crypto the browser has in use for Nostr reads the event, whichever Account signs it: read from the Crypto page before the site connects.
  const reader = await cryptoInUse(app, chrome, NOSTR)
  expect(reader.name, 'one Crypto is in use for Nostr').not.toBe('')
  const site = await newSite('accounts-sign')
  const connecting = await connectAs(site, 1)
  const key = keyOf(await connecting.run)
  await enter(site)
  const pending = start(site, [{ fn: 'signEvent', args: [event] }])
  const sheet = await waitConfirm(app)
  const shown = await readConfirm(sheet)
  expect(`${shown.headline} ${shown.payloadRows.join(' ')}`).toContain('signed by a third-party account')
  expect(shown.readBy, 'the Crypto in use for Nostr read the event, whichever Account signs it, and is named as an installed one').toMatch(readByLine(reader.name))
  // The panel is a page of its own and loads after the sheet is drawn.
  expect(await waitFor(async () => (await windowViews(app, KEYS_PANEL)).panel !== null, 15_000)).toBe(true)
  const views = await windowViews(app, KEYS_PANEL)
  expect(views.panel, 'the Account\'s panel is a view of the window').not.toBeNull()
  expect(views.panel?.visible).toBe(true)
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(app), 20_000)).toBe(true)
  const done = await pending
  const signed = (done.steps[0] as { ok: boolean, value: { pubkey: string, id: string, sig: string, content: string } })
  expect(signed.ok).toBe(true)
  expect(signed.value.pubkey).toBe(key)
  expect(verifies(signed.value.sig, signed.value.id, signed.value.pubkey)).toBe(true)
  expect(verifies(signed.value.sig, '00'.repeat(32), signed.value.pubkey)).toBe(false)
  expect((await accountState(app, KEYS_PRINCIPAL)).operations).toHaveLength(1)
}, QA_TEST_TIMEOUT_MS)

it('ends the call when the Account answers a signature that does not match its key, names on the sheet who says so, counts nobody, and gives the page nothing', async () => {
  const site = await newSite('accounts-lie')
  const connecting = await connectAs(site, 1)
  await connecting.run
  await misbehave(app, KEYS_PRINCIPAL, { lieAboutSignature: true })
  await enter(site)
  const pending = start(site, [{ fn: 'signEvent', args: [event] }])
  const sheet = await waitConfirm(app)
  await pressConfirm(sheet)
  const failure = await sheet.locator('.cs-failure').textContent({ timeout: 15_000 })
  expect(failure).toMatch(/^.+ says the signature does not match the key of your account\.$/)
  expect(mainOutput(app)).not.toContain('answered a signature that does not match its key')
  await sheet.locator('.cs-close').click({ timeout: 2_000 }).catch(() => {})
  expect((await pending).steps).toEqual([{ ok: false, code: 'unavailable' }])
  await misbehave(app, KEYS_PRINCIPAL, { lieAboutSignature: false })
}, QA_TEST_TIMEOUT_MS)

it('keeps an Account and a network node of one origin apart: no storage, database, cache, worker or channel message is shared', async () => {
  const installed = await installFrom(app, PAIR_ORIGIN, ['keys', 'node'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  // The host writes to each store as it starts, and each write answers on its own time.
  expect(await waitFor(async () => (await accountState(app, PAIR_ACCOUNT)).stored['indexedDB'] !== undefined, 15_000)).toBe(true)
  const written = await accountState(app, PAIR_ACCOUNT)
  expect(written.stored['indexedDB']).toBe('yes')
  const started = await seam<{ ok: boolean }>(app, 'start', PAIR_NODE)
  expect(started.ok).toBe(true)
  const found = JSON.parse(await seam<string>(app, 'call', PAIR_NODE, 'nodeProbe')) as { local: string | null, databases: unknown, caches: unknown, entry: string | null, workers: unknown }
  expect(found.local).toBeNull()
  expect(found.databases === null || (Array.isArray(found.databases) && !found.databases.includes('account-db')) || String(found.databases).startsWith('unavailable')).toBe(true)
  expect(found.caches === null || (Array.isArray(found.caches) && !found.caches.includes('account-cache')) || String(found.caches).startsWith('unavailable')).toBe(true)
  expect(found.entry).toBeNull()
  expect(found.workers === null || (Array.isArray(found.workers) && found.workers.length === 0) || String(found.workers).startsWith('unavailable')).toBe(true)
  await delay(600)
  expect((await accountState(app, PAIR_ACCOUNT)).heardOn).toBeUndefined()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)

it('asks for the plain second press when an Account that keeps no keys here is removed, and says nothing of recovery phrases', async () => {
  // The Account that keeps its keys on this computer says they go with it (the other Fixture Keys, from keys.eth); this one keeps them on a device.
  const installed = await installFrom(app, DEVICE_ORIGIN, ['keys'])
  expect(installed.outcome, JSON.stringify(installed)).toBe('installed')
  const page = await openIntegrations(app, chrome, '/type/account')
  const row = page.locator('.irow', { has: page.locator('.row-origin', { hasText: DEVICE_SITE }) })
  expect(await row.count()).toBe(1)
  await pressRowMenu(row)
  await page.getByRole('menuitem', { name: 'Remove' }).click()
  // Several installed Accounts are named Fixture Keys, so the page names each with its site.
  const confirm = page.getByRole('button', { name: `Confirm removing Fixture Keys (${DEVICE_SITE})`, exact: true })
  expect(await confirm.textContent()).toBe('Press again to remove')
  expect(await page.locator('.btn.armed').allTextContents()).toEqual(['Press again to remove'])
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
