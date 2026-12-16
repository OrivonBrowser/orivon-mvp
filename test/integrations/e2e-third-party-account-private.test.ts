// An installed Account in a private window follows its own 'Allow in private windows' switch, which is off until the person turns it
// on in a normal window. The profile is launched four times over the one set of sites: normally, where the Account is installed and a
// site connects to it; as a private window with the switch off, where no Account answers and the wallet code reads null; as a private
// window with the switch on, where the Account answers with the same key it has in the normal window (the copy of its own storage is what
// carries the key) and signs a signature that verifies; and as a second private window, where the site is asked again, since a private
// session keeps no grant.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-account-private.test.ts
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { confirmGone, pressConfirm, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { isPacketRow } from '../support/preinstalled-packets.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import { KEYS_ORIGIN, installFrom, launchAccountApp, startAccountSites, verifies } from './third-party-account-support.js'
import type { Rig } from '../web3/app-update-support.js'

const GROUPS = ['public-key', 'sign']
const ROW = `${KEYS_ORIGIN}#keys`
/**
 * The types of the rows the build adds that a call to an Account passes through: the resolver that opens the Account's site at its name, the Crypto that builds the request an Account signs
 * and the list that gives a site the address the Account answers for. A private window runs each of them only when the person turns it on.
 */
const NEEDED_IN_PRIVATE = ['name-resolution', 'crypto', 'address-list']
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

interface Launched { readonly app: ElectronApplication, readonly chrome: Page, readonly view: Page }

/** A launch of the shell on the rig's profile `reuse` (a new one when absent), with the site opened in the tab in front. */
async function launch (reuse: string | undefined, args: readonly string[]): Promise<Launched> {
  if (rig === undefined || server === undefined) throw new Error('the rig is not started')
  const app = await launchAccountApp(rig, { ...(reuse === undefined ? {} : { reuse }), args })
  open.push(app)
  await stubNativeDialogs(app)
  const chrome = findChrome(app)
  await registerBareSite(app, server.origin, 'accounts-private')
  return { app, chrome, view: await visit(app, chrome, `${server.origin}/`) }
}

/** Ends a launch and keeps its profile for the next. */
async function leave (launched: Launched): Promise<string> {
  const dir = profileDirOf(launched.app) ?? ''
  await closeElectron(launched.app, { keepProfile: true })
  open.splice(open.indexOf(launched.app), 1)
  return dir
}

/** Asks for the wallet code of Nostr from the site, answers the question Allow on this site (picking option `pick` when it is given), and returns what the page saw. */
async function connect (launched: Launched, steps: Parameters<typeof runCode>[3], pick?: number, alone = false): Promise<CodeRun> {
  if (server === undefined) throw new Error('the rig is not started')
  const pending = runCode(server, launched.view, 'NOSTR_0_1', steps, { groups: GROUPS })
  const panel = await waitQuestion(launched.app)
  await panel.waitForSelector('.q:not(.arming)')
  if (pick !== undefined) {
    // The question waits up to ten seconds for the Account's first list before it is drawn (`ACCOUNT_LISTS_WAIT_MS`). A host that takes longer to start, as on a loaded machine, joins the question after it was drawn, and a question that changed is guarded again: a pick before that is not taken.
    const row = panel.locator('.q .q-option').nth(pick)
    await row.waitFor({ timeout: 30_000 })
    await panel.waitForSelector('.q:not(.arming)')
    await row.click()
    expect(await row.getAttribute('aria-checked'), 'the row picked is the one on').toBe('true')
  } else if (alone) {
    // The Account is the only one that can answer, so no list of Accounts is drawn. A host slower to start than the question's wait for its first list joins it after it was drawn, and the question is guarded again.
    await panel.waitForSelector('.q .q-choice', { timeout: 30_000 })
    await panel.waitForSelector('.q:not(.arming)')
  }
  await answerQuestion(launched.app, 'Allow on this site')
  return await pending
}

const keyOf = (done: CodeRun): string => ((done.steps[0] as { value: { hex: string } }).value).hex

/** Turns 'Allow in private windows' on for the rows `ids`, and for every row the build added of the types `packetTypes`, in a profile that is not running, as the person does it in a normal window. */
function allowInPrivate (profile: string, ids: readonly string[], packetTypes: readonly string[] = []): void {
  const file = join(profile, 'integrations', 'installed.json')
  expect(existsSync(file)).toBe(true)
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ id: string, type: string, privateWindows?: boolean }> }
  for (const id of ids) {
    const row = record.entries.find((entry) => entry.id === id)
    expect(row, `${id} is installed in the profile`).toBeDefined()
    if (row !== undefined) row.privateWindows = true
  }
  const allowed = new Set<string>()
  for (const entry of record.entries) {
    if (packetTypes.includes(entry.type) && isPacketRow(entry)) {
      entry.privateWindows = true
      allowed.add(entry.type)
    }
  }
  expect([...allowed].sort(), 'the build added a row of each type the call passes through').toEqual([...packetTypes].sort())
  writeFileSync(file, JSON.stringify(record))
}

it('answers in a private window only with its switch on, with the key it has in a normal window, and keeps no grant to the next private session', async () => {
  rig = await startAccountSites()
  server = await startAppServer()

  // ---- 1. a normal window: installed, and the site connects to it ----
  const normal = await launch(undefined, [])
  const installed = await installFrom(normal.app, KEYS_ORIGIN, ['keys'])
  expect(installed.outcome).toBe('installed')
  const home = await (async () => {
    const connected = await connect(normal, [{ fn: 'getPublicKey' }], 1)
    expect(keyOf(connected)).toMatch(/^[0-9a-f]{64}$/)
    return { key: keyOf(connected), dir: await leave(normal) }
  })()

  // ---- 2. a private window with the Account's switch off: no Account answers ----
  // The site is opened at a `.eth` name and the key is asked through a Crypto and a list of addresses, rows the build carries and a private window runs only when the person turns each on: every one of them is on, so the Account's own switch is the one that is tested.
  allowInPrivate(home.dir, [], NEEDED_IN_PRIVATE)
  const off = await launch(home.dir, ['--orivon-private'])
  const refused = await connect(off, [{ fn: 'getPublicKey' }])
  expect(refused).toEqual({ functions: null, steps: [] })
  expect(await noNativeDialogs(off.app)).toEqual([])
  await leave(off)

  // ---- 3. the switch turned on: the same key, and a signature that verifies ----
  allowInPrivate(home.dir, [ROW])
  const on = await launch(home.dir, ['--orivon-private'])
  // The Account is the only one on in a private window, so the question draws no list of Accounts to pick from.
  const answered = await connect(on, [{ fn: 'getPublicKey' }], undefined, true)
  expect(keyOf(answered)).toBe(home.key)
  const signing = runCode(server, on.view, 'NOSTR_0_1', [{ fn: 'signEvent', args: [event] }], { groups: GROUPS })
  const sheet = await waitConfirm(on.app)
  const shown = await readConfirm(sheet)
  expect(`${shown.headline} ${shown.payloadRows.join(' ')}`).toContain('signed in a private window')
  await pressConfirm(sheet)
  expect(await waitFor(async () => await confirmGone(on.app), 20_000)).toBe(true)
  const signed = (await signing).steps[0] as { ok: boolean, value: { pubkey: string, id: string, sig: string } }
  expect(signed.ok).toBe(true)
  expect(signed.value.pubkey).toBe(home.key)
  expect(verifies(signed.value.sig, signed.value.id, signed.value.pubkey)).toBe(true)
  await leave(on)

  // ---- 4. the next private session: the site is asked again, and the Account still has its key ----
  const next = await launch(home.dir, ['--orivon-private'])
  const asked = await connect(next, [{ fn: 'getPublicKey' }], undefined, true)
  expect(keyOf(asked)).toBe(home.key)
  expect(await noNativeDialogs(next.app)).toEqual([])
  await closeElectron(next.app)
  open.splice(open.indexOf(next.app), 1)
}, QA_TEST_TIMEOUT_MS * 4)
