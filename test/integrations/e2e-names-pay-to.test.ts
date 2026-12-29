// The account a name is paid to, asked by a site: an installed resolver of a namespace of its own lists NAMES_PAY_0_1 and, in the run after the one that
// installs it, answers a bare site the person let use the code through the real question. The answer is an account of the coin asked in its canonical text, credited to the
// resolver's row and proven as the resolver said, never under a name the resolver chose; a coin Orivon cannot check an account of is refused before the resolver is asked; a name the resolver does not hold and a coin it does not hold
// answer null; a name of a namespace nothing serves is unavailable; a value the resolver holds that is no account of the coin is invalid. Each refusal is counted in the report by the code and the function,
// never by the name or the account. With two resolvers of one ending, the first decides where a name is paid even when it cannot answer: a first resolver the person turned off is skipped
// and the second answers, but once Orivon turns it off from its revocation list a site's payTo ends unavailable and the second is never asked, while a name lookup still reaches the second.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-names-pay-to.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { REVOCATION_FORMAT } from '../../src/integrations/revocations.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { builtInResolverName } from '../support/preinstalled-packets.js'
import { startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { seam } from './install-seam-support.js'
import { askUseTracked, callCode, readRows, registerBareSite, startAppServer } from './use-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
/** What a site is told of every answer: the resolver's row by its name, and the resolver's word that it proved the answer, at the block it named. */
const ROW = { by: 'Fixture names', proven: true, block: 7 }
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

it('[app:names-pay-to-answered-by-the-namespace-resolver][app:names-pay-to-refuses-what-is-not-an-account] a site allowed NAMES_PAY_0_1 is answered the account a name is paid to by the resolver of its namespace, in canonical text and as the resolver said of its proof, and is refused a coin Orivon cannot check and an answer that is no account', async () => {
  await runPhase('names-pay-to', async (check) => {
    /** What the resolver writes in every answer: the claim of a name resolver the build lists, which no installed resolver may make. */
    const CLAIM = { by: await builtInResolverName(), proven: true, block: 7 }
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
      // The run that installs the resolver; the site asks in a second run on the same profile, so what the install kept is what it reads.
      let app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Add to browser')
      check('the resolver is added', await waitFor(async () => (await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall.outcomes.some((outcome) => outcome.outcome === 'installed'))) === true, 90_000))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // The next start on the same profile: a bare site asks for the code and the person lets it use it through the real question.
      app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE), reuse: profile })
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
      check(`it names the installed resolver for the ending it serves (${JSON.stringify(lines)})`, lines.some((line) => line.startsWith('Answered by Fixture names (a hidden page of fixturens-resolver.eth) for .fixturens · Integration ')))
      check(`and says that only the first resolver of an ending answers, even when it is down (${JSON.stringify(lines)})`, lines.includes("A name's ending picks who answers it, and only the first resolver of an ending answers, even when it is down."))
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
      check(`an Ethereum account held in lower case is answered in EIP-55 case, by the row's name, with the proof the resolver wrote (${JSON.stringify(CLAIM)}) (${JSON.stringify(ethereum)})`,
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

const FIRST_SITE = 'fixturens-first.eth'
const SECOND_SITE = 'fixturens-second.eth'
const SECOND_LOWER = '0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'
const SECOND_CHECKSUMMED = '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed'
const REASON = 'It sent the names a person typed to a third party.'

const listAt = (issuedMs: number, entries: unknown[] = []): string =>
  JSON.stringify({ format: REVOCATION_FORMAT, issued: new Date(Math.floor(issuedMs / 1000) * 1000).toISOString(), entries })

/** A revocation list served on this computer; the body is swapped between two of the browser's asks. */
async function serveList (initial: string): Promise<FixtureServer & { body: string, readonly address: string }> {
  const state = { body: initial }
  const server = await startServer((req, res) => {
    if (req.url !== '/revocations.json') {
      res.writeHead(404).end()
      return
    }
    res.writeHead(200, { 'content-type': 'application/json' }).end(state.body)
  })
  return { ...server, address: `${server.origin}/revocations.json`, get body () { return state.body }, set body (value: string) { state.body = value } }
}

/** Asks the Integrations page for `command`, as the switch of a row does. */
async function askIntegrations (app: ElectronApplication, command: object): Promise<unknown> {
  const page = await openIntegrations(app, findChrome(app))
  return await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)
}

/** Adds the resolver offered at `site` the way a person does from a site: the install question. */
async function addResolver (app: ElectronApplication, site: string, count: number): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  expect(await waitFor(async () => (await app.evaluate(() => (globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: unknown[] } }).__orivonDevIntegrationInstall.outcomes.length)) === count, 90_000)).toBe(true)
}

it('[app:names-pay-to-ends-at-a-stopped-first-resolver] when Orivon turns off the first resolver of an ending, a site\'s payTo ends unavailable and the second resolver is never asked, while a name lookup still reaches the second; a first resolver the person turned off is skipped', async () => {
  await runPhase('names-pay-to-first-resolver', async (check) => {
    const resolverFiles = async (title: string, appId: string, account: string) => await withDeclaredTree(fixturensResolverFiles({
      appId,
      title,
      codes: ['NAMES_0_1', 'NAMES_PAY_0_1'],
      accounts: { 'shop.fixturens': { 60: account } }
    }))
    const rig = await startRig({ first: await resolverFiles('First names', 'fixturens.first.example', LOWER), second: await resolverFiles('Second names', 'fixturens.second.example', SECOND_LOWER) }, {})
    const site = await startAppServer()
    const list = await serveList(listAt(Date.now()))
    const names = { [FIRST_SITE]: 'first', [SECOND_SITE]: 'second' }
    const FIRST_ROW = { id: `https://${FIRST_SITE}#fixturens`, key: '.fixturens' }
    try {
      let app = await launchPhase(rig, { names, owners: ownedByPublisher(...Object.keys(names)), env: { ORIVON_TEST_REVOCATIONS_URL: list.address } })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      await addResolver(app, FIRST_SITE, 1)
      await addResolver(app, SECOND_SITE, 2)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, { names, owners: ownedByPublisher(...Object.keys(names)), reuse: profile, env: { ORIVON_TEST_REVOCATIONS_URL: list.address } })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      await registerBareSite(app, site.origin, 'names-pay-to-first-resolver')
      const asker = await visit(app, chrome, `${site.origin}/`)
      const asked = askUseTracked(site, asker, ['NAMES_0_1', 'NAMES_PAY_0_1'])
      const question = await waitQuestion(app)
      await question.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Allow on this site')
      const outcome = await asked.outcome
      check(`the site holds both codes (${JSON.stringify(outcome)})`, 'handles' in outcome && outcome.handles.length === 2 && outcome.handles.every((handle) => handle !== null))

      // A page-hosted resolver's host starts at its first call, so a resolver nothing has asked has no host: it was asked nothing.
      const askedBy = async (id: string): Promise<Asked[]> => await seam<Asked[]>(app, 'call', integrationPrincipal(`https://${id}`, 'fixturens') ?? '', 'askedPayments')
        .catch((error: unknown) => { if (String(error).includes('no host is running')) return []; throw error })
      const payTo = async () => await callCode(site, asker, 'NAMES_PAY_0_1', 'payTo', ['shop.fixturens', 60])
      const answered = (result: Awaited<ReturnType<typeof payTo>>): unknown => 'value' in result ? result.value : result
      const stateOfFirst = (): string | undefined => readInstalledEntries(profile).find((entry) => entry.id === FIRST_ROW.id)?.state

      const both = await payTo()
      check(`with both resolvers working the first answers, as its row and unproven (${JSON.stringify(both)})`, JSON.stringify(answered(both)) === JSON.stringify({ recipient: CHECKSUMMED, provenance: { by: 'First names', proven: false } }))
      check('and the second was not asked', JSON.stringify(await askedBy(SECOND_SITE)) === '[]')

      check('the person turns the first off', JSON.stringify(await askIntegrations(app, { type: 'setState', ...FIRST_ROW, state: 'off' })) === JSON.stringify({ ok: true }))
      const skipped = await payTo()
      check(`a first resolver the person turned off is skipped, and the second answers (${JSON.stringify(skipped)})`, JSON.stringify(answered(skipped)) === JSON.stringify({ recipient: SECOND_CHECKSUMMED, provenance: { by: 'Second names', proven: false } }))
      check('the person turns the first on again', JSON.stringify(await askIntegrations(app, { type: 'setState', ...FIRST_ROW, state: 'on' })) === JSON.stringify({ ok: true }))
      const back = await payTo()
      check(`and the first answers again (${JSON.stringify(back)})`, JSON.stringify(answered(back)) === JSON.stringify({ recipient: CHECKSUMMED, provenance: { by: 'First names', proven: false } }))
      const askedOfSecond = (await askedBy(SECOND_SITE)).length
      check(`the second has been asked once, for the call it answered (${askedOfSecond})`, askedOfSecond === 1)

      list.body = listAt(Date.now() + 60_000, [{ kind: 'origin', value: `https://${FIRST_SITE}`, reason: REASON }])
      check('Orivon turns the first off from a newer list while the browser runs', await waitFor(() => stateOfFirst() === 'off', 30_000))
      const stopped = await payTo()
      check(`payTo then ends unavailable (${JSON.stringify(stopped)})`, 'error' in stopped && stopped.error === 'unavailable')
      check(`and the second resolver was not asked again (${JSON.stringify(await askedBy(SECOND_SITE))})`, (await askedBy(SECOND_SITE)).length === askedOfSecond)
      const lookup = await callCode(site, asker, 'NAMES_0_1', 'resolve', ['shop.fixturens'])
      check(`while a name lookup still reaches the second resolver (${JSON.stringify(lookup)})`, 'value' in lookup && JSON.stringify((lookup.value as { provenance?: unknown }).provenance) === JSON.stringify({ by: 'Second names', proven: false }))

      const notes = await standardsNotes(app, chrome, 2)
      const counted = Object.fromEntries(notes.map((note) => [note.code ?? '', note.count]))
      check(`the report counts the call that ended at the first resolver, by code and function (${JSON.stringify(notes)})`, counted['first-cannot-answer'] === 1 && counted['sole-answerer'] === 1)
      check('and names neither a name, an account nor a resolver', !/fixturens|0x[0-9a-f]{6}|First names|Second names/i.test(JSON.stringify(notes.map((note) => note.summary))))
      check('no question and no native dialog beyond the ones answered', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await list.close()
      await site.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
