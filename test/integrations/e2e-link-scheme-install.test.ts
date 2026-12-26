// A site that declares a link scheme is added from the browser's own install question, with the site itself as the page that takes the
// links: its row is a candidate beside "Ask each time", which stays the one in use, so a link of the scheme asks which program opens it,
// naming the site. Opening the link with the site shows the site and hands it that link; choosing "Open through Orivon" for the scheme sends
// every later link there with no question, and choosing "Ask each time" asks again. A scheme a protocol serves as an address is no link
// scheme for apps any more: the protocol asks before it takes the links a scheme that asks each time has, and once the person says so its
// group says the browser opens it through Protocols. The sites are the fixtures of
// test/apps/integrations/fixture-link-scheme/ and fixture-protocol/, and the links come from an ordinary loopback page.
// NOTHING LAUNCHES: the system's openers are stubs on PATH that record their argument.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-link-scheme-install.test.ts
import { rmSync } from 'node:fs'
import { delimiter } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { startAppServer, type AppServer } from '../app-behaviours/app-behaviour-support.js'
import { fixtureLinkSchemeSiteFiles } from '../apps/integrations/fixture-link-scheme/site.mjs'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { installedRows } from '../support/preinstalled-packets.js'
import { ABSENCE_SETTLE_MS, delay, findChrome, findViewShowing, tabIds, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import { entryPath, openIntegrations } from '../support/integrations-page-support.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { visit } from '../support/qa-helpers.js'
import { launchPhase, profileOf, startRig, ownedByPublisher } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startInstall } from './install-seam-support.js'
import { backToSite, choiceInUse, choiceRadio, OPENERS_ON_PATH, pressAndRead, showScheme, sitePage, stubOpeners } from './link-scheme-support.js'
import { installedOutcomes, NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 600_000
const HTML = 'text/html; charset=utf-8'
const SITE_LINK = 'fixlink.eth'
const SITE_PRE = 'fixpre.eth'
const ORIGIN_LINK = `https://${SITE_LINK}`
const ORIGIN_PRE = `https://${SITE_PRE}`
const NAME_LINK = 'Link app'
const NAME_PRE = 'Fixproto links'
const NAMES = { [SITE_A]: 'a', [SITE_LINK]: 'link', [SITE_PRE]: 'pre' }
const FIRST = 'fixlink:first'
const SECOND = 'fixlink:second'
const THIRD = 'fixlink:third'
const NOTE = 'Opens in the browser through Protocols'

const SITE_PAGE = `<!doctype html><title>links</title><body><a id="first" href="${FIRST}">first</a><a id="second" href="${SECOND}">second</a><a id="third" href="${THIRD}">third</a></body>`

let site: AppServer
const scratch: string[] = []
beforeAll(async () => { site = await startAppServer({ '/': { type: HTML, body: SITE_PAGE } }) })
afterAll(async () => {
  await site.close()
  for (const dir of scratch) rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The link scheme rows the spec's installs added, as `[name, key, state]` in the order of their rows: the rows of the packages of this build (the link schemes they declare), which every profile holds from its first start, are left out. */
const linkRows = (userData: string): Array<[string, string, string]> =>
  installedRows(userData).filter((entry) => entry.type === 'link-scheme').sort((a, b) => a.order - b.order).map((entry) => [entry.name, entry.key, entry.state])

it('[app:scheme-link-installed-site-takes-links] a site that declares a link scheme is added as a candidate beside Ask each time, opens its links once chosen, and is no link scheme once a protocol serves the scheme', async () => {
  await runPhase('link-scheme-install', async (check) => {
    let rig: Rig | undefined
    let app: ElectronApplication | undefined
    try {
      rig = await startRig({
        a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A })),
        link: await withDeclaredTree(fixtureLinkSchemeSiteFiles({ appId: 'fixture.link.example', integrationId: 'fixlink-app', name: NAME_LINK })),
        pre: await withDeclaredTree(fixtureLinkSchemeSiteFiles({ appId: 'fixture.pre.example', integrationId: 'fixproto-links', name: NAME_PRE, scheme: 'fixproto' }))
      }, {})
      const openers = stubOpeners(scratch)
      app = await launchPhase(rig, { names: NAMES, owners: ownedByPublisher(...Object.keys(NAMES)), ...(OPENERS_ON_PATH ? { env: { PATH: `${openers.dir}${delimiter}${process.env['PATH'] ?? ''}` } } : {}) })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      const userData = profileOf(app)

      // ---- 1. the site is added from the install question, and its row is a candidate: Ask each time stays the one in use ----
      await startInstall(app, ORIGIN_LINK)
      const adding = await waitQuestion(app, 90_000)
      await adding.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(adding)
      check(`the question names the site's integration (${asked.title})`, asked.title === `Add ${NAME_LINK} to your browser?`)
      check(`it says what the link scheme may do (${JSON.stringify([asked.choices, asked.message])})`, JSON.stringify([asked.choices, asked.message]).includes('Link scheme: opens the links of the schemes it lists'))
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      const added = (await installedOutcomes(app))[0]
      check(`it is added (${JSON.stringify(added)})`, added?.outcome === 'installed' && added.ids?.length === 1)
      check(`its row is idle: a candidate, not the one in use (${JSON.stringify(linkRows(userData))})`, JSON.stringify(linkRows(userData)) === JSON.stringify([[NAME_LINK, 'fixlink', 'idle']]))

      // No capability is asked for or granted: the row the question named is all the site holds.

      // ---- 2. a link of the scheme asks which program opens it, naming the site, and Open sends the site that link alone ----
      const siteView = await visit(app, chrome, `${site.origin}/`)
      const siteTab = (await tabIds(chrome))[0]
      await siteView.click('#first')
      const panel = await waitQuestion(app, 30_000)
      await panel.waitForSelector('.q:not(.arming)')
      const question = await readQuestion(panel)
      const open = question.buttons.find((label) => label.startsWith('Open in ')) ?? ''
      check(`the question names the page that holds the link and the whole link (${JSON.stringify(question)})`, question.detail.includes(FIRST) && question.detail.includes(new URL(site.origin).host))
      check(`the site is a button of the question, as are the system's app and Cancel (${JSON.stringify(question.buttons)})`, open.includes(SITE_LINK) && question.buttons.includes('Open with your system\'s app') && question.buttons.includes('Cancel'))
      expect(open, JSON.stringify(question)).not.toBe('')
      await answerQuestion(app, open)
      check('the site opens in a tab of its own', await waitFor(() => findViewShowing(app, chrome, `${ORIGIN_LINK}/`) !== undefined, 60_000))
      const linkSite = sitePage(app, chrome, `${ORIGIN_LINK}/`)
      const linkTab = (await tabIds(chrome)).find((id: string) => id !== siteTab)
      const linkTabInFront = async (): Promise<void> => { await chrome.click(`.tab[data-id="${String(linkTab)}"]`) }
      /** What the site's page answers to isSchemeHandler, asked from its own button until it is the answer expected: a page being replaced answers nothing. */
      const handlerIs = async (expected: string): Promise<{ ok: boolean, last: string }> => {
        let last = ''
        const ok = await waitFor(async () => { await linkTabInFront(); last = await pressAndRead(linkSite, 'is'); return last === expected }, 40_000)
        return { ok, last }
      }
      check('and its page was sent exactly that link', await waitFor(async () => (await linkSite.links()).length === 1, 30_000) && (await linkSite.links())[0] === FIRST)
      check(`opening the link with the site once makes it no default (${JSON.stringify(linkRows(userData))})`, JSON.stringify(linkRows(userData)) === JSON.stringify([[NAME_LINK, 'fixlink', 'idle']]))
      const notYet = await handlerIs('is:false')
      check(`the site's page asks whether it is the handler and is told not yet, with no grant to hold (${notYet.last})`, notYet.ok)

      // ---- 3. choosing Open through Orivon sends every later link to it, with no question ----
      const page = await openIntegrations(app, chrome, '/type/link-scheme')
      const detail = await showScheme(page, 'fixlink')
      check('the Link schemes page offers the site as what opens the scheme, beside the choice that asks', await waitFor(async () => await detail.locator('.ls-ix-name', { hasText: NAME_LINK }).count() === 1 && await choiceRadio(detail, 'fixlink', 'Ask each time').count() === 1, 20_000))
      check('Ask each time is the one in use', await choiceInUse(detail) === 'Ask each time')
      check('with no note about the browser opening the scheme', await detail.locator('p.group-note').count() === 0)
      await choiceRadio(detail, 'fixlink', 'Open through Orivon').click()
      check(`the site's row is the one in use (${JSON.stringify(linkRows(userData))})`, await waitFor(() => linkRows(userData).some(([name, key, state]) => name === NAME_LINK && key === 'fixlink' && state === 'on'), 20_000))
      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#second')
      check('the next link reaches the site with no question', await waitFor(async () => (await linkSite.links()).length === 2, 30_000) && (await linkSite.links())[1] === SECOND && await questionGone(app))
      const handlerNow = await handlerIs('is:true')
      check(`and its page now is told it is the handler (${handlerNow.last})`, handlerNow.ok)

      // ---- 4. choosing Ask each time asks again, and Cancel sends the link nowhere ----
      await openIntegrations(app, chrome, '/type/link-scheme')
      await choiceRadio(await showScheme(page, 'fixlink'), 'fixlink', 'Ask each time').click()
      check(`the site's row is idle again (${JSON.stringify(linkRows(userData))})`, await waitFor(() => JSON.stringify(linkRows(userData)) === JSON.stringify([[NAME_LINK, 'fixlink', 'idle']]), 20_000))
      check('and Ask each time is the one in use', await waitFor(async () => await choiceInUse(await showScheme(page, 'fixlink')) === 'Ask each time', 20_000))
      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#third')
      const asking = await waitQuestion(app, 30_000)
      await asking.waitForSelector('.q:not(.arming)')
      check('the next link asks again', (await readQuestion(asking)).buttons.some((label) => label.startsWith('Open in ')))
      await answerQuestion(app, 'Cancel')
      await delay(ABSENCE_SETTLE_MS)
      check('and Cancel delivers it nowhere', (await linkSite.links()).length === 2 && !openers.launched().includes(THIRD))

      // ---- 4a. the site's own page asks to be the default: the question is raised with no grant, and Make default records the site ----
      await linkTabInFront()
      await linkSite.click('ask')
      const defaultAsk = await waitQuestion(app, 30_000)
      await defaultAsk.waitForSelector('.q:not(.arming)')
      const defaultQuestion = await readQuestion(defaultAsk)
      check(`the page's request raises the question to make it the default (${JSON.stringify([defaultQuestion.message, defaultQuestion.buttons])})`, defaultQuestion.message.includes('fixlink links in this site') && defaultQuestion.buttons.includes('Make default'))
      await answerQuestion(app, 'Make default')
      const askedTrue = await waitFor(async () => (await linkSite.answers()).includes('ask:true'), 20_000)
      check(`the request is answered true (${JSON.stringify(await linkSite.answers())})`, askedTrue)
      const inUse = await waitFor(() => linkRows(userData).some(([name, key, state]) => name === NAME_LINK && key === 'fixlink' && state === 'on'), 20_000)
      check(`and the site's row is the one in use (${JSON.stringify(linkRows(userData))})`, inUse)

      // ---- 4b. the integration removed from its own page, which the Link schemes page links to: the site is no longer a candidate, its page is refused, and no link is offered to it ----
      const detailNow = await showScheme(await openIntegrations(app, chrome, '/type/link-scheme'), 'fixlink')
      const ownPage = (await detailNow.locator('.ls-ix-name').getAttribute('href')) ?? ''
      check(`the page of the site that opens the scheme is a link from the Link schemes page (${ownPage})`, ownPage.endsWith(entryPath(added?.ids?.[0] ?? '')))
      const entry = await openIntegrations(app, chrome, entryPath(added?.ids?.[0] ?? ''))
      // The page draws again whenever the registry announces a change, which can undo a first press: Remove is pressed again until the row is gone.
      const removed = await waitFor(async () => {
        if (!linkRows(userData).some(([name]) => name === NAME_LINK)) return true
        try {
          await entry.locator('.entry-actions').getByRole('button', { name: `Remove ${NAME_LINK}`, exact: true }).click({ timeout: 3000 })
          await entry.locator('.entry-actions').getByRole('button', { name: `Confirm removing ${NAME_LINK}` }).click({ timeout: 3000 })
        } catch { /* the page drew again under the press */ }
        return !linkRows(userData).some(([name]) => name === NAME_LINK)
      }, 60_000)
      check(`its row is gone (${JSON.stringify(linkRows(userData))})`, removed)
      const refusedNow = await handlerIs('is:error:denied')
      check(`its page is refused as an app that holds no grant (${refusedNow.last})`, refusedNow.ok)
      await backToSite(chrome, siteView, siteTab)
      await siteView.click('#first')
      const without = await waitQuestion(app, 30_000)
      await without.waitForSelector('.q:not(.arming)')
      const offered = await readQuestion(without)
      check(`the next link is a plain question about the system's app: no site is offered any more (${JSON.stringify(offered)})`, [...offered.buttons].sort().join() === 'Allow,Cancel' && !JSON.stringify(offered).includes(SITE_LINK))
      await answerQuestion(app, 'Cancel')
      await delay(ABSENCE_SETTLE_MS)
      check('and nothing reached the site', (await linkSite.links()).length === 2)

      // ---- 5. a protocol that serves the scheme of a link scheme row already added: the row stays, and its group says who opens the scheme ----
      await startInstall(app, ORIGIN_PRE)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 2, 90_000)).toBe(true)
      await startInstall(app, ORIGIN_A)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      // The scheme asks which program opens a link, so the protocol waits idle until the person says its row may take the links instead.
      const taking = await waitQuestion(app, 90_000)
      await taking.waitForSelector('.q:not(.arming)')
      const takeWords = await readQuestion(taking)
      check(`the protocol asks before it takes the links the scheme asks about (${JSON.stringify([takeWords.title, takeWords.message])})`,
        takeWords.title === `Open fixproto: links in the browser with ${NAME_A} (${SITE_A})?` && takeWords.message.includes('Now fixproto: links open in the app you choose each time.'))
      await answerQuestion(app, `Open with ${NAME_A} (${SITE_A})`)
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 3, 90_000)).toBe(true)
      check(`both are added (${JSON.stringify((await installedOutcomes(app)).map((each) => each.outcome))})`, (await installedOutcomes(app)).every((each) => each.outcome === 'installed'))
      await openIntegrations(app, chrome, '/type/link-scheme')
      const claimed = await showScheme(page, 'fixproto')
      check('the scheme the protocol serves says the browser opens it through Protocols', await waitFor(async () => (await claimed.locator('p.group-note').allTextContents()).join() === NOTE, 20_000))
      check('and the scheme nobody serves has no such line', await (await showScheme(page, 'fixlink')).locator('p.group-note').count() === 0)

      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig?.close()
    }
  })
}, TEST_TIMEOUT_MS)
