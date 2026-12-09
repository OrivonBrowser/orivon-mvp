// A name resolver for a namespace of its own, installed from a site at a fixture .eth name, serves the names of that namespace as soon as
// the install is done: a page opens at site.fixturens from the content the resolver named, the site info says the resolver said so and, when
// the resolver says it proved the name, that it did (and the Delivery level is the proven name's), and a page opens at plain.fixturens whose
// answer says nothing of proof, which the site info says nothing proves (and the Delivery level stays below the proven name's). A site that is
// allowed NAMES_0_1 or NAMES_0_2 and asks for a name of the namespace is answered by the same resolver, with the row's name and the proof the resolver
// said. The resolver writes the answer for site.fixturens under the name of a name resolver the build lists, proven at a block: the site info and the site are told the
// row's name and the resolver's word. The question a site is asked for the names code lists the resolvers of the build and the installed one, each with the endings it serves.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-third-party-names.test.ts
import { resolve } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { endingsWords } from '../../src/main/consent/name-endings.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { PACKETS_DIR, readPacketFolder } from '../../src/main/preinstalled/store.js'
import { listedFiles } from '../../src/main/shipped-bundle/listed-files.js'
import { PREINSTALLED_PACKETS } from '../../src/packages/preinstalled.js'
import { isPacketRow } from '../support/preinstalled-packets.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, panelFits, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { grantCode, runCode } from './code-support.js'
import { askUseTracked, callCode, readRows, registerBareSite, startAppServer } from './use-support.js'

const SITE = 'fixturens-resolver.eth'
const ORIGIN = `https://${SITE}`
const NAME = 'site.fixturens'
const PLAIN = 'plain.fixturens'
/** What the resolver writes in the answers for `NAME`, besides the name of a name resolver the build lists (which no installed resolver may take), and a proof at a block. */
const claimOf = (by: string): { by: string, proven: true, block: number } => ({ by, proven: true, block: 18_000_000 })
const PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>third-party names fixture</title><body>opened from a resolver\'s answer</body>' }
const PLAIN_PAGE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>third-party names plain</title><body>opened from an answer that says nothing of proof</body>' }
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 3 + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface Hook {
  readonly outcomes: Array<{ outcome: string }>
}

async function installOutcomes (app: ElectronApplication): Promise<Hook['outcomes']> {
  return await app.evaluate(() => {
    const hook = (globalThis as unknown as { __orivonDevIntegrationInstall?: Hook }).__orivonDevIntegrationInstall
    if (hook === undefined) throw new Error('the install test hook is not in this build')
    return [...hook.outcomes]
  })
}

/** The content identifiers the fixture gateway gives `PAGE` and `PLAIN_PAGE`: the same for the same files, so the resolver's table can name them before the rig that serves both exists. */
async function pageIdentifiers (): Promise<{ readonly page: string, readonly plain: string }> {
  const probe = await startFixtureGateway({ page: PAGE, plain: PLAIN_PAGE }, {})
  try {
    return { page: probe.roots['page']!, plain: probe.roots['plain']! }
  } finally {
    await probe.close()
  }
}

/** The name of the first name resolver a packet of the build adds, read from the files the build embedded for the packets. */
async function builtInResolverName (): Promise<string> {
  for (const packet of PREINSTALLED_PACKETS) {
    const read = await listedFiles(originOf(packet), await readPacketFolder(resolve('out/main', PACKETS_DIR, packet.name)))
    const found = read.ok ? read.manifest.integrations?.find((declaration) => declaration.type === 'name-resolution' && packet.ids.includes(declaration.id)) : undefined
    if (found !== undefined) return found.name
  }
  throw new Error('the build lists no name resolver')
}

const findPopup = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().includes('/site-info/'))

interface Readings {
  readonly web3Text: string
  readonly deliveryHeading: string
  readonly deliveryMet: string[]
  readonly nameLine: string
}

/** The site info of the active tab: the Web3 Score page's text and Delivery level, then, behind its back arrow, the name line of the main page. */
async function readSiteInfo (app: ElectronApplication, chrome: Page): Promise<Readings> {
  await chrome.waitForTimeout(600)
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => findPopup(app) !== undefined, 8_000)) throw new Error('the site-info popup did not open')
  const popup = findPopup(app) as Page
  await popup.locator('#web3-page .level-list').first().waitFor({ timeout: 8_000 })
  const page = await popup.evaluate(() => ({
    web3Text: document.body.innerText,
    deliveryHeading: document.querySelector('.delivery-list')?.previousElementSibling?.textContent ?? '',
    deliveryMet: [...document.querySelectorAll('.delivery-list .rung.met .rung-badge')].map((badge) => badge.textContent ?? '')
  }))
  await popup.locator('#web3-page .back-row').click({ timeout: 8_000 })
  await popup.locator('#main-page .site-header').waitFor({ timeout: 8_000 })
  const nameLine = await popup.locator('.name-line').innerText({ timeout: 8_000 })
  await chrome.click('#web3-score-btn')
  await waitFor(() => findPopup(app) === undefined, 5_000)
  return { ...page, nameLine }
}

it('[app:integration-name-resolver-loads-site][app:integration-name-resolver-answers-code][app:integration-name-resolver-proven-answer-is-believed] a site under an installed resolver\'s namespace opens from what the resolver said, the site info says it is proven when the resolver said so and that nothing proves it when it did not, and a site that asks NAMES_0_1 or NAMES_0_2 for the name is answered by that resolver as the row, with the proof the resolver said', async () => {
  await runPhase('third-party-names', async (check) => {
    const ids = await pageIdentifiers()
    const claim = claimOf(await builtInResolverName())
    const content = `ipfs://${ids.page}`
    const plainContent = `ipfs://${ids.plain}`
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      names: { [NAME]: { ownerDefault: { type: 'ipfs', value: content }, claim }, [PLAIN]: { ownerDefault: { type: 'ipfs', value: plainContent } } },
      codes: ['NAMES_0_1', 'NAMES_0_2']
    }))
    const rig = await startRig({ resolver, page: PAGE, plain: PLAIN_PAGE }, {})
    const site = await startAppServer()
    try {
      check('the rig serves the pages at the identifiers the resolver names', rig.gateway.roots['page'] === ids.page && rig.gateway.roots['plain'] === ids.plain)

      // The resolver is installed in the run that opens its names: its namespace is routed as soon as its row is on.
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, owners: ownedByPublisher(SITE) })
      await stubNativeDialogs(app)
      await app.evaluate((_, url) => {
        (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
      }, `${ORIGIN}/`)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      const installRows = await readRows(asking)
      check(`the install question says that sites already allowed to look up names will reach the resolver, for the endings it serves (${JSON.stringify(installRows.map((row) => row.detail))})`, installRows.some((row) => row.detail === 'Sites already allowed to look up names will reach it for the endings it serves: .fixturens.'))
      const installFit = await panelFits(asking)
      check('the install question sits inside its view, uncut and unscrolled', installFit.fits, installFit.detail)
      await answerQuestion(app, 'Add to browser')
      check('the resolver is added', await waitFor(async () => (await installOutcomes(app)).some((outcome) => outcome.outcome === 'installed'), 90_000))
      const chrome = findChrome(app)
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      const opened = await waitForTab(chrome, { title: 'third-party names fixture' }, 60_000)
      check(`the name opens (${JSON.stringify(opened.info)})`, opened.ok)
      const [view] = tabViews(app, chrome)
      const body = view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      check(`the page the resolver named opens (${body})`, body.includes("opened from a resolver's answer"))

      const shown = await readSiteInfo(app, chrome)
      check(`the name row says the resolver said it and proved it, at its block, under the row's name (${shown.web3Text.slice(0, 400)})`, shown.web3Text.includes('Fixture names said, proven at block 18,000,000') && !shown.web3Text.includes(claim.by))
      check(`the name line on the main page names the resolver and says the name is verified (${shown.nameLine})`, shown.nameLine.includes('Fixture names') && /Name verified/.test(shown.nameLine) && !/not verified/i.test(shown.nameLine))
      check(`the Delivery level is the proven name's D2 (${shown.deliveryHeading}; met ${shown.deliveryMet.join(',')})`, shown.deliveryHeading === 'Delivery level D2' && shown.deliveryMet.join(',') === 'D1,D2')
      check('the words never say the name was proven by a node', !/Proven by/.test(shown.web3Text) && !/said, not proven/.test(shown.web3Text))

      // A name whose answer says nothing of proof reads unproven, as the same resolver's other name reads proven.
      await clickAddressBarRetrying(chrome, `https://${PLAIN}/`)
      const plainOpened = await waitForTab(chrome, { title: 'third-party names plain' }, 60_000)
      check(`the name that says nothing of proof opens (${JSON.stringify(plainOpened.info)})`, plainOpened.ok)
      const plainShown = await readSiteInfo(app, chrome)
      check(`its name row says the resolver said it, and that nothing proves it (${plainShown.web3Text.slice(0, 400)})`, plainShown.web3Text.includes('As Fixture names said, not proven'))
      check(`its name line names the resolver and says the name is not verified (${plainShown.nameLine})`, plainShown.nameLine.includes('Fixture names') && /not verified/i.test(plainShown.nameLine))
      check(`its Delivery level stays below the proven name's D2 (${plainShown.deliveryHeading}; met ${plainShown.deliveryMet.join(',')})`, plainShown.deliveryHeading === 'Delivery level D1' && plainShown.deliveryMet.join(',') === 'D1')
      check('its words never claim the name was proven by anyone', !/Proven by/.test(plainShown.web3Text) && !/said, proven/.test(plainShown.web3Text))

      // A site the person lets look up names is answered by the same resolver for a name of its namespace.
      await registerBareSite(app, site.origin, 'third-party-names-asks')
      await grantCode(app, site.origin, 'NAMES_0_2', ['resolve'])
      const asker = await visit(app, chrome, `${site.origin}/`)
      const asked = askUseTracked(site, asker, ['NAMES_0_1'])
      const namesQuestion = await waitQuestion(app)
      await namesQuestion.waitForSelector('.q:not(.arming)')
      // The question lists both resolvers with the endings each serves, so the person is never told that one answers when the other will.
      const [namesRow] = await readRows(namesQuestion)
      const fixtureLine = 'Answered by Fixture names (a hidden page of fixturens-resolver.eth) for .fixturens · Integration '
      const lines = namesRow?.detail.split('\n') ?? []
      // One line for each name resolver the packets and the installed resolver hold, then the two lines that say how the ending picks.
      const answerers = lines.slice(0, -2)
      const listed = readInstalledEntries(profileOf(app)).filter((entry) => isPacketRow(entry) && entry.declaration?.type === 'name-resolution' && entry.origin !== undefined)
      const builtIn = listed.map((entry) => `Answered by ${entry.name} (${entry.declaration?.hosting === 'component' ? 'a hidden program of' : 'a hidden page of'} ${new URL(entry.origin as string).host}) for ${endingsWords(entry.declaration?.type === 'name-resolution' ? entry.declaration.namespaces : undefined)} · Integration `)
      check(`the build lists a name resolver (${JSON.stringify(builtIn)})`, builtIn.length > 0)
      check(`the question names each resolver of the build with the endings it serves, and the installed resolver for .fixturens, one line each (${JSON.stringify(lines)})`, answerers.length === builtIn.length + 1 && builtIn.every((line) => answerers.some((each) => each.startsWith(line))) && answerers.some((line) => line.startsWith(fixtureLine)))
      check('it says that the ending of a name picks who answers it, and what it learns', lines.at(-2) === "A name's ending picks who answers it, and a name system added later answers its own endings." && lines.at(-1) === 'What it learns: the names the site asks about', JSON.stringify(lines))
      const namesFit = await panelFits(namesQuestion)
      check('the question sits inside its view, uncut and unscrolled', namesFit.fits, namesFit.detail)
      check(`the title names what is asked (${(await readQuestion(namesQuestion)).title})`, (await readQuestion(namesQuestion)).title.endsWith('wants to use your Names'))
      await answerQuestion(app, 'Allow on this site')
      await asked.outcome
      const answer = await callCode(site, asker, 'NAMES_0_1', 'resolve', [NAME])
      check(`the resolver answers the site's call with the default it holds (${JSON.stringify(answer)})`, 'value' in answer && JSON.stringify((answer.value as { ownerDefault?: unknown }).ownerDefault) === JSON.stringify({ type: 'ipfs', value: content }))
      check(`and its provenance names the row as the person knows it, with the proof the resolver wrote (${JSON.stringify(claim)}) (${JSON.stringify(answer)})`, 'value' in answer && JSON.stringify((answer.value as { provenance?: unknown }).provenance) === JSON.stringify({ by: 'Fixture names', proven: true, block: claim.block }))
      const second = await runCode(site, asker, 'NAMES_0_2', [{ fn: 'resolve', args: [NAME] }], { groups: ['resolve'] })
      const resolved = second.steps[0]
      check(`NAMES_0_2 resolve is answered with the same default, and its provenance names the row, with the same proof, as NAMES_0_1's does (${JSON.stringify(second)})`,
        resolved?.ok === true && JSON.stringify((resolved.value as { ownerDefault?: unknown }).ownerDefault) === JSON.stringify({ type: 'ipfs', value: content }) &&
        JSON.stringify((resolved.value as { provenance?: unknown }).provenance) === JSON.stringify({ by: 'Fixture names', proven: true, block: claim.block }))
      const plainAnswer = await callCode(site, asker, 'NAMES_0_1', 'resolve', [PLAIN])
      check(`a name whose answer says nothing of proof is told to the site as the row, unproven (${JSON.stringify(plainAnswer)})`, 'value' in plainAnswer && JSON.stringify((plainAnswer.value as { provenance?: unknown }).provenance) === JSON.stringify({ by: 'Fixture names', proven: false }))
      const unknown = await callCode(site, asker, 'NAMES_0_1', 'resolve', ['nobody.fixturens'])
      check(`a name the table lacks is answered with nothing, not an error (${JSON.stringify(unknown)})`, 'value' in unknown && (unknown.value as { ownerDefault: unknown }).ownerDefault === null)
      check('no question and no native dialog beyond the ones answered', await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await site.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
