// A link scheme has three choices: Ask each time, Open through Orivon, Don't open through Orivon. The Integrations page sends
// `setLinkChoice` (here sent straight from the page of Settings, as the page sends it) and reads the choice back in the snapshot.
// An ordinary loopback website holds the links. NOTHING LAUNCHES: every question is the panel under the address bar, and the
// system's app is observed and never reached. A clicked link handed to the system is launched by Chromium itself, which on Linux
// runs `xdg-open` and its siblings, stubs on PATH that record their argument; Windows hands it to its shell and macOS to `open`,
// which no script on PATH can stand in for, so there a clicked link is never sent to the system. A page's own `window.open`
// reaches `shell.openExternal` on every system, replaced by a recorder, so the system's app is observed everywhere.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-link-scheme-choices.test.ts
import { rmSync } from 'node:fs'
import { delimiter } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { appManifest, grantApp, startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { installedRow, installRow, openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, findViewShowing, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { backToSite, linksOf, OPENERS_ON_PATH, openedBySystem, stubOpenExternal, stubOpeners } from './link-scheme-support.js'

const HTML = 'text/html; charset=utf-8'
const JS = 'text/javascript'
const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}`
const MAGNET_AGAIN = `magnet:?xt=urn:btih:${'b'.repeat(40)}`
const MAILTO = 'mailto:someone@example.com'
const NOSTR = 'nostr:npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg'
const TORRENT: Integration = { type: 'link-scheme', id: 'torrent', name: 'Torrent', schemes: ['magnet'] }

const APP_SCRIPT = 'window.__links = []\norivon.app.onOpenUrl(function (url) { window.__links.push(url) })\n'
const APP_PAGE = '<!doctype html><title>torrent</title><body>torrent<script src="/app.js"></script></body>'
const SITE_PAGE = `<!doctype html><title>links</title><body>
<a id="magnet" href="${MAGNET}">magnet</a>
<button id="open" onclick="window.open('${MAGNET}')">open</button>
<button id="openmail" onclick="window.open('${MAILTO}')">mail</button>
<button id="twice" onclick="window.open('${MAGNET}'); setTimeout(function () { window.open('${MAGNET_AGAIN}') }, 700)">twice</button>
</body>`
// What a page does with no press at all: it sends the tab to the link by itself once it has loaded.
const AUTO_PAGE = `<!doctype html><title>auto</title><body>auto<script>setTimeout(function () { location.href = '${MAGNET}' }, 500)</script></body>`

let torrent: AppServer
let site: AppServer
let auto: AppServer
const scratch: string[] = []

beforeAll(async () => {
  torrent = await startAppServer({ '/': { type: HTML, body: APP_PAGE }, '/app.js': { type: JS, body: APP_SCRIPT } })
  site = await startAppServer({ '/': { type: HTML, body: SITE_PAGE } })
  auto = await startAppServer({ '/': { type: HTML, body: AUTO_PAGE } })
})
afterAll(async () => {
  for (const server of [torrent, site, auto]) await server.close()
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

type Reply = { ok: boolean, reason?: string }
type Snapshot = { groups: Array<{ type: string, key: string, linkChoice?: { current: string, openers: Array<{ id: string, key: string }> } }> }

/** Sends a request to the integrations domain from Settings, as its page does. */
async function send (page: Page, command: object): Promise<Reply> {
  return await page.evaluate(async (sent) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', sent), command) as Reply
}

/** What the snapshot says of a scheme's group. */
async function choiceOf (page: Page, scheme: string): Promise<{ current: string, openers: Array<{ id: string, key: string }> } | undefined> {
  const list = await send(page, { type: 'list' }) as unknown as Snapshot
  return list.groups.find((group) => group.type === 'link-scheme' && group.key === scheme)?.linkChoice
}

/** What a question that should not have been asked says, answered with Cancel so the run goes on; empty when none is open. */
const strayOf = (app: ElectronApplication) => async (): Promise<string> => {
  if (await questionGone(app)) return ''
  const said = JSON.stringify(await readQuestion(await waitQuestion(app)))
  await answerQuestion(app, 'Cancel')
  return said
}

async function launch (): Promise<{ app: ElectronApplication, chrome: Page, launched: () => string }> {
  const openers = stubOpeners(scratch)
  const { app, chrome } = await launchShell(OPENERS_ON_PATH ? { env: { PATH: `${openers.dir}${delimiter}${process.env['PATH'] ?? ''}` } } : {})
  await stubNativeDialogs(app)
  await stubOpenExternal(app)
  return { app, chrome, launched: openers.launched }
}

it('[app:scheme-link-system-choice-skips-the-question] a scheme set to Don\'t open through Orivon sends a link the person pressed straight to the system\'s app, and a link no press led to still asks', async () => {
  const { app, chrome, launched } = await launch()
  const stray = strayOf(app)
  try {
    await runPhase('the system choice', async (check) => {
      // The site first: Settings then opens in a tab of its own, and so does the page that loads the link by itself.
      const siteView = await visit(app, chrome, `${site.origin}/`)
      const siteTab = (await tabIds(chrome))[0]
      const settings = await openIntegrations(app, chrome, '/type/link-scheme')
      check('every scheme starts by asking each time until an integration is chosen to open it, but bitcoin:, which the build opens through the wallet package\'s links row', (await Promise.all(['magnet', 'nostr', 'mailto', 'bitcoin'].map(async (scheme) => (await choiceOf(settings, scheme))?.current))).join('|') === 'ask|ask|ask|orivon')
      check('the choice is set', (await send(settings, { type: 'setLinkChoice', scheme: 'magnet', choice: 'system' })).ok && (await choiceOf(settings, 'magnet'))?.current === 'system')
      check('mailto: has the three choices too', (await send(settings, { type: 'setLinkChoice', scheme: 'mailto', choice: 'system' })).ok && (await choiceOf(settings, 'mailto'))?.current === 'system')

      // A script that sends a fresh tab to the link as the page loads, with no press at all: the system is not reached, the person is asked.
      await visit(app, chrome, `${auto.origin}/`)
      const panel = await waitQuestion(app)
      await panel.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(panel)
      check('a link no press led to asks, as before the choice existed', /Open magnet link with your system's default app\?/.test(said.title + said.message), JSON.stringify(said))
      await answerQuestion(app, 'Cancel')
      await delay(ABSENCE_SETTLE_MS)
      check('and Cancel hands it to nobody', (await openedBySystem(app)).length === 0 && launched() === '' && await questionGone(app))

      await backToSite(chrome, siteView, siteTab)
      /** A real click on `selector` of the site, with what the page looked like when it could not be made. */
      const press = async (selector: string): Promise<void> => {
        try {
          await siteView.click(selector, { timeout: 8000 })
        } catch (error) {
          const seen = await siteView.evaluate((css) => { const box = document.querySelector(css)?.getBoundingClientRect(); return { state: document.visibilityState, box: box === undefined ? null : [box.x, box.y, box.width, box.height], inner: [innerWidth, innerHeight] } }, selector).catch(() => 'unreadable')
          check(`the page was pressed at ${selector}`, false, `${String(error).split('\n')[0] ?? ''} ${JSON.stringify(seen)} ${await stray()}`)
        }
      }

      // A window.open from a real press: the system's app is given exactly that link, and nothing asks.
      await press('#open')
      const handed = await waitFor(async () => (await openedBySystem(app)).length === 1 || !(await questionGone(app)))
      const strayed = await stray()
      check('a window.open after a press goes to the system with no question', handed && (await openedBySystem(app))[0] === MAGNET && strayed === '', `${JSON.stringify(await openedBySystem(app))} ${strayed}`)

      // A real click on the link itself: observed where a program on PATH can stand in for the system.
      if (OPENERS_ON_PATH) {
        await backToSite(chrome, siteView, siteTab)
        await press('#magnet')
        check('a clicked link goes to the system with no question', await waitFor(() => launched().includes(MAGNET)) && await questionGone(app), launched())
      }

      // mailto: has the same choices, and a window.open of it is seen on every system.
      const afterMagnets = (await openedBySystem(app)).length
      await backToSite(chrome, siteView, siteTab)
      await press('#openmail')
      check('a mailto: link a page opens after a press goes to the system with no question', await waitFor(async () => (await openedBySystem(app)).length === afterMagnets + 1) && (await openedBySystem(app)).at(-1) === MAILTO && await questionGone(app), JSON.stringify(await openedBySystem(app)))

      // One press is one link: the second open of the same press goes nowhere and asks nothing.
      const before = (await openedBySystem(app)).length
      await backToSite(chrome, siteView, siteTab)
      await press('#twice')
      check('the first open of a press goes to the system', await waitFor(async () => (await openedBySystem(app)).length === before + 1) && (await openedBySystem(app)).at(-1) === MAGNET, JSON.stringify(await openedBySystem(app)))
      await delay(ABSENCE_SETTLE_MS + 700)
      check('the second open of the same press reaches nothing and asks nothing', (await openedBySystem(app)).length === before + 1 && await questionGone(app), JSON.stringify(await openedBySystem(app)))

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:scheme-link-choices-ask-orivon-or-system] Ask each time asks, Open through Orivon sends the link to the integration, and the choice is refused where nothing opens the scheme', async () => {
  const { app, chrome, launched } = await launch()
  try {
    await runPhase('the three choices', async (check) => {
      await grantApp(app, torrent.origin, { ...appManifest('choices-torrent', { fs: { quotaBytes: 1024 }, protocols: ['magnet'] }), name: 'Torrent' }, [{ capability: 'fs', patterns: [] }])
      await installRow(app, installedRow(TORRENT, 'magnet', torrent.origin))
      // The site first: Settings then opens in a tab of its own, and stays there for the requests.
      const siteView = await visit(app, chrome, `${site.origin}/`)
      const siteTab = (await tabIds(chrome))[0]
      const settings = await openIntegrations(app, chrome, '/type/link-scheme')

      const group = await choiceOf(settings, 'magnet')
      const row = group?.openers[0]?.id ?? ''
      check('the snapshot names the integration that can open magnet: and nothing opens nostr:', group?.openers.length === 1 && row.startsWith(`${torrent.origin}#`) && (await choiceOf(settings, 'nostr'))?.openers.length === 0, JSON.stringify(group))
      check('Open through Orivon is refused for a scheme nothing opens, with no choice changed', (await send(settings, { type: 'setLinkChoice', scheme: 'nostr', choice: 'orivon' })).reason === 'wrong-state' && (await choiceOf(settings, 'nostr'))?.current === 'ask')
      check('a request that is not one of the three choices is refused', (await send(settings, { type: 'setLinkChoice', scheme: 'magnet', choice: 'always' })).reason === 'invalid-request')
      check('a scheme the gate never hands on has no choice to set', (await send(settings, { type: 'setLinkChoice', scheme: 'javascript', choice: 'system' })).reason === 'unknown-entry')

      await backToSite(chrome, siteView, siteTab)

      // Ask each time: the question names the site's integration beside the system's app.
      await siteView.click('#open')
      const asking = await waitQuestion(app)
      await asking.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(asking)
      check('Ask each time asks, offering the integration beside the system\'s app', said.buttons.some((label) => label.startsWith('Open in ')) && said.buttons.includes('Open with your system\'s app') && /calls itself "Torrent"/.test(said.detail), JSON.stringify(said))
      await answerQuestion(app, 'Cancel')
      await delay(ABSENCE_SETTLE_MS)
      check('and Cancel hands it to nobody', (await openedBySystem(app)).length === 0 && launched() === '')

      // Open through Orivon: the integration takes the link, no question, nothing to the system.
      check('Open through Orivon, naming the integration, is set', (await send(settings, { type: 'setLinkChoice', scheme: 'magnet', choice: 'orivon', id: row })).ok && (await choiceOf(settings, 'magnet'))?.current === 'orivon')
      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#open')
      check('the integration opens in a tab of its own', await waitFor(() => findViewShowing(app, chrome, `${torrent.origin}/`) !== undefined))
      const appView = findViewShowing(app, chrome, `${torrent.origin}/`) as Page
      check('and is sent exactly that link, with no question asked', await waitFor(async () => (await linksOf(appView)).length === 1) && (await linksOf(appView))[0] === MAGNET && await questionGone(app))
      check('the system was handed nothing', (await openedBySystem(app)).length === 0 && launched() === '')

      // Back to Ask each time: the question returns.
      check('Ask each time is set again', (await send(settings, { type: 'setLinkChoice', scheme: 'magnet', choice: 'ask' })).ok && (await choiceOf(settings, 'magnet'))?.current === 'ask')
      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#open')
      const again = await waitQuestion(app)
      await again.waitForSelector('.q:not(.arming)')
      await answerQuestion(app, 'Cancel')
      await delay(ABSENCE_SETTLE_MS)
      check('and the link asks again', (await linksOf(appView)).length === 1 && (await openedBySystem(app)).length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
