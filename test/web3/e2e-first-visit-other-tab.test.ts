// A published app's first visit with a second tab of the same site open as an ordinary website: once the app is let in, no page of
// the origin is left running the website's document, the second tab's website renderer is ended by the shell before the app is served,
// and the tab the visit sends in is never left without a renderer (no crashed-tab card). A tab of the site that is in front in another window
// is ended too, and shows no sad-tab card while it waits for its load. All pages are ordinary pages of the fixture. The site is published
// under a name in the web3 update rig and visited by that name.
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { runCommand } from '../support/auth-support.js'
import { cardSamples, coverTitle, endsSoFar, looksSoFar, pagesOfOrigin, savedGrants, timelineSoFar, watchEnds, windowsOf, withDeclaredTree } from './first-visit-support.js'
import type { OriginPage } from './first-visit-support.js'
import { launchPhase, shownOnRig, startRig } from './app-update-support.js'

/** The names the phases publish their site under, and the origin its page runs at. */
const SITE = { tab: 'visit-tab.eth', window: 'visit-window.eth', popup: 'visit-popup.eth' } as const
const originOf = (name: string): string => `https://${name}`

const files = (name: string, id: string): Record<string, string> => ({
  'index.html': `<!doctype html><meta charset="utf-8"><title>${name}</title><link rel="orivon-manifest" href="/.well-known/orivon.json"><body>${name}<script src="app.js"></script></body>`,
  'app.js': 'document.body.dataset.app = "ran"',
  '.well-known/orivon.json': JSON.stringify({ orivonApiVersion: 0, id, name, version: '1.0.0', entry: 'index.html', assets: ['app.js'], capabilities: { fs: { quotaBytes: 1_048_576 } } })
})

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS + 180_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const describePage = (page: OriginPage): string => `#${String(page.id)} ${page.crashed ? 'crashed' : JSON.stringify(page.facts)}`
const showsWebsite = (page: OriginPage): boolean => page.facts?.ran === 'ran' && !page.facts.hasProcess
const showsApp = (page: OriginPage): boolean => !page.crashed && page.facts?.ran === 'ran' && page.facts.hasProcess

it('[app:first-visit-leaves-no-page-of-the-website-running] ends the website\'s renderer in a second tab before the app is served and shows the app there, and never leaves the tab it sends in without a renderer', async () => {
  await runPhase('first-visit-other-tab', async (check) => {
    const rig = await startRig({ allowed: await withDeclaredTree(files('Allowed app', 'first.visit.other.tab')) }, {})
    let app: Awaited<ReturnType<typeof launchPhase>> | undefined
    try {
      const origin = originOf(SITE.tab)
      app = await launchPhase(rig, { names: { [SITE.tab]: 'allowed' }, env: { ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' } })
      const running = app
      await stubNativeDialogs(running)
      await watchEnds(running, origin)
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      const chrome = findChrome(running)

      // 1. The first tab visits the site and is asked; a second tab opens the same site beside it, both as ordinary websites.
      await clickAddressBarRetrying(chrome, `${origin}/`)
      await waitQuestion(running, 60_000)
      await waitFor(async () => (await pagesOfOrigin(running, origin)).some(showsWebsite), 30_000)
      await chrome.evaluate((address: string) => { (window as unknown as { orivonShell: { newTab: (url: string) => void } }).orivonShell.newTab(address) }, `${origin}/`)
      let before = [] as OriginPage[]
      await waitFor(async () => { before = await pagesOfOrigin(running, origin); return before.length === 2 && before.every(showsWebsite) }, 30_000)
      check(`two tabs show the website's page, with no Node globals (${before.map(describePage).join('; ')})`, before.length === 2 && before.every(showsWebsite))
      const [entering, second] = before
      // The first tab asks again once it is in front.
      await runCommand(chrome, 'tab.previous')
      await waitQuestion(running, 30_000)

      // 2. Grant all: the second tab's website is ended before the app is served, then both tabs show the app.
      await answerQuestion(running, 'Grant all')
      const opened = await waitForTab(chrome, { address: shownOnRig(`${origin}/`), title: 'Allowed app' }, 60_000)
      check(`the app opened in the tab the visit sent in (${JSON.stringify(opened.info)})`, opened.ok)
      let after = [] as OriginPage[]
      await waitFor(async () => { after = await pagesOfOrigin(running, origin); return after.length === 2 && after.every(showsApp) }, 60_000)
      await delay(ABSENCE_SETTLE_MS)
      after = await pagesOfOrigin(running, origin)
      check(`both tabs show the app's document, as app tabs with the Node globals (${after.map(describePage).join('; ')})`, after.length === 2 && after.every(showsApp))
      check(`no page of the origin shows the website's document (${after.map(describePage).join('; ')})`, !after.some(showsWebsite))
      const ends = await endsSoFar(running)
      check(`the shell ended the renderer of the second tab's website, and of no other page (${JSON.stringify(ends)})`, ends.length >= 1 && ends.every((end) => end.id === second?.id))
      check(`the tab the visit sent in never lost its renderer (${JSON.stringify(ends)})`, !ends.some((end) => end.id === entering?.id))
      check(`the sad-tab card was never open (${String(await cardSamples(running))} looks)`, (await cardSamples(running)) === 0)
      check('its grants are saved', savedGrants(userData, origin).includes('fs'))
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:first-visit-leaves-no-page-of-the-website-running] shows no sad-tab card in another window whose front tab is on the site while the shell ends its renderer, and that tab ends on the app', async () => {
  await runPhase('first-visit-other-window', async (check) => {
    const rig = await startRig({ allowed: await withDeclaredTree(files('Allowed app', 'first.visit.other.window')) }, {})
    let app: Awaited<ReturnType<typeof launchPhase>> | undefined
    try {
      const origin = originOf(SITE.window)
      app = await launchPhase(rig, { names: { [SITE.window]: 'allowed' }, env: { ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' } })
      const running = app
      await stubNativeDialogs(running)
      await watchEnds(running, origin)
      const userData = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
      const chrome = findChrome(running)

      // 1. The first window's tab visits the site and is asked; a second window's only tab opens the same site, an ordinary website in front there.
      await clickAddressBarRetrying(chrome, `${origin}/`)
      await waitQuestion(running, 60_000)
      await waitFor(async () => (await pagesOfOrigin(running, origin)).some(showsWebsite), 30_000)
      const chromePages = (): Page[] => running.windows().filter((page) => page.url().endsWith('/renderer/index.html'))
      await chrome.evaluate(() => { (window as unknown as { orivonShell: { newWindow: () => void } }).orivonShell.newWindow() })
      await waitFor(() => chromePages().length === 2, 30_000)
      const second = chromePages().find((page) => page !== chrome)
      if (second === undefined) throw new Error('the second window\'s chrome view did not appear')
      await waitForAddressBarStable(second)
      await clickAddressBarRetrying(second, `${origin}/`)
      let before = [] as OriginPage[]
      await waitFor(async () => { before = await pagesOfOrigin(running, origin); return before.length === 2 && before.every(showsWebsite) }, 30_000)
      check(`two tabs, one in each window, show the website's page with no Node globals (${before.map(describePage).join('; ')})`, before.length === 2 && before.every(showsWebsite))
      const [entering, other] = before

      // 2. Grant all in the first window: the other window's tab loses its renderer before the app is served, and shows the app after.
      await answerQuestion(running, 'Grant all')
      const opened = await waitForTab(chrome, { address: shownOnRig(`${origin}/`), title: 'Allowed app' }, 60_000)
      check(`the app opened in the tab the visit sent in (${JSON.stringify(opened.info)})`, opened.ok)
      let after = [] as OriginPage[]
      await waitFor(async () => { after = await pagesOfOrigin(running, origin); return after.length === 2 && after.every(showsApp) }, 60_000)
      await delay(ABSENCE_SETTLE_MS)
      after = await pagesOfOrigin(running, origin)
      check(`both tabs show the app's document, as app tabs with the Node globals (${after.map(describePage).join('; ')})`, after.length === 2 && after.every(showsApp))
      const ends = await endsSoFar(running)
      check(`the shell ended the renderer of the other window's tab, and of no other page (${JSON.stringify(ends)})`, ends.length >= 1 && ends.every((end) => end.id === other?.id))
      const timeline = await timelineSoFar(running)
      const looks = await looksSoFar(running)
      const start = timeline[0]?.at ?? 0
      const windows = await windowsOf(running, after.map((page) => page.id))
      console.log(`[measured] the other window's tab was #${String(other?.id)}, the entering tab #${String(entering?.id)}; the app's pages are in windows ${JSON.stringify(windows)}; timeline from the first end:\n${timeline.map((entry) => `  +${String(entry.at - start)} ms #${String(entry.id)} ${entry.what} ${entry.url ?? ''}${entry.stack === undefined ? '' : `\n      ${entry.stack.join('\n      ')}`}`).join('\n')}`)
      const waited = Object.entries(looks.waiting)
      console.log(`[measured] looks ${String(looks.looks)}; sad-tab card open at ${String(looks.card)}; crashed at ${JSON.stringify(looks.crashed)}; windows that lost a renderer, in ms from the first end: ${JSON.stringify(Object.fromEntries(waited.map(([id, seen]) => [id, { ...seen, endedAt: seen.endedAt - start, bareFirstAt: seen.bareFirstAt === undefined ? undefined : seen.bareFirstAt - start, bareLastAt: seen.bareLastAt === undefined ? undefined : seen.bareLastAt - start, readyAt: seen.readyAt === undefined ? undefined : seen.readyAt - start }])))}`)
      const [lost, ...rest] = waited
      check(`the shell ended a renderer in one window only (${JSON.stringify(waited.map(([id]) => id))})`, lost !== undefined && rest.length === 0)
      const waiting = lost?.[1]
      const at = (when: number | undefined): string => when === undefined ? 'never' : String(when - start)
      check(`from the end until the other window's tab showed the app's document, a cover was on screen at every look (${String(waiting?.looks ?? 0)} looks, ${String(waiting?.bare ?? 0)} with nothing over the tab: first at ${at(waiting?.bareFirstAt)} ms, last at ${at(waiting?.bareLastAt)} ms)`, waiting !== undefined && waiting.looks >= 4 && waiting.bare === 0)
      check(`the other window's tab showed the app's document in the end (ready at ${at(waiting?.readyAt)} ms)`, waiting?.readyAt !== undefined)
      check(`no cover is left on screen once the app's document is ready (${String(await coverTitle(running))})`, (await coverTitle(running)) === null)
      check(`the sad-tab card was never open at any of the ${String(looks.looks)} looks (open at ${String(await cardSamples(running))})`, looks.card === 0)
      check('its grants are saved', savedGrants(userData, origin).includes('fs'))
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:first-visit-leaves-no-page-of-the-website-running] closes a blank popup the website opened and cut its link to, before the app is shown', async () => {
  await runPhase('first-visit-blank-popup', async (check) => {
    const rig = await startRig({ allowed: await withDeclaredTree(files('Allowed app', 'first.visit.blank.popup')) }, {})
    let app: Awaited<ReturnType<typeof launchPhase>> | undefined
    try {
      const origin = originOf(SITE.popup)
      app = await launchPhase(rig, { names: { [SITE.popup]: 'allowed' }, env: { ORIVON_TEST_BACKGROUND_PIN_DELAY_MS: '600000' } })
      const running = app
      await stubNativeDialogs(running)
      const chrome = findChrome(running)
      /** The blank pages whose main frame runs as the site, and whether each still names its opener. */
      const blanks = async (): Promise<Array<{ id: number, linked: boolean }>> => await running.evaluate(({ webContents }, site) => webContents.getAllWebContents()
        .filter((one) => !one.isDestroyed() && !/^https?:/u.test(one.getURL()) && one.mainFrame.origin === site)
        .map((one) => ({ id: one.id, linked: one.opener !== null && one.opener !== undefined })), origin)

      await clickAddressBarRetrying(chrome, `${origin}/`)
      await waitQuestion(running, 60_000)
      await waitFor(async () => (await pagesOfOrigin(running, origin)).some(showsWebsite), 30_000)
      await running.evaluate(async ({ webContents }, site) => {
        const page = webContents.getAllWebContents().find((one) => !one.isDestroyed() && one.getURL().startsWith(site))
        // Opened by a click, as the pop-up blocker lets through.
        await page?.executeJavaScript('document.documentElement.addEventListener("click", () => { const beside = window.open("about:blank"); beside.opener = null; window.beside = beside }, { once: true }); true')
        for (const type of ['mouseDown', 'mouseUp'] as const) page?.sendInputEvent({ type, x: 20, y: 12, button: 'left', clickCount: 1 })
      }, origin)
      let popups: Awaited<ReturnType<typeof blanks>> = []
      await waitFor(async () => { popups = await blanks(); return popups.length === 1 && popups[0]?.linked === false }, 15_000)
      check(`the website has a blank popup that names no opener (${JSON.stringify(popups)})`, popups.length === 1 && popups[0]?.linked === false)

      await runCommand(chrome, 'tab.previous')
      await waitQuestion(running, 30_000)
      await answerQuestion(running, 'Grant all')
      const opened = await waitForTab(chrome, { address: shownOnRig(`${origin}/`), title: 'Allowed app' }, 60_000)
      check(`the app opened in the tab the visit sent in (${JSON.stringify(opened.info)})`, opened.ok)
      await waitFor(async () => (await pagesOfOrigin(running, origin)).some(showsApp), 60_000)
      check(`the popup is closed (${JSON.stringify(await blanks())})`, (await blanks()).length === 0)
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
