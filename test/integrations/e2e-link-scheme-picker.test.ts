// A link of a scheme more than two apps can take asks with a list to pick from, not a row of buttons, and the app picked with
// Always ticked is the default for the scheme: kept in the registry of integrations, taken back from Settings. A choice an
// earlier version kept in `scheme-handlers.json` is still the default after the move into the registry. An ordinary
// loopback website holds the links and each is a real click or a real `window.open`. NOTHING LAUNCHES: every question is the
// panel under the address bar, read and answered by its real buttons, and the system's app is never reached. A clicked link
// the person sends to the system is launched by Chromium itself: on Linux through `xdg-open` and its siblings, which are stubs
// on PATH that record their argument. Windows hands it to its shell and macOS to `open`, which no script on PATH can stand in
// for, so there that answer is Cancel. A page's own `window.open` reaches `shell.openExternal` on every system, replaced by a
// recorder, so the system's app is chosen and observed everywhere.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-link-scheme-picker.test.ts
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { appManifest, grantApp, startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, delay, evaluateRetrying, findViewShowing, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { openWeb3site } from '../support/web3sites-support.js'

const HTML = 'text/html; charset=utf-8'
const JS = 'text/javascript'
const NOSTR = 'nostr:npub10elfcs4fr0l0r8af98jlmgdh9c8tcxjvz9qkw038js35mp4dma8qzvjptg'
const NOSTR_AGAIN = 'nostr:npub180cvv07tjdrrgpa0j7j7tmnyl2yr6yr7l8j4s3evf6u64th6gkwsyjh6w6'
const NOSTR_OPENED = 'nostr:npub1s5r5lcfx4dm9dw0gzcjz6u2nyrdt8ppv3kfk5vyqukfwc3h7vqfqm56xnd'
const MAGNET = `magnet:?xt=urn:btih:${'a'.repeat(40)}`
const NAMES = ['Alpha wallet', 'Beta wallet', 'Gamma wallet'] as const
const SYSTEM = 'Your system\'s app'

const APP_SCRIPT = 'window.__links = []\norivon.app.onOpenUrl(function (url) { window.__links.push(url) })\n'
const APP_PAGE = '<!doctype html><title>wallet</title><body>wallet<script src="/app.js"></script></body>'
const SITE_PAGE = `<!doctype html><title>links</title><body><a id="first" href="${NOSTR}">pay</a><a id="again" href="${NOSTR_AGAIN}">pay more</a><a id="magnet" href="${MAGNET}">magnet</a><button id="open" onclick="window.open('${NOSTR_OPENED}')">open</button></body>`

let wallets: AppServer[]
let site: AppServer
const scratch: string[] = []

beforeAll(async () => {
  wallets = await Promise.all(NAMES.map(async () => await startAppServer({ '/': { type: HTML, body: APP_PAGE }, '/app.js': { type: JS, body: APP_SCRIPT } })))
  site = await startAppServer({ '/': { type: HTML, body: SITE_PAGE } })
})
afterAll(async () => {
  for (const server of [...wallets, site]) await server.close()
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Whether a link launched through Chromium's opener can be observed: only Linux runs a program found on PATH. */
const OPENERS_ON_PATH = process.platform !== 'win32' && process.platform !== 'darwin'

/** `xdg-open` and its siblings on PATH, recording what they are given and launching nothing. */
function stubOpeners (): { dir: string, launched: () => string } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-e2e-openers-'))
  scratch.push(dir)
  const log = join(dir, 'launched.log')
  for (const name of ['xdg-open', 'gio', 'gnome-open', 'kde-open', 'kde-open5', 'exo-open', 'gvfs-open']) {
    writeFileSync(join(dir, name), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${log}'\nexit 0\n`)
    chmodSync(join(dir, name), 0o755)
  }
  return { dir, launched: () => { try { return readFileSync(log, 'utf8') } catch { return '' } } }
}

async function launchWith (protocols: ReadonlyArray<{ server: AppServer, name: string, scheme: string }>, seed?: (dir: string) => void): Promise<{ app: ElectronApplication, chrome: Page, launched: () => string }> {
  const openers = stubOpeners()
  const { app, chrome } = await launchShell({ ...(OPENERS_ON_PATH ? { env: { PATH: `${openers.dir}${delimiter}${process.env['PATH'] ?? ''}` } } : {}), ...(seed === undefined ? {} : { seedProfile: seed }) })
  await stubNativeDialogs(app)
  for (const { server, name, scheme } of protocols) {
    await grantApp(app, server.origin, { ...appManifest(`picker-${name.split(' ')[0]?.toLowerCase() ?? 'app'}`, { fs: { quotaBytes: 1024 }, protocols: [scheme] }), name }, [{ capability: 'fs', patterns: [] }])
  }
  return { app, chrome, launched: openers.launched }
}

/** Replaces `shell.openExternal`, the call a page's own `window.open` of a link ends in, with a recorder that launches nothing. */
async function stubOpenExternal (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ shell }) => {
    const g = globalThis as unknown as { __opened: string[] }
    g.__opened = []
    shell.openExternal = (async (url: string) => { g.__opened.push(url) }) as typeof shell.openExternal
  })
}
const openedBySystem = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() => (globalThis as unknown as { __opened: string[] }).__opened)

const linksOf = async (view: Page): Promise<string[]> => await evaluateRetrying(view, () => (window as unknown as { __links?: string[] }).__links ?? [])
const viewOf = (app: ElectronApplication, chrome: Page, server: AppServer): Page | undefined => findViewShowing(app, chrome, `${server.origin}/`)
const hostOf = (server: AppServer): string => new URL(server.origin).host

async function backToSite (chrome: Page, siteView: Page, siteTab: string | undefined): Promise<void> {
  await chrome.click(`.tab[data-id="${String(siteTab)}"]`)
  await waitFor(async () => (await evaluateRetrying(siteView, () => document.visibilityState)) === 'visible')
}

it('[app:scheme-link-three-handlers-pick-one] [app:scheme-link-always-skips-the-question] a link three apps can take is a list with the system\'s app selected; Always makes the app picked the default; Settings takes it back', async () => {
  const { app, chrome, launched } = await launchWith(wallets.map((server, index) => ({ server, name: NAMES[index] ?? '', scheme: 'nostr' })))
  try {
    await runPhase('a list of three apps', async (check) => {
      const siteView = await visit(app, chrome, `${site.origin}/`)
      const siteTab = (await tabIds(chrome))[0]

      await siteView.click('#first')
      const panel = await waitQuestion(app)
      await panel.waitForSelector('.q:not(.arming)')
      const said = await readQuestion(panel)
      const details = await panel.locator('.q-option-detail').allTextContents()
      check('[app:scheme-link-three-handlers-pick-one] the question is headed with the scheme and shows the whole link', said.title === 'Open nostr: link with' && said.message.includes(NOSTR), JSON.stringify(said))
      check('[app:scheme-link-three-handlers-pick-one] the three apps are listed by name, then the system\'s app, which is selected', said.options.join('|') === [...NAMES, SYSTEM].join('|') && said.picked === SYSTEM, JSON.stringify(said))
      check('[app:scheme-link-three-handlers-pick-one] each app\'s address is beneath its name', wallets.every((server, index) => details[index] === `http://${hostOf(server)}`), JSON.stringify(details))
      check('[app:scheme-link-three-handlers-pick-one] the buttons are Cancel and Open, with the box for Always', said.buttons.join('|') === 'Cancel|Open' && /nostr: links/.test(await panel.locator('.q-check').innerText()), JSON.stringify(said))

      if (OPENERS_ON_PATH) {
        await answerQuestion(app, 'Open')
        check('[app:scheme-link-three-handlers-pick-one] Open with the system\'s app selected hands the clicked link to the system and to no app', await waitFor(() => launched().includes(NOSTR)) && wallets.every((server) => viewOf(app, chrome, server) === undefined), launched())
      } else {
        await answerQuestion(app, 'Cancel')
        check('[app:scheme-link-three-handlers-pick-one] Cancel on a clicked link hands it to no app', await waitFor(async () => await questionGone(app)) && wallets.every((server) => viewOf(app, chrome, server) === undefined))
      }

      // A page's own window.open is the same link and the same question; its system choice is seen on every system.
      await stubOpenExternal(app)
      const tabsBeforeOpen = (await tabIds(chrome)).length
      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#open')
      const opening = await waitQuestion(app)
      await opening.waitForSelector('.q:not(.arming)')
      const openingSaid = await readQuestion(opening)
      check('[app:scheme-link-three-handlers-pick-one] a window.open of the link asks the same list, with the system\'s app selected', openingSaid.options.join('|') === [...NAMES, SYSTEM].join('|') && openingSaid.picked === SYSTEM, JSON.stringify(openingSaid))
      await answerQuestion(app, 'Open')
      check('[app:scheme-link-three-handlers-pick-one] Open with the system\'s app selected hands exactly that link to the system', await waitFor(async () => (await openedBySystem(app)).length === 1) && (await openedBySystem(app))[0] === NOSTR_OPENED, JSON.stringify(await openedBySystem(app)))
      await delay(ABSENCE_SETTLE_MS)
      check('[app:scheme-link-three-handlers-pick-one] choosing the system\'s app sends no app the link and opens no tab', wallets.every((server) => viewOf(app, chrome, server) === undefined) && (await openedBySystem(app)).length === 1 && (await tabIds(chrome)).length === tabsBeforeOpen, JSON.stringify(await openedBySystem(app)))

      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#again')
      const second = await waitQuestion(app)
      await second.waitForSelector('.q:not(.arming)')
      await second.locator('.q-option[data-option="app-1"]').click()
      check('[app:scheme-link-three-handlers-pick-one] picking the second app moves the selection', await waitFor(async () => (await readQuestion(second)).picked === NAMES[1]))
      await second.check('.q-check input')
      await answerQuestion(app, 'Open')
      const beta = wallets[1] as AppServer
      check('[app:scheme-link-three-handlers-pick-one] Open sends the link to the app picked, and to no other', await waitFor(() => viewOf(app, chrome, beta) !== undefined)
        && await waitFor(async () => (await linksOf(viewOf(app, chrome, beta) as Page)).length === 1)
        && (await linksOf(viewOf(app, chrome, beta) as Page))[0] === NOSTR_AGAIN
        && viewOf(app, chrome, wallets[0] as AppServer) === undefined && viewOf(app, chrome, wallets[2] as AppServer) === undefined)

      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#first')
      const betaView = viewOf(app, chrome, beta) as Page
      check('[app:scheme-link-always-skips-the-question] after Always the next link goes to that app with no question', await waitFor(async () => (await linksOf(betaView)).length === 2) && (await linksOf(betaView))[1] === NOSTR && await questionGone(app))

      await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/apps') })
      expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
      const settings = app.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
      const card = await openWeb3site(settings, new URL(beta.origin).port)
      check('[app:scheme-link-always-skips-the-question] Settings lists the default in the site\'s panel and says where the choice is made for every site', /Opens nostr links/.test(await card.innerText()) && /Integrations, under Link schemes/.test(await card.innerText()), await card.innerText())
      await card.locator('li', { hasText: 'Opens nostr links' }).locator('.switch').click()
      check('switching it off takes the choice back', await waitFor(async () => !/Opens nostr links/.test(await card.innerText())))

      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#again')
      const asked = await readQuestion(await waitQuestion(app))
      check('[app:scheme-link-always-skips-the-question] after the choice is taken back the next link asks again, with the same list', asked.options.join('|') === [...NAMES, SYSTEM].join('|') && (await linksOf(betaView)).length === 2, JSON.stringify(asked))
      await answerQuestion(app, 'Cancel')
      await delay(ABSENCE_SETTLE_MS)
      check('Cancel delivers the link nowhere', (await linksOf(betaView)).length === 2 && !launched().includes(NOSTR_AGAIN))
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:scheme-link-default-survives-an-update] an app an earlier version chose for a scheme is still the default, and the file it was kept in is set aside as a copy', async () => {
  const torrent = wallets[0] as AppServer
  const { app, chrome, launched } = await launchWith([{ server: torrent, name: NAMES[0], scheme: 'magnet' }], (dir) => {
    writeFileSync(join(dir, 'scheme-handlers.json'), JSON.stringify({ version: 1, schemes: { magnet: torrent.origin } }))
  })
  try {
    await runPhase('a choice kept by an earlier version', async (check) => {
      const profile = profileDirOf(app) as string
      check('[app:scheme-link-default-survives-an-update] the file is set aside beside itself with what it held', !existsSync(join(profile, 'scheme-handlers.json')) && JSON.parse(readFileSync(join(profile, 'scheme-handlers.json.bak'), 'utf8')).schemes?.magnet === torrent.origin)

      const siteView = await visit(app, chrome, `${site.origin}/`)
      await siteView.click('#magnet')
      check('[app:scheme-link-default-survives-an-update] a magnet link goes to that app with no question', await waitFor(() => viewOf(app, chrome, torrent) !== undefined) && await questionGone(app) && launched() === '')
      const view = viewOf(app, chrome, torrent) as Page
      check('[app:scheme-link-default-survives-an-update] and the app is sent exactly that link', await waitFor(async () => (await linksOf(view)).length === 1) && (await linksOf(view))[0] === MAGNET)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
