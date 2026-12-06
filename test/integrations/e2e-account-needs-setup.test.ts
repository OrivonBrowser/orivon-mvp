// A site that asks to sign with an installed Account whose key the wallet cannot trust is told so on its tab, at that moment, and is
// given nothing but the answer every unavailable call gets: no sheet opens and nothing is signed. The wallet cannot trust the key
// when the file of saved Account keys is one this build does not read (which it leaves as it is), in a normal window; and in a private
// window when the profile's file of keys exists but cannot be copied (here, a folder stands where the file should be), where the window
// then trusts no key rather than the first one it is answered.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-account-needs-setup.test.ts
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { confirmGone } from '../support/confirm-support.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, pressLabelled, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import type { QuestionText } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { NEEDS_SETUP_WORDS } from '../../src/main/wallet/wallet-notice.js'
import { runCode } from './code-support.js'
import type { AppServer, CodeRun } from './code-support.js'
import { registerBareSite, startAppServer } from './use-support.js'
import { KEYS_ORIGIN, KEYS_PRINCIPAL, accountState, installFrom, launchAccountApp, startAccountSites } from './third-party-account-support.js'
import type { Rig } from '../web3/app-update-support.js'

const GROUPS = ['public-key', 'sign']
const ROW = `${KEYS_ORIGIN}#keys`
/** The row of the ENS package the build carries. */
const ENS_ROW = 'https://ens.orivon.eth#ens'
/** The row of the wallet package's Nostr Crypto, which builds the request an Account signs: off in a private window until it is turned on. */
const NOSTR_CRYPTO_ROW = 'https://wallet.orivon.eth#crypto-nostr'
/** The row of the wallet package's Nostr list, which gives a site the address the Account answers for: off in a private window until it is turned on. */
const NOSTR_LIST_ROW = 'https://wallet.orivon.eth#nostr-nip06'
const event = { createdAt: 1_700_000_000, kind: 1, tags: [], content: 'signed with an Account that needs setup' }
const OTHER_VERSION = '{"version":99}\n'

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
  await registerBareSite(app, server.origin, 'accounts-needs-setup')
  return { app, chrome, view: await visit(app, chrome, `${server.origin}/`) }
}

/** Ends a launch and keeps its profile for the next. */
async function leave (launched: Launched): Promise<string> {
  const dir = profileDirOf(launched.app) ?? ''
  await closeElectron(launched.app, { keepProfile: true })
  open.splice(open.indexOf(launched.app), 1)
  return dir
}

const keyOf = (done: CodeRun): string => ((done.steps[0] as { value: { hex: string } }).value).hex

/** Turns the Account's 'Allow in private windows' switch on in a profile that is not running, as the person does it in a normal window. */
function allowInPrivate (profile: string): void {
  const file = join(profile, 'integrations', 'installed.json')
  const record = JSON.parse(readFileSync(file, 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }
  const row = record.entries.find((entry) => entry.id === ROW)
  expect(row, 'the Account is installed in the profile').toBeDefined()
  if (row !== undefined) row.privateWindows = true
  // The Account's site is opened at a `.eth` name, which the ENS package the build carries answers in a private window only when its own switch is on.
  // The wallet's Nostr Crypto, which builds what the Account signs, and its Nostr list, which gives the site the address it signs from, are as much carried packages: on in a private window only when the person turns each on.
  for (const entry of record.entries) if (entry.id === ENS_ROW || entry.id === NOSTR_CRYPTO_ROW || entry.id === NOSTR_LIST_ROW) entry.privateWindows = true
  writeFileSync(file, JSON.stringify(record))
}

/** Answers the consent questions the call raises, picking the installed Account, with Allow on this site until the notice for an Account that needs setup is on screen, and returns what it says. */
async function untilNotice (launched: Launched): Promise<{ panel: Page, said: QuestionText }> {
  let found: { panel: Page, said: QuestionText } | undefined
  const seen: string[] = []
  const shown = await waitFor(async () => {
    try {
      const panel = await waitQuestion(launched.app, 2_000)
      const said = await readQuestion(panel)
      const shownAs = `${said.message || said.title} [${said.options.join('|')}]`
      if (seen.at(-1) !== shownAs) seen.push(shownAs)
      if (said.message === NEEDS_SETUP_WORDS) {
        found = { panel, said }
        return true
      }
      await panel.waitForSelector('.q:not(.arming)', { timeout: 2_000 })
      // The question offers the Accounts that could answer, the default first: the one that needs setup is the second.
      if (said.options.length > 1 && said.picked !== said.options[1]) await panel.locator('.q .q-option').nth(1).click()
      await pressLabelled(panel, 'Allow on this site')
    } catch {
      // The panel is not up yet, or it closed under the press: the next look decides.
    }
    return false
  }, 40_000)
  expect(shown, `the notice for an Account that needs setup was shown; the questions seen were ${JSON.stringify(seen)}`).toBe(true)
  return found as { panel: Page, said: QuestionText }
}

/** The addresses of the pages of the shell that are open. */
const openAddresses = (app: ElectronApplication): string[] => app.windows().filter((window) => !window.isClosed()).map((window) => window.url())

it('tells the person on the tab when a signature is asked of an Account that needs setup, and signs nothing: in a normal window whose file of keys is of another version, and in a private window whose profile file cannot be copied', async () => {
  rig = await startAccountSites()
  server = await startAppServer()

  // ---- 1. an Account installed, and a site connected to it: its key is saved ----
  const first = await launch(undefined, [])
  const installed = await installFrom(first.app, KEYS_ORIGIN, ['keys'])
  expect(installed.outcome).toBe('installed')
  const pending = runCode(server, first.view, 'NOSTR_0_1', [{ fn: 'getPublicKey' }], { groups: GROUPS })
  const panel = await waitQuestion(first.app)
  await panel.waitForSelector('.q:not(.arming)')
  await panel.locator('.q .q-option').nth(1).click()
  await answerQuestion(first.app, 'Allow on this site')
  expect(keyOf(await pending)).toMatch(/^[0-9a-f]{64}$/)
  const profile = await leave(first)
  const pins = join(profile, 'wallet', 'account-keys.json')
  expect(existsSync(pins), 'the key the Account answered was saved').toBe(true)

  // ---- 2. a normal window, the file of keys of another version: the notice, then nothing ----
  writeFileSync(pins, OTHER_VERSION)
  const normal = await launch(profile, [])
  const signing = runCode(server, normal.view, 'NOSTR_0_1', [{ fn: 'signEvent', args: [event] }], { groups: GROUPS })
  const notice = await untilNotice(normal)
  expect([...notice.said.buttons].sort()).toEqual(['Close', 'Open Integrations'])
  expect(notice.said.detail).toContain('Integrations page')
  expect(notice.said.origin, 'the notice names the site').not.toBe('')
  await notice.panel.waitForSelector('.q:not(.arming)')
  await pressLabelled(notice.panel, 'Open Integrations')
  expect(await waitFor(() => openAddresses(normal.app).some((address) => address.startsWith('orivon://settings/integrations')), 20_000), openAddresses(normal.app).join(' ')).toBe(true)
  expect((await signing).steps, 'the site is given only what every unavailable call gets').toEqual([{ ok: false, code: 'unavailable' }])
  expect(await confirmGone(normal.app), 'no sheet opened').toBe(true)
  expect((await accountState(normal.app, KEYS_PRINCIPAL)).operations, 'the Account signed nothing').toHaveLength(0)
  expect(readFileSync(pins, 'utf8'), 'the file was left as it was').toBe(OTHER_VERSION)
  expect(await noNativeDialogs(normal.app)).toEqual([])
  await leave(normal)

  // ---- 3. a private window, a folder where the profile's file of keys should be: the same ----
  rmSync(pins)
  mkdirSync(pins)
  allowInPrivate(profile)
  const privateWindow = await launch(profile, ['--orivon-private'])
  const privateSigning = runCode(server, privateWindow.view, 'NOSTR_0_1', [{ fn: 'signEvent', args: [event] }], { groups: GROUPS })
  const privateNotice = await untilNotice(privateWindow)
  await privateNotice.panel.waitForSelector('.q:not(.arming)')
  await pressLabelled(privateNotice.panel, 'Close')
  expect((await privateSigning).steps).toEqual([{ ok: false, code: 'unavailable' }])
  expect(await confirmGone(privateWindow.app), 'no sheet opened').toBe(true)
  expect((await accountState(privateWindow.app, KEYS_PRINCIPAL)).operations, 'the Account signed nothing').toHaveLength(0)
  expect(statSync(pins).isDirectory(), 'the profile was left as it was').toBe(true)
  expect(await noNativeDialogs(privateWindow.app)).toEqual([])
  await closeElectron(privateWindow.app)
  open.splice(open.indexOf(privateWindow.app), 1)
}, QA_TEST_TIMEOUT_MS * 4)
