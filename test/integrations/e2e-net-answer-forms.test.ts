// A balance a provider gives in a form the standard does not allow is never read by a page, in the real shell. The two network codes
// say an amount is a hexadecimal quantity, and the browser holds every provider to it: an answer in decimal, with a leading zero or
// an empty `0x` is refused at the router, and an amount a page passes in one of those forms is refused before any provider is asked.
//
// Two nodes that are pages are walked, an Ethereum node and a Gnosis node, each loaded from a folder on this computer through the
// normal install (no name, no content store, and none of the browser's own packages: nothing else answers). Each holds three accounts
// in the wrong forms and the account that is right. An answer in a wrong form is struck and walked past, so the page reads
// `unavailable` where nothing else answers and never the value, and the node answers again as soon as an account is right; an
// amount the page passes in a wrong form is refused `invalid` and never reaches the node. Each refusal is counted in the report by
// the code and the function, and the report holds none of the values.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-net-answer-forms.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS, profileDirOf } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { withoutPackets } from '../support/preinstalled-packets.js'
import { launchShell } from '../support/qa-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs } from '../support/question-support.js'
import { addButton, cardOf, openQuestion, openUnpacked, siteFolder, turnSwitch } from '../support/unpacked-support.js'
import type { SiteFolder } from '../support/unpacked-support.js'
import { openSite, runCode } from './code-support.js'
import type { CodeStep } from './code-support.js'
import { seam } from './install-seam-support.js'
import { ETH_NODE_ACCOUNTS, ethNodePageSiteFiles } from '../apps/integrations/node-pages/eth-site.mjs'
import { GNOSIS_NODE_ACCOUNTS, gnosisNodePageSiteFiles } from '../apps/integrations/node-pages/gnosis-site.mjs'

const ETH = 'ETH_NET_0_1'
const GNOSIS = 'GNOSIS_NET_0_1'
const HELD_ETH = ETH_NODE_ACCOUNTS.held
const HELD_GNOSIS = GNOSIS_NODE_ACCOUNTS.held
/** The place the Ethereum node answers a call that carries no data from: one entry, the empty call. */
const CALL_TABLE = { head: 19_000_000, gateways: [], calls: { '0x': { data: '0x' } } }
/** An address that is no account, to send an amount to. */
const CONTRACT = '0x00000000000000000000000000000000000000c1'
/** The page asks for the read group alone, which the site holds: asking for more would put a question to the person. */
const READ = { groups: ['read'] }
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 300_000
/** What the browser tells a page about an amount it would not accept, and about a call no provider can answer now. */
const UNREADABLE = 'invalid'
const UNAVAILABLE = 'unavailable'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const balanceOf = (address: string): CodeStep => ({ fn: 'getBalance', args: [address] })
const sendingValue = (to: string, value: string): CodeStep => ({ fn: 'call', args: [{ to, value }] })

/** The tags of the steps' outcomes: `ok`, or the code the call was refused with. */
const tagsOf = (steps: ReadonlyArray<{ readonly ok: boolean, readonly code?: string }>): string[] => steps.map((step) => step.ok ? 'ok' : step.code ?? '?')

async function openReport (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed())), 'orivon://report did not open').toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  return page
}

interface Note { readonly area: string, readonly summary: string, readonly code?: string, readonly count: number }

/** The report as it would be sent, once its notes hold `count` answers of the wrong form. */
async function reportWith (page: Page, count: number): Promise<{ readonly text: string, readonly notes: Note[] }> {
  await page.fill('#report-what', 'A balance was refused')
  let text = ''
  const notesIn = (): Note[] => {
    try {
      const report = JSON.parse(text) as { diagnostics?: { problems?: Note[] } }
      return (report.diagnostics?.problems ?? []).filter((note) => note.code === 'answer-form')
    } catch {
      return []
    }
  }
  const counted = await waitFor(async () => {
    text = (await page.locator('#report-preview').textContent()) ?? ''
    return notesIn().reduce((total, note) => total + note.count, 0) === count
  }, 30_000)
  expect(counted, text.slice(0, 600)).toBe(true)
  return { text, notes: notesIn() }
}

/** Loads `folder` through the Unpacked view as a person does: the question is read, answered with Add to browser, and the folder's card is waited for. Returns the question's facts. */
async function addFolder (app: ElectronApplication, page: Page, folder: SiteFolder): Promise<readonly string[]> {
  await stubNativeDialogs(app, { open: [folder.path] })
  await addButton(page).click()
  const asked = await readQuestion(await openQuestion(app, page))
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => await cardOf(page, folder.name).count() === 1, 60_000), `the card of ${folder.name} was not drawn`).toBe(true)
  return asked.facts
}

it('[app:net-amount-wrong-form-is-refused] a balance a provider gives as a decimal, with a leading zero or as an empty 0x is never read by a page, an amount a page passes in such a form is refused before a provider is asked, each refusal is counted in the report by the code and the function, and the right forms are answered', async () => {
  await runPhase('net-answer-forms', async (check) => {
    const ethFolder = siteFolder('eth-forms-node', ethNodePageSiteFiles({ uses: [], table: CALL_TABLE }))
    const gnosisFolder = siteFolder('gnosis-forms-node', gnosisNodePageSiteFiles())
    const listing = withoutPackets()
    const { app, chrome } = await launchShell({ env: listing.env })
    try {
      await stubNativeDialogs(app)
      const userData = profileDirOf(app) ?? ''
      const ethPrincipal = integrationPrincipal(ethFolder.origin, 'node') ?? ''
      const gnosisPrincipal = integrationPrincipal(gnosisFolder.origin, 'node') ?? ''

      // Both nodes are added through the real install, which also holds each one's answers to the vectors of its code.
      await turnSwitch(app, chrome, true)
      const page = await openUnpacked(app, chrome)
      const ethFacts = await addFolder(app, page, ethFolder)
      check(`the question says the Ethereum node passed the tests of its code, the three amounts in the wrong forms among them (${JSON.stringify(ethFacts)})`, ethFacts.includes('Checked: 5 tests passed'))
      const gnosisFacts = await addFolder(app, page, gnosisFolder)
      check(`the question says the Gnosis node passed the tests of its code, the three amounts in the wrong forms among them (${JSON.stringify(gnosisFacts)})`, gnosisFacts.includes('Checked: 5 tests passed'))
      for (const [folder, node] of [[ethFolder, 'Ethereum'], [gnosisFolder, 'Gnosis']] as const) {
        const row = readInstalledEntries(userData).find((entry) => entry.id === `${folder.origin}#node`)
        const placed = await seam<{ ok: boolean, reason?: string }>(app, 'place', `${folder.origin}#node`, row?.key ?? '', 0)
        check(`the ${node} node is added and placed first among the providers of its code (${JSON.stringify(placed)})`, row !== undefined && placed.ok)
      }

      const reader = await openSite(app, chrome, 'net-forms-reader', [{ code: ETH, groups: ['read'] }, { code: GNOSIS, groups: ['read'] }])
      try {
        // The Ethereum node: its wrong forms are struck and walked past, its right ones are answered, and an amount in a wrong form never reaches it.
        const eth = await runCode(reader.site, reader.view, ETH, [
          balanceOf(HELD_ETH.address),
          { fn: 'gasPrice' },
          balanceOf(ETH_NODE_ACCOUNTS.decimal.address),
          balanceOf(ETH_NODE_ACCOUNTS.leadingZero.address),
          balanceOf(HELD_ETH.address),
          balanceOf(ETH_NODE_ACCOUNTS.empty.address),
          sendingValue(CONTRACT, ETH_NODE_ACCOUNTS.decimal.balance),
          sendingValue(CONTRACT, '0x01'),
          sendingValue(CONTRACT, '0x'),
          sendingValue(CONTRACT, HELD_ETH.balance),
          balanceOf(HELD_ETH.address)
        ], READ)
        const ethSteps = eth.steps
        const wrongEth = [ethSteps[2]!, ethSteps[3]!, ethSteps[5]!]
        check(`the right balance and the gas price are answered (${JSON.stringify(ethSteps.slice(0, 2))})`, ethSteps[0]?.ok === true && ethSteps[0].value === HELD_ETH.balance && ethSteps[1]?.ok === true && ethSteps[1].value === '0x3b9aca00')
        check(`a decimal, a leading zero and an empty 0x as the balance are never read: nothing else answers, so the page is told unavailable (${JSON.stringify(tagsOf(wrongEth))})`, JSON.stringify(tagsOf(wrongEth)) === JSON.stringify([UNAVAILABLE, UNAVAILABLE, UNAVAILABLE]))
        check(`the page is told none of the values (${JSON.stringify(wrongEth)})`, wrongEth.every((step) => !step.ok && !JSON.stringify(step).includes(ETH_NODE_ACCOUNTS.decimal.balance) && !JSON.stringify(step).includes(ETH_NODE_ACCOUNTS.leadingZero.balance)))
        check(`the node answers again as soon as an account is right (${JSON.stringify([ethSteps[4], ethSteps[10]])})`, [4, 10].every((index) => { const step = ethSteps[index]; return step?.ok === true && step.value === HELD_ETH.balance }))
        check(`an amount passed as a decimal, with a leading zero or as an empty 0x is refused invalid (${JSON.stringify(tagsOf(ethSteps.slice(6, 9)))})`, JSON.stringify(tagsOf(ethSteps.slice(6, 9))) === JSON.stringify([UNREADABLE, UNREADABLE, UNREADABLE]))
        check(`and the same amount as a quantity is answered (${JSON.stringify(ethSteps[9])})`, ethSteps[9]?.ok === true)
        const ethHeard = await seam<{ calls: unknown[], read: string[] }>(app, 'call', ethPrincipal, 'nodeState')
        check(`the node was asked for no call but the one with a quantity (${JSON.stringify(ethHeard.calls)})`, ethHeard.calls.length === 1)

        // The Gnosis node first in the order: the answer in the wrong form is struck and walked past, and a right one clears the strikes.
        const gnosis = await runCode(reader.site, reader.view, GNOSIS, [
          balanceOf(HELD_GNOSIS.address),
          balanceOf(GNOSIS_NODE_ACCOUNTS.decimal.address),
          balanceOf(GNOSIS_NODE_ACCOUNTS.leadingZero.address),
          balanceOf(HELD_GNOSIS.address),
          balanceOf(GNOSIS_NODE_ACCOUNTS.empty.address),
          sendingValue(HELD_GNOSIS.address, GNOSIS_NODE_ACCOUNTS.decimal.balance),
          balanceOf(HELD_GNOSIS.address)
        ], READ)
        const gnosisSteps = gnosis.steps
        check(`the node answers the account that is right (${JSON.stringify([gnosisSteps[0], gnosisSteps[3], gnosisSteps[6]])})`, [0, 3, 6].every((index) => { const step = gnosisSteps[index]; return step?.ok === true && step.value === HELD_GNOSIS.balance }))
        check(`a decimal, a leading zero and an empty 0x are never read: nothing else answers, so the page is told unavailable (${JSON.stringify(tagsOf([gnosisSteps[1]!, gnosisSteps[2]!, gnosisSteps[4]!]))})`, JSON.stringify(tagsOf([gnosisSteps[1]!, gnosisSteps[2]!, gnosisSteps[4]!])) === JSON.stringify([UNAVAILABLE, UNAVAILABLE, UNAVAILABLE]))
        check(`an amount passed as a decimal is refused invalid (${JSON.stringify(gnosisSteps[5])})`, tagsOf([gnosisSteps[5]!])[0] === UNREADABLE)
        const heard = await seam<{ asked: string[] }>(app, 'call', gnosisPrincipal, 'nodeState')
        check(`the node was asked six balances and no call: the amount in the wrong form never reached it (${JSON.stringify(heard.asked)})`, heard.asked.length === 6 && heard.asked.every((fn) => fn === 'getBalance'))
      } finally {
        await reader.site.close()
      }

      // The report counts each refusal by the code and the function, and holds none of the values.
      const reportPage = await openReport(app, chrome)
      const report = await reportWith(reportPage, 6)
      const counted = report.notes.map((note) => [note.area, note.summary, note.count]).sort((a, b) => String(a[1]).localeCompare(String(b[1])))
      check(`the report counts three answers of each code, by function (${JSON.stringify(counted)})`, JSON.stringify(counted) === JSON.stringify([
        ['standards', `A provider answered getBalance of ${ETH} in a form the standard does not allow.`, 3],
        ['standards', `A provider answered getBalance of ${GNOSIS} in a form the standard does not allow.`, 3]
      ]))
      check('and holds none of the values', [ETH_NODE_ACCOUNTS, GNOSIS_NODE_ACCOUNTS].every((accounts) => [accounts.decimal.balance, accounts.leadingZero.balance].every((value) => !report.text.includes(value))))
      check('nobody was asked about it and no native message box was opened', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
    } finally {
      await closeElectron(app)
      listing.dispose()
      ethFolder.dispose()
      gnosisFolder.dispose()
    }
  })
}, TEST_TIMEOUT_MS)
