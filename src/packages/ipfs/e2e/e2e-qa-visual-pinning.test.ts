// Visual QA of keeping a published site at a pinning service, in light and in dark, audited, compared with a machine-local pixel baseline and written to
// qa-artifacts/latest/states/ for a reader (npm run qa:report lists them). The states: the form of the IPFS package's own page (drawn in the node declaration's session, its pinning
// section scrolled into view) before a service is named; the form after a
// service did not take the token, with the refusal under the token and what was typed in the address kept; the section once a service is connected; the
// sheet that asks for the person's yes and names the service; and a site's row in Settings > Web3sites with one published folder in each state the
// service can hold it in. The service, the IPFS node and the site are stand-ins of the suite, and every place a port is drawn is left out of the comparison.
//
// Run: npm run qa:visual      First run on a machine records baselines;
//      ORIVON_QA_UPDATE_BASELINES=1 re-records after an intended change.

import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { yesSheet } from '../../../main/announce/yes-sheet.js'
import { createFixtureNetwork } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { startFixturePinningService } from '../../../../test/apps/pinning-service/service.mjs'
import { openSite, runCode, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { keepFolder } from '../../../../test/integrations/swarm-publish-support.js'
import { runPhase } from '../../../../test/support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { captureState, checkState, prepareWindow, SCHEMES } from '../../../../test/support/qa-visual.js'
import type { Check, Rect, StateSpec } from '../../../../test/support/qa-visual.js'
import { answerQuestion, askDevQuestion, noNativeDialogs, panelFits, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab } from '../../../../test/support/web3site-data-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { drawnPage, openPackagePage } from '../../../../test/support/package-gui-support.js'
import { originOf } from '../../../main/integrations/install-entry-points.js'
import { IPFS_GUI } from '../gui/paths.js'
import { IPFS_PACKET } from '../listing.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TALL = { width: 1280, height: 1000 }
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SHORT = `${CID.slice(0, 8)}...${CID.slice(-6)}`
const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
const GRANTS = [{ code: 'IPFS_0_2', groups: ['read', 'store', 'preview', 'inspect', 'publish', 'address'] }]
const IPFS_GUI_URL = `${originOf(IPFS_PACKET)}/${IPFS_GUI}`

/** The package's own page, drawn in the node declaration's session over the package page's body: its pinning section is the form, once the pinning integration has said what it keeps. */
async function openSection (app: ElectronApplication, chrome: Page): Promise<Page> {
  await openPackagePage(app, chrome, 'orivon.ipfs')
  expect(await waitFor(() => drawnPage(app, IPFS_GUI_URL) !== undefined, 60_000)).toBe(true)
  const page = drawnPage(app, IPFS_GUI_URL) as Page
  await page.waitForSelector('#pinning-form, #pinning-connected', { state: 'attached' })
  await page.waitForSelector('#pinning-connect', { state: 'visible' })
  return page
}

async function state (check: Check, app: ElectronApplication, name: string, spec: StateSpec): Promise<void> {
  await prepareWindow(app, TALL)
  checkState(check, await captureState(app, name, spec))
}

/**
 * The box of every element `selector` matches, in window coordinates: a page is a view of the window, so its own coordinates are moved by those of the view
 * that shows it (the package page or Settings, whichever `settings` is: the two sit at different heights under the tab strip and the toolbar). The boxes are
 * read in one step of the page, because the section is drawn again each time main answers a status read: a node found before that redraw has no box after it,
 * and a box asked for node by node comes back null whenever a redraw falls between two of the asks. A page no view shows is an error, never an offset of zero.
 */
async function rectsOf (app: ElectronApplication, settings: Page, selector: string): Promise<Rect[]> {
  await settings.waitForSelector(selector, { state: 'attached' })
  const boxes = await settings.evaluate((found) => [...document.querySelectorAll(found)].map((element) => {
    const { x, y, width, height } = element.getBoundingClientRect()
    return { x, y, width, height }
  }), selector)
  if (boxes.length === 0) throw new Error(`nothing on the page matches ${selector}`)
  const view = await app.evaluate(({ BaseWindow }, url) => {
    const [win] = BaseWindow.getAllWindows()
    const views = (win?.contentView.children ?? []) as unknown as Array<{ getBounds: () => { x: number, y: number }, getVisible: () => boolean, webContents?: { getURL: () => string } }>
    return views.find((v) => v.getVisible() && v.webContents?.getURL() === url)?.getBounds() ?? null
  }, settings.url())
  if (view === null) throw new Error(`no view of the window shows ${settings.url()}, so its boxes cannot be placed in the window`)
  return boxes.map((box) => {
    const x = Math.floor(view.x + box.x)
    const y = Math.floor(view.y + box.y)
    return { x, y, width: Math.ceil(view.x + box.x + box.width) - x, height: Math.ceil(view.y + box.y + box.height) - y }
  })
}

/** The box of the first element `selector` matches, in window coordinates. */
async function rectOf (app: ElectronApplication, settings: Page, selector: string): Promise<Rect> {
  const [first] = await rectsOf(app, settings, selector)
  return first as Rect
}

/** The pinning section at the top of the package's own page, nothing focused and the pointer in the empty margin, so no control wears its hover or focus look. */
async function rest (settings: Page): Promise<void> {
  await settings.evaluate(() => {
    const heading = [...document.querySelectorAll('h2')].find((each) => each.textContent === 'Pinning service')
    if (heading === undefined) throw new Error('the page has no Pinning service heading')
    heading.scrollIntoView({ block: 'start' })
    const active = document.activeElement
    if (active instanceof HTMLElement) active.blur()
  })
  await settings.mouse.move(1270, 20)
}

for (const scheme of SCHEMES) {
  it(`the IPFS package page shows the pinning service form, a refused token and the connected service (${scheme})`, async () => {
    const service = await startFixturePinningService()
    // The node's declaration draws the package's page, and a test build leaves it off unless a stand-in node is named.
    const standIn = await startNamedGateway({})
    const { app, chrome } = await launchShell({ scheme, env: { ORIVON_TEST_PASSWORD_KEYRING: '1', ORIVON_TEST_IPFS_NODE: standIn.url } })
    try {
      await runPhase('visual states of the form, the refusal and the connection', async (check) => {
        const settings = await openSection(app, chrome)
        await prepareWindow(app, TALL)
        await rest(settings)
        await state(check, app, `pinning-setting-empty-${scheme}`, {
          expected: 'orivon://integrations/GUI/orivon.ipfs is open in the package page: no Settings sidebar, a thin header band with the IPFS mark in a round-cornered tile at its left, the bold title "IPFS", under it the name "orivon.ipfs" in code type and the words "From ipfs.orivon.eth" with its verified mark, and the buttons "Info" and "Integrations" at its right. Under the header the body is the own page of the package, laid over it and scrolled by itself to its end: the bottom of the card of the node\'s settings is at the top, and under it the section "Pinning service" with its heading and an intro sentence that says a pinning service keeps a copy of a site you published so it stays reachable while this computer is off, that you choose it and pay it, and that Orivon asks it nothing until you connect one. The row "Pinning service" has a long help paragraph, and under it in the same row a form with three labelled fields: "Service address", "Gateway address, if the service has one" and "Access token" (its characters would show as dots), each empty with a grey placeholder, and a primary button "Connect". The row "Which service" follows with its help, which names two example services. Nothing is cut off or overlapping.',
          action: 'Opened orivon://integrations/GUI/orivon.ipfs in a test build with a stand-in IPFS node and no pinning service connected, and scrolled the package\'s own page to its pinning section, which is the end of the page.'
        })

        await settings.fill('#pinning-url', service.url)
        await settings.fill('#pinning-gateway-url', service.url)
        await settings.fill('#pinning-token', 'a-token-this-service-never-made')
        await settings.click('#pinning-connect')
        // The service is on this computer, so the person is asked about its address once, before anything is sent to it.
        await answerQuestion(app, 'Allow')
        check('the refusal is drawn under the token', await waitFor(async () => (await settings.locator('#pinning-token-problem').textContent()) === 'the service did not accept the token'))
        check('the address and the gateway the person typed are kept', (await settings.inputValue('#pinning-url')) === service.url && (await settings.inputValue('#pinning-gateway-url')) === service.url)
        check('the token field is empty again', (await settings.inputValue('#pinning-token')) === '')
        await rest(settings)
        await state(check, app, `pinning-setting-refused-${scheme}`, {
          expected: 'The same section. The "Service address" and "Gateway address" fields hold the same http://127.0.0.1 address, the "Access token" field is empty again, and under it, in the problem colour, the line "the service did not accept the token". The Connect button is enabled. No field is outlined as a mistake that the problem line does not name.',
          action: 'Typed the stand-in service\'s address as both addresses and a token it never made, then pressed Connect. The port, which the OS picks, is left out of the comparison.',
          ignore: [await rectOf(app, settings, '#pinning-url'), await rectOf(app, settings, '#pinning-gateway-url')]
        })

        await settings.fill('#pinning-token', service.token)
        await settings.click('#pinning-connect')
        check('the service is connected', await waitFor(async () => await settings.locator('#pinning-connected').isVisible()))
        await rest(settings)
        await state(check, app, `pinning-setting-connected-${scheme}`, {
          expected: 'The same section with the form replaced by the connection: a line "Connected to 127.0.0.1:" and the port, a muted line "Its gateway, used to check a folder is served: 127.0.0.1:" and the port, a muted line "The token is kept in this computer\'s system keyring.", a muted line that forgetting the service does not remove what it holds, and a small button "Forget this service". No field and no token are shown.',
          action: 'Pressed Connect again with the token the stand-in service takes. The port, which the OS picks, is left out of the comparison.',
          ignore: [await rectOf(app, settings, '#pinning-host'), await rectOf(app, settings, '#pinning-gateway')]
        })
      })
    } finally {
      await closeElectron(app)
      await Promise.all([service.close(), standIn.close()])
    }
  }, QA_TEST_TIMEOUT_MS)
}

for (const scheme of SCHEMES) {
  it(`the sheet before announcing a folder names the pinning service and says the person pays it (${scheme})`, async () => {
    const { app } = await launchShell({ scheme })
    try {
      await stubNativeDialogs(app)
      await runPhase('visual state of the sheet that names a pinning service', async (check) => {
        await askDevQuestion(app, yesSheet(CID, 'https://garden.example', 'pins.example.org'))
        const panel = await waitQuestion(app)
        await panel.waitForSelector('.q:not(.arming)')
        const said = await readQuestion(panel)
        check('the sheet says a copy will be kept and names the service', said.message.includes('Your pinning service will also be asked to keep a copy'), said.message)
        check('it says the service holds everything in the folder and that the person pays it', said.facts.some((fact) => fact.includes('A copy is kept at pins.example.org, your pinning service: it holds everything in this folder, and you pay it')), JSON.stringify(said.facts))
        check('the folder is named in its short form and the two answers are there', said.facts[0] === `Folder: ${SHORT}` && said.buttons.join('|') === 'Not now|Publish', JSON.stringify([said.facts, said.buttons]))
        const fit = await panelFits(panel)
        check('the card sits inside its view, uncut, and does not scroll', fit.fits, fit.detail)
        await state(check, app, `announce-sheet-pinning-${scheme}`, {
          expected: `A question panel floats under the address pill with a warning look and the site garden.example in its header. The heading reads "Publish this site?"; the sentence under it ends "Your pinning service will also be asked to keep a copy, so the site stays reachable while this computer is off." Four short lines follow: "Folder: ${SHORT}"; "Reachable: from this computer, through the relay you set, while Orivon is running. A copy is kept at pins.example.org, your pinning service: it holds everything in this folder, and you pay it"; the Linkable line; and "It cannot be taken back: copies other people fetch stay with them". A link "Open a preview of what will be published" sits under them, then a muted paragraph "Visitors do not see this computer's internet address, but the relay you set does, and every visit.", and the buttons Not now (outlined, carrying the focus ring) and Publish (filled). The long second line wraps inside the card and nothing is cut or scrolls.`,
          action: 'Asked the panel the sheet the announcer draws when a pinning service is set, through the test hook.',
          pointer: 'keep'
        })
        await answerQuestion(app, 'Not now')
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
    }
  }, QA_TEST_TIMEOUT_MS)
}

const FOLDERS: ReadonlyArray<{ mode: 'funds' | 'freeze-queued' | 'freeze-pinning' | 'normal', files: Record<string, string> }> = [
  { mode: 'funds', files: { 'index.html': '<!doctype html><title>no funds</title>' } },
  { mode: 'freeze-queued', files: { 'index.html': '<!doctype html><title>queued</title>' } },
  { mode: 'freeze-pinning', files: { 'index.html': '<!doctype html><title>pinning</title>' } },
  { mode: 'normal', files: { 'index.html': '<!doctype html><title>kept</title>' } }
]

const call = async (site: AppServer, view: Page, fn: string, args: unknown[] = []): Promise<StepOutcome> => (await runCode(site, view, 'IPFS_0_2', [{ fn, args }])).steps[0] as StepOutcome

for (const scheme of SCHEMES) {
  it(`a site's row in Settings shows each folder it published and what the pinning service holds of it: failed, queued, fetching and kept (${scheme})`, async () => {
    const network = createFixtureNetwork()
    const node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns', network })
    const publicGateway = await startNamedGateway({})
    const service = await startFixturePinningService({ network })
    const { app, chrome } = await launchShell({
      scheme,
      seedProfile: async (dir) => { await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } })) },
      env: {
        ORIVON_TEST_PASSWORD_KEYRING: '1',
        ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
        ...ipfsGatewayEnv(publicGateway),
        ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
        ORIVON_TEST_IPFS_NODE: node.url,
        ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
      }
    })
    const servers: AppServer[] = []
    try {
      await stubNativeDialogs(app)
      expect(await verifierListening(app)).toBe(true)
      await runPhase('visual state of a site row with a folder in each pin state', async (check) => {
        const form = await openSection(app, chrome)
        await form.fill('#pinning-url', service.url)
        await form.fill('#pinning-gateway-url', service.url)
        await form.fill('#pinning-token', service.token)
        await form.click('#pinning-connect')
        await answerQuestion(app, 'Allow')
        expect(await waitFor(async () => await form.locator('#pinning-connected').isVisible())).toBe(true)
        await closeSiteTab(app, chrome, await activeTabId(chrome), 'orivon://integrations/GUI/')

        const { site, view } = await openSite(app, chrome, 'qa-pins', GRANTS)
        servers.push(site)
        const cids: string[] = []
        for (const [index, folder] of FOLDERS.entries()) {
          const cid = await keepFolder(site, view, folder.files)
          cids.push(cid)
          service.behave(folder.mode)
          const asking = call(site, view, 'provide', [cid])
          const panel = await waitQuestion(app)
          await panel.waitForSelector('.q:not(.arming)')
          await answerQuestion(app, 'Publish')
          expect(await asking).toMatchObject({ ok: true, value: { verdict: 'ok' } })
          expect(await waitFor(() => service.requests.filter((request) => request.method === 'POST').length === index + 1)).toBe(true)
        }
        service.behave('normal')
        const states = async (): Promise<string[]> => {
          const answer = await call(site, view, 'published')
          const sites = answer.ok ? (answer.value as { sites: Array<{ cid: string, pin: { state: string } }> }).sites : []
          return cids.map((cid) => sites.find((one) => one.cid === cid)?.pin.state ?? 'missing')
        }
        const settled = await waitFor(async () => (await states()).join('|') === 'failed|queued|pinning|pinned', 30_000)
        check('the page reads failed, queued, pinning and pinned for the four folders', settled, (await states()).join('|'))

        const page = await openSettings(app, chrome, '/apps')
        const row = await openWeb3site(page, 'Behaviour qa-pins')
        check('the row lists the four folders', await waitFor(async () => (await row.locator('.w3s-published-folder').count()) === 4), String(await row.locator('.w3s-published-folder').count()))
        const host = `127.0.0.1:${new URL(service.url).port}`
        const words = (await row.locator('.w3s-pin').allTextContents()).sort()
        check('each folder says what the service holds of it, in words', JSON.stringify(words) === JSON.stringify([`${host} is fetching it`, `Kept at ${host}`, `Not kept at ${host}: the service says the account has no funds left`, `Queued at ${host}`].sort()), JSON.stringify(words))
        check('the row says this computer must stay on until every folder is kept', (await row.locator('.w3s-published-note').textContent())?.includes('Keep this computer on') === true)
        await page.evaluate(() => {
          document.querySelector('.w3s-published')?.scrollIntoView({ block: 'center' })
          const active = document.activeElement
          if (active instanceof HTMLElement) active.blur()
        })
        await page.mouse.move(1270, 20)
        await state(check, app, `web3site-row-pinning-${scheme}`, {
          expected: 'orivon://settings/apps with the row of the site "Behaviour qa-pins" open and scrolled to its "Published from this computer" block. Four lines, each a short content id in code type, the muted word "Announced" and a coloured line about the pinning service: one "Not kept at 127.0.0.1:... : the service says the account has no funds left" in the problem colour, one "Queued at 127.0.0.1:..." and one "127.0.0.1:... is fetching it" in the waiting colour, and one "Kept at 127.0.0.1:..." in the good colour. Under the list a muted line says to keep this computer on until a folder shows as kept. Nothing is cut off, overlapping or unreadable in either scheme.',
          action: 'Connected the stand-in pinning service on the IPFS package page, published four folders of one site while the service refused the first for funds, left the second queued, left the third fetching and kept the fourth, then opened the site\'s row. The ports, which the OS picks, are left out of the comparison.',
          ignore: [...await rectsOf(app, page, '.w3s-domain'), ...await rectsOf(app, page, '.w3s-pin')]
        })
        check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      })
    } finally {
      await closeElectron(app)
      await Promise.all([...servers.map(async (server) => { await server.close() }), node.close(), publicGateway.close(), service.close()])
    }
  }, QA_TEST_TIMEOUT_MS)
}
