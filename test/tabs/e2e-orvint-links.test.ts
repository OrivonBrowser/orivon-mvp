// The one link a website may give into the browser's own pages: `orvint://GUI/<package.name>` opens the GUI page of that
// package, only for a real press, once for each press, with the opener's page left where it was. Every other `orvint`
// address does nothing and leaves a line for the report; nothing under `orvint` reaches the system's opener or a question.
// Real mouse clicks drive the pages (they reach the browser process as input); a script's own link or window.open does
// not count, and neither does a frame of another site in the page (one press is one mark for the whole tab). What a page
// opens is read as the address the shell was told to load (`navigations`), since the Settings
// page that answers `orivon://integrations/GUI/<name>` until the GUI page exists replaces it with `orivon://settings/integrations`.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/tabs/e2e-orvint-links.test.ts
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { ElectronApplication, Frame, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput } from '../support/launch-electron.mjs'
import { noNativeDialogs, questionGone, stubNativeDialogs } from '../support/question-support.js'
import { html, launchShell, QA_TEST_TIMEOUT_MS, startServer, visit } from '../support/qa-helpers.js'
import type { FixtureServer } from '../support/qa-helpers.js'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, evaluateRetrying, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { PKG_GUI, PKG_PLAIN } from '../support/package-gui-support.js'

/** The address a tab of the shell is first told to load for the GUI page of `name`: the one `orvint://GUI/<name>` stands for. */
const GUI_PAGE = (name: string): RegExp => new RegExp(`^orivon://(?:settings/)?integrations/GUI/${name.replace(/\./g, '\\.')}$`)

const PAGES: Record<string, string> = {
  '/': `<!doctype html><title>links</title><body style="font:16px sans-serif">
<a id="gui" href="orvint://GUI/${PKG_GUI}">gui</a>
<a id="folded" href="ORVINT://gui/${PKG_PLAIN}/">folded</a>
<a id="settings" href="orvint://settings">settings</a>
<a id="history" href="orvint://history">history</a>
<a id="up" href="orvint://GUI/../x">up</a>
<a id="query" href="orvint://GUI/a.b?x=1">query</a>
<a id="slashless" href="orvint:GUI/${PKG_GUI}">slashless</a>
<a id="encoded" href="orvint://GUI/%63${PKG_GUI.slice(1)}">encoded</a>
<a id="deeper" href="orvint://GUI/${PKG_GUI}/install">deeper</a>
<a id="upper" href="orvint://GUI/${PKG_GUI.toUpperCase()}">upper</a>
<button id="open">open</button> <button id="twice">twice</button>
<script>
window.__alive = 'yes'
document.getElementById('open').onclick = () => { window.open('orvint://GUI/${PKG_GUI}', '_blank', 'noopener,noreferrer') }
document.getElementById('twice').onclick = () => {
  window.open('orvint://GUI/${PKG_GUI}')
  setTimeout(() => { window.open('orvint://GUI/${PKG_PLAIN}') }, 700)
}
</script>`,
  '/auto': `<!doctype html><title>auto</title><body><a id="link" href="orvint://GUI/${PKG_GUI}">gui</a>
<script>
window.__alive = 'yes'
setTimeout(() => {
  window.open('orvint://GUI/${PKG_GUI}')
  document.getElementById('link').click()
  document.getElementById('link').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  location.href = 'orvint://GUI/${PKG_GUI}'
}, 300)
</script>`
}

/** A page of another site, as an ad is embedded: links, a window.open and a message from the page around it that makes it open one. */
const AD_PAGE = `<!doctype html><title>ad</title><body style="font:16px sans-serif">
<a id="adlink" href="orvint://GUI/${PKG_PLAIN}">ad link</a>
<a id="adblank" target="_blank" href="orvint://GUI/${PKG_PLAIN}">ad blank</a>
<button id="adopen">ad open</button>
<script>
document.getElementById('adopen').onclick = () => { window.open('orvint://GUI/${PKG_PLAIN}') }
window.addEventListener('message', () => { window.open('orvint://GUI/${PKG_PLAIN}'); location.href = 'orvint://GUI/${PKG_PLAIN}' })
</script>`

/** A page with its own links and the frame of another site (`ad`): the page's own link and window.open, and a button that tells the frame to open the link with the press the person made in the page. */
const framedPage = (ad: string): string => `<!doctype html><title>framed</title><body style="font:16px sans-serif">
<a id="own" href="orvint://GUI/${PKG_GUI}">own</a> <button id="ownopen">own open</button> <button id="relay">relay</button><br>
<iframe id="ad" src="${ad}/ad" width="420" height="110"></iframe>
<script>
window.__alive = 'yes'
document.getElementById('ownopen').onclick = () => { window.open('orvint://GUI/${PKG_GUI}') }
document.getElementById('relay').onclick = () => { document.getElementById('ad').contentWindow.postMessage('go', '*') }
</script>`

let site: FixtureServer
let autoSite: FixtureServer
let adSite: FixtureServer
let framedSite: FixtureServer
const scratch: string[] = []

beforeAll(async () => {
  const serve = async (): Promise<FixtureServer> => await startServer((request, response) => { html(response, PAGES[new URL(request.url ?? '/', 'http://x').pathname] ?? PAGES['/'] ?? '') })
  site = await serve()
  autoSite = await serve()
  adSite = await startServer((_request, response) => { html(response, AD_PAGE) })
  framedSite = await startServer((_request, response) => { html(response, framedPage(adSite.origin)) })
})
afterAll(async () => {
  await site.close()
  await autoSite.close()
  await adSite.close()
  await framedSite.close()
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Whether a link launched through Chromium's opener can be observed: only Linux runs a program found on PATH. */
const OPENERS_ON_PATH = process.platform !== 'win32' && process.platform !== 'darwin'

/** `xdg-open` and its siblings on PATH, recording what they are given and launching nothing: an `orvint` link that reached the system would show here. */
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

async function launch (): Promise<{ app: ElectronApplication, chrome: Page, launched: () => string }> {
  const openers = stubOpeners()
  const { app, chrome } = await launchShell(OPENERS_ON_PATH ? { env: { PATH: `${openers.dir}${delimiter}${process.env['PATH'] ?? ''}` } } : {})
  await stubNativeDialogs(app)
  return { app, chrome, launched: openers.launched }
}

/** The address of every page the shell holds, as the main process reads it. */
const addresses = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(({ webContents }) => webContents.getAllWebContents().filter((wc) => !wc.isDestroyed()).map((wc) => wc.getURL()))
/** The pages of the shell that answer an `orivon://` address. */
const shellPages = async (app: ElectronApplication): Promise<string[]> => (await addresses(app)).filter((address) => address.startsWith('orivon://'))

/** Starts writing down every address of the shell a page is told to load in its main frame, from now on and in every page made later. */
async function recordNavigations (app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app: electron }) => {
    const g = globalThis as unknown as { __orvintNavigations: string[] }
    g.__orvintNavigations = []
    electron.on('web-contents-created', (_event, wc) => {
      wc.on('did-start-navigation', (event: unknown, url: unknown, _inPlace: unknown, isMainFrame: unknown) => {
        const details = event as { url?: string, isMainFrame?: boolean }
        const address = typeof details.url === 'string' ? details.url : String(url)
        if ((details.isMainFrame ?? isMainFrame) === true && address.startsWith('orivon://')) g.__orvintNavigations.push(address)
      })
    })
  })
}
const navigations = async (app: ElectronApplication): Promise<string[]> => await app.evaluate(() => [...(globalThis as unknown as { __orvintNavigations: string[] }).__orvintNavigations])
/** The addresses of the GUI pages the shell was told to load. */
const guiNavigations = async (app: ElectronApplication): Promise<string[]> => (await navigations(app)).filter((address) => /integrations\/GUI\//.test(address))
const waitGui = async (app: ElectronApplication, count: number): Promise<boolean> => await waitFor(async () => (await guiNavigations(app)).length === count)

/** The tab in front is the one the shell opened, not the page's own. */
const frontTab = async (chrome: Page): Promise<string | undefined> => (await activeTabInfo(chrome)).activeId as string | undefined

async function closeTab (chrome: Page, id: string | undefined): Promise<void> {
  const before = (await tabIds(chrome)).length
  await chrome.hover(`.tab[data-id="${String(id)}"]`)
  await chrome.click(`.tab[data-id="${String(id)}"] .close`)
  expect(await waitFor(async () => (await tabIds(chrome)).length === before - 1)).toBe(true)
}

async function selectTab (chrome: Page, id: string | undefined): Promise<void> {
  await chrome.click(`.tab[data-id="${String(id)}"]`)
  expect(await waitFor(async () => (await frontTab(chrome)) === id)).toBe(true)
}

const aliveIn = async (view: Page): Promise<string | undefined> => await evaluateRetrying(view, () => (window as unknown as { __alive?: string }).__alive)

it('[app:orvint-link-opens-package-gui] a link or window.open to orvint://GUI/<package.name>, pressed by the person, opens that package\'s GUI page in front, once for each press, and the page that gave it stays where it was', async () => {
  const { app, chrome, launched } = await launch()
  try {
    await recordNavigations(app)
    await runPhase('orvint link opens a package GUI', async (check) => {
      const view = await visit(app, chrome, `${site.origin}/`)
      const opener = (await tabIds(chrome))[0]
      check('the page starts alone with no page of the shell open', (await tabIds(chrome)).length === 1 && (await shellPages(app)).length === 0)

      // A pressed link: one page of the shell opens in front, named for the package, and the opener does not move.
      await view.click('#gui')
      check('a pressed link opens the GUI page of the package it names', await waitGui(app, 1) && GUI_PAGE(PKG_GUI).test((await guiNavigations(app))[0] ?? ''), JSON.stringify(await navigations(app)))
      const guiTab = await frontTab(chrome)
      check('the page is in front, in a tab of its own beside the opener', guiTab !== opener && (await tabIds(chrome)).length === 2)
      check('the page that gave the link has not moved and kept its state', (await addresses(app)).includes(`${site.origin}/`) && await aliveIn(view) === 'yes')
      await delay(ABSENCE_SETTLE_MS)
      check('nothing reached the system\'s opener and no question was drawn', launched() === '' && await questionGone(app) && (await noNativeDialogs(app)).length === 0)

      // The scheme and the word GUI are read in any case, and one trailing slash names the same package.
      await closeTab(chrome, guiTab)
      await selectTab(chrome, opener)
      await view.click('#folded')
      check('the scheme and GUI in capitals, and a trailing slash, name the same package', await waitGui(app, 2) && GUI_PAGE(PKG_PLAIN).test((await guiNavigations(app))[1] ?? ''), JSON.stringify(await navigations(app)))
      const foldedTab = await frontTab(chrome)
      check('and it is the only page of the shell', await waitFor(async () => (await shellPages(app)).length === 1), JSON.stringify(await shellPages(app)))
      await closeTab(chrome, foldedTab)
      await selectTab(chrome, opener)

      // window.open with a press, as shell.openExternal makes it: the same door. A second open from the same press is refused.
      await view.click('#twice')
      check('a window.open after a press opens the page', await waitGui(app, 3) && GUI_PAGE(PKG_GUI).test((await guiNavigations(app))[2] ?? ''), JSON.stringify(await navigations(app)))
      await delay(ABSENCE_SETTLE_MS)
      check('the second window.open, from the same press, loaded nothing and opened no tab', (await guiNavigations(app)).length === 3 && (await tabIds(chrome)).length === 2, JSON.stringify(await navigations(app)))
      check('no window or tab was made for a window.open of an orvint address', (await addresses(app)).every((address) => !address.startsWith('orvint')))
      await closeTab(chrome, await frontTab(chrome))
      await selectTab(chrome, opener)

      // A new press, with the features shell.openExternal gives, opens the next page: each press is spent once.
      await view.click('#open')
      check('a new press opens a page again, whatever features the open names', await waitGui(app, 4) && GUI_PAGE(PKG_GUI).test((await guiNavigations(app))[3] ?? ''), JSON.stringify(await navigations(app)))
      await closeTab(chrome, await frontTab(chrome))
      await selectTab(chrome, opener)

      // Typed in the address bar: the person asks for the page, and it is shown as an address of the shell is.
      await clickAddressBarRetrying(chrome, `orvint://GUI/${PKG_PLAIN}`)
      check('typed in the address bar, the address opens the same page', await waitGui(app, 5) && GUI_PAGE(PKG_PLAIN).test((await guiNavigations(app))[4] ?? ''), JSON.stringify(await navigations(app)))
      await delay(ABSENCE_SETTLE_MS)
      check('and nothing else was loaded or launched', (await guiNavigations(app)).length === 5 && launched() === '' && (await noNativeDialogs(app)).length === 0)
      check('the page that gave the link is still where it was', (await addresses(app)).includes(`${site.origin}/`) && await aliveIn(view) === 'yes')
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:orvint-link-refuses-everything-else] any other orvint address, a link fired by a script without a press, and a second link from one press open nothing, reach no program and leave a line in the log', async () => {
  const { app, chrome, launched } = await launch()
  try {
    await recordNavigations(app)
    await runPhase('orvint link refusals', async (check) => {
      const view = await visit(app, chrome, `${site.origin}/`)

      // Pressed, but not the one door: every link the person clicks that is not exactly orvint://GUI/<package.name>.
      for (const id of ['settings', 'history', 'up', 'query', 'slashless', 'encoded', 'deeper', 'upper']) {
        await view.click(`#${id}`)
      }
      await delay(ABSENCE_SETTLE_MS)
      check('no other orvint address loaded a page of the shell', (await navigations(app)).length === 0 && (await shellPages(app)).length === 0, JSON.stringify(await navigations(app)))
      check('the opener is the only tab, and it has not moved', (await tabIds(chrome)).length === 1 && (await addresses(app)).includes(`${site.origin}/`) && await aliveIn(view) === 'yes')
      check('no orvint address became a page', (await addresses(app)).every((address) => !address.startsWith('orvint')))
      check('nothing reached the system\'s opener and no question was drawn', launched() === '' && await questionGone(app) && (await noNativeDialogs(app)).length === 0)
      const told = mainOutput(app)
      check('the report keeps a line for the first refused links, with the page that gave them', told.includes('[links] refused "orvint://settings"') && told.includes(site.origin), told.split('\n').filter((line) => line.includes('[links]')).join('\n'))
      check('and, after three, one line that the rest are not told', told.includes('[links] no more refused orvint links'))

      // A script that fires links with no press at all, in a page of another site.
      await visit(app, chrome, `${autoSite.origin}/auto`)
      await delay(ABSENCE_SETTLE_MS * 2)
      check('a window.open, a click and a navigation fired by a script loaded nothing and opened no tab', (await navigations(app)).length === 0 && (await tabIds(chrome)).length === 1)
      check('and the page was not sent anywhere', (await addresses(app)).includes(`${autoSite.origin}/auto`) && launched() === '')
      check('the report says that no press came first', mainOutput(app).includes('no press of the person came first') && mainOutput(app).includes(autoSite.origin))

      // One press opens one page; a link the same page fires moments later has no press of its own.
      const again = await visit(app, chrome, `${site.origin}/`)
      await again.click('#twice')
      check('the first link of a press opens the page', await waitGui(app, 1) && GUI_PAGE(PKG_GUI).test((await guiNavigations(app))[0] ?? ''), JSON.stringify(await navigations(app)))
      await delay(ABSENCE_SETTLE_MS)
      check('the second, fired by the page 700 ms later, loaded nothing', (await guiNavigations(app)).length === 1, JSON.stringify(await navigations(app)))
      check('no native dialog and no system opener at the end', launched() === '' && (await noNativeDialogs(app)).length === 0)
    })

    // A frame of another site shares the page's press, so its links are refused: the page's own link still opens.
    await runPhase('orvint link from a frame of another site', async (check) => {
      const opened = (await guiNavigations(app)).length
      const framed = await visit(app, chrome, `${framedSite.origin}/`)
      const framedTab = await frontTab(chrome)
      const tabs = (await tabIds(chrome)).length
      const adFrame = (): Frame | undefined => framed.frames().find((frame) => frame.url().startsWith(`${adSite.origin}/ad`))
      check('the page holds the frame of the other site', await waitFor(() => adFrame() !== undefined))
      await adFrame()?.waitForLoadState('load')
      /** The lines of the report that refuse a link of the frame's kind for `origin`, as the door words them. */
      const toldFor = (origin: string): string[] => mainOutput(app).split('\n').filter((line) => line.includes('[links] refused "orvint://GUI/') && line.includes(` from ${origin}: `) && line.includes('frame of another site'))
      /** After the settle, whether the shell was told to load `pages` pages of packages in all, still holds `tabs` tabs and launched nothing. */
      const unchanged = async (pages: number): Promise<boolean> => { await delay(ABSENCE_SETTLE_MS); return (await guiNavigations(app)).length === pages && (await tabIds(chrome)).length === tabs && launched() === '' }

      // The person presses a link inside the frame: a click that names the frame as the one that sent the link.
      await adFrame()?.click('#adlink')
      check('a click on a link in the frame is refused, and the report names the frame\'s site', await waitFor(() => toldFor(adSite.origin).length >= 1), mainOutput(app).split('\n').filter((line) => line.includes('[links]')).join('\n'))
      // A window.open from the frame, and a link that opens a new window: the open does not say which frame made it, so the page, which holds a frame of another site, is not taken for the person's.
      await adFrame()?.click('#adopen')
      check('a window.open in the frame, after a press in it, is refused', await waitFor(() => toldFor(framedSite.origin).length >= 1))
      await adFrame()?.click('#adblank')
      check('a link of the frame that opens a new window is refused', await waitFor(() => toldFor(framedSite.origin).length >= 2))
      // The person presses the page's own button, and the frame's script uses that press to open the link by window.open and by navigation.
      await framed.click('#relay')
      check('a window.open and a navigation the frame makes after a press in the page are refused', await waitFor(() => toldFor(framedSite.origin).length >= 3 && toldFor(adSite.origin).length >= 2), mainOutput(app).split('\n').filter((line) => line.includes('[links]')).join('\n'))
      check('nothing opened, no tab was made and nothing reached the system', await unchanged(opened), JSON.stringify(await navigations(app)))
      check('the page and its frame are where they were', (await addresses(app)).includes(`${framedSite.origin}/`) && await aliveIn(framed) === 'yes' && adFrame() !== undefined)

      // The page's own link, in the same page and with the frame still in it, opens the page of the package.
      await framed.click('#own')
      check('a click on the page\'s own link opens the page of the package, though a frame of another site is in the page', await waitGui(app, opened + 1) && GUI_PAGE(PKG_GUI).test((await guiNavigations(app))[opened] ?? ''), JSON.stringify(await navigations(app)))
      await closeTab(chrome, await frontTab(chrome))
      await selectTab(chrome, framedTab)

      // Its own window.open cannot say that the frame was not the one that opened it, so a page with such a frame opens nothing by it.
      await framed.click('#ownopen')
      check('a window.open of the page itself is refused while a frame of another site is in it', await waitFor(() => mainOutput(app).includes(`[links] no more refused orvint links from ${framedSite.origin}`)))
      check('and opened nothing', await unchanged(opened + 1), JSON.stringify(await navigations(app)))
      check('no native dialog was drawn', (await noNativeDialogs(app)).length === 0)
    })
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 3)
