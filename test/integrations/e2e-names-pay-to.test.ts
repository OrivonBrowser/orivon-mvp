// The account a name is paid to, asked by a site: an installed resolver of a namespace of its own lists NAMES_PAY_0_1 and, after the restart the install
// asks for, answers a bare site the person let use the code through the real question. The answer is an account of the coin asked in its canonical text, credited to the
// resolver's row and never proven whatever the resolver wrote; a coin Orivon cannot check an account of is refused before the resolver is asked; a name the resolver does not hold and a coin it does not hold
// answer null; a name of a namespace nothing serves is unavailable; a value the resolver holds that is no account of the coin is invalid. Each refusal is counted in the report by the code and the function,
// never by the name or the account.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-names-pay-to.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { seam } from './install-seam-support.js'
import { askUseTracked, callCode, readRows, registerBareSite, startAppServer } from './use-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const ROW = { by: 'Fixture names', proven: false }
/** What the resolver writes in every answer: the claim of a provider the person trusts, which no installed resolver may make. */
const CLAIM = { by: "Orivon's ENS resolver", proven: true, block: 7 }
const LOWER = '0xd8da6bf26964af9d7eed9e03e53415d37aa96045'
const CHECKSUMMED = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const WRONG_CHECKSUM = '0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const BITCOIN = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const GNOSIS = 0x80000064
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Asked { readonly name: string, readonly coinType: number }
interface Note { readonly area: string, readonly summary: string, readonly code?: string, readonly count: number }

/** The notes of `orivon://report` that a standard's rule wrote about the payment standard, as the report would send them, once they total `count` or the wait ends. */
async function standardsNotes (app: ElectronApplication, chrome: Page, count: number): Promise<Note[]> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('report.open') })
  expect(await waitFor(() => app.windows().some((window) => window.url().startsWith('orivon://report') && !window.isClosed())), 'orivon://report did not open').toBe(true)
  const page = app.windows().find((window) => window.url().startsWith('orivon://report') && !window.isClosed()) as Page
  await page.waitForSelector('#report-what')
  await page.fill('#report-what', 'A payment account was refused')
  let text = ''
  const notesIn = (): Note[] => {
    try {
      return ((JSON.parse(text) as { diagnostics?: { problems?: Note[] } }).diagnostics?.problems ?? []).filter((note) => note.area === 'standards' && /NAMES_PAY_0_1/.test(note.summary))
    } catch {
      return []
    }
  }
  await waitFor(async () => {
    text = (await page.locator('#report-preview').textContent()) ?? ''
    return notesIn().reduce((total, note) => total + note.count, 0) === count
  }, 15_000)
  return notesIn()
}

it('[app:names-pay-to-answered-by-the-namespace-resolver][app:names-pay-to-refuses-what-is-not-an-account] a site allowed NAMES_PAY_0_1 is answered the account a name is paid to by the resolver of its namespace, in canonical text and unproven, and is refused a coin Orivon cannot check and an answer that is no account', async () => {
  await runPhase('names-pay-to', async (check) => {
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      codes: ['NAMES_0_1', 'NAMES_PAY_0_1'],
      claim: CLAIM,
      accounts: {
        'shop.fixturens': { 60: LOWER, 0: BITCOIN },
        'wrong.fixturens': { 60: WRONG_CHECKSUM },
        'testnet.fixturens': { 0: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx' }
      }
    }))
    const rig = await startRig({ resolver }, {})
    const site = await startAppServer()
    try {
      // The run that installs the resolver: nothing is routed yet, so the install asks for a restart and the profile keeps the row.
      let app = await launchPhase(rig, { names: { [SITE]: 'resolver' } })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      const restart = await waitQuestion(app, 90_000)
      await restart.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Later')
      check('the resolver is added and the restart is asked for', await waitFor(async () => (await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall.outcomes.some((outcome) => outcome.outcome === 'installed'))) === true, 90_000))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // The next start on the same profile: a bare site asks for the code and the person lets it use it through the real question.
      app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, reuse: profile })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      await registerBareSite(app, site.origin, 'names-pay-to-asks')
      const asker = await visit(app, chrome, `${site.origin}/`)
      const asked = askUseTracked(site, asker, ['NAMES_PAY_0_1'])
      const question = await waitQuestion(app)
      await question.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(question)
      const [row] = await readRows(question)
      const lines = row?.detail.split('\n') ?? []
      check(`the question asks for the code and says what the group is for (${JSON.stringify(row)})`, row?.tag === 'NAMES_PAY_0_1' && row.words === 'Find which account names such as alice.eth are paid to' && row.on, JSON.stringify(row))
      check(`it names the installed resolver for the ending it serves (${JSON.stringify(lines)})`, lines.some((line) => line.startsWith('Answered by Fixture names (a hidden page of fixturens-resolver.eth) for .fixturens · Connection ')))
      check(`and says what it learns, the coin included (${JSON.stringify(lines)})`, lines.includes('What it learns: the names the site asks about and the coin it asks for'))
      const fit = await panelFits(question)
      check('the question sits inside its view, uncut and unscrolled', fit.fits, fit.detail)
      check(`the title names the code's own words (${said.title})`, said.title.endsWith('wants to use your Names: payment accounts'), said.title)
      await answerQuestion(app, 'Allow on this site')
      const outcome = await asked.outcome
      check(`the site holds payTo (${JSON.stringify(outcome)})`, 'handles' in outcome && JSON.stringify(outcome.handles) === JSON.stringify([{ code: 'NAMES_PAY_0_1', functions: ['payTo'] }]))

      const principal = integrationPrincipal(ORIGIN, 'fixturens') ?? ''
      const resolverAsked = async (): Promise<Asked[]> => await seam<Asked[]>(app, 'call', principal, 'askedPayments')
      const payTo = async (name: string, coinType: number) => await callCode(site, asker, 'NAMES_PAY_0_1', 'payTo', [name, coinType])
      const answered = (result: Awaited<ReturnType<typeof payTo>>): unknown => 'value' in result ? result.value : result

      const ethereum = await payTo('shop.fixturens', 60)
      check(`an Ethereum account held in lower case is answered in EIP-55 case, as the row and unproven, though the resolver wrote ${JSON.stringify(CLAIM)} (${JSON.stringify(ethereum)})`,
        JSON.stringify(answered(ethereum)) === JSON.stringify({ recipient: CHECKSUMMED, provenance: ROW }))
      const bitcoin = await payTo('shop.fixturens', 0)
      check(`a Bitcoin address is answered as the table holds it (${JSON.stringify(bitcoin)})`, JSON.stringify(answered(bitcoin)) === JSON.stringify({ recipient: BITCOIN, provenance: ROW }))
      const gnosis = await payTo('shop.fixturens', GNOSIS)
      check(`a coin the name holds nothing for answers null, and no other coin's account stands in for it (${JSON.stringify(gnosis)})`, JSON.stringify(answered(gnosis)) === JSON.stringify({ recipient: null, provenance: ROW }))
      const nobody = await payTo('nobody.fixturens', 60)
      check(`a name the table lacks answers null (${JSON.stringify(nobody)})`, JSON.stringify(answered(nobody)) === JSON.stringify({ recipient: null, provenance: ROW }))
      const nowhere = await payTo('shop.nowhere', 60)
      check(`a name of a namespace nothing serves is unavailable (${JSON.stringify(nowhere)})`, 'error' in nowhere && nowhere.error === 'unavailable')
      const before = await resolverAsked()
      check(`the resolver was asked for the four names it serves and no other (${JSON.stringify(before)})`, JSON.stringify(before) === JSON.stringify([
        { name: 'shop.fixturens', coinType: 60 }, { name: 'shop.fixturens', coinType: 0 }, { name: 'shop.fixturens', coinType: GNOSIS }, { name: 'nobody.fixturens', coinType: 60 }
      ]))

      const defaultEvm = await payTo('shop.fixturens', 0x80000001)
      check(`coin type 0x80000001 is invalid (${JSON.stringify(defaultEvm)})`, 'error' in defaultEvm && defaultEvm.error === 'invalid')
      const unknownCoin = await payTo('shop.fixturens', 501)
      check(`so is a coin type this build cannot check an account of (${JSON.stringify(unknownCoin)})`, 'error' in unknownCoin && unknownCoin.error === 'invalid')
      check('and the resolver was asked for neither', JSON.stringify(await resolverAsked()) === JSON.stringify(before))

      const wrongChecksum = await payTo('wrong.fixturens', 60)
      check(`a value the resolver holds in mixed case with a wrong checksum is invalid (${JSON.stringify(wrongChecksum)})`, 'error' in wrongChecksum && wrongChecksum.error === 'invalid')
      const testnet = await payTo('testnet.fixturens', 0)
      check(`a testnet Bitcoin address is invalid (${JSON.stringify(testnet)})`, 'error' in testnet && testnet.error === 'invalid')

      const notes = await standardsNotes(app, chrome, 4)
      const counted = Object.fromEntries(notes.map((note) => [note.code ?? '', note.count]))
      check(`the report counts two refused coin types and two answers in a form the standard does not allow (${JSON.stringify(notes)})`, counted['argument-form'] === 2 && counted['answer-form'] === 2)
      check('and names neither a name nor an account', !/fixturens|0x[0-9a-f]{6}|bc1q/i.test(JSON.stringify(notes)))
      check('no question and no native dialog beyond the ones answered', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await site.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
