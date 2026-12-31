// Names that are not hosts, brought by an installed resolver that writes the names of one namespace with an `@` (`alice@place`) and those of another with a `~` (`~bob`). A name typed and
// entered is searched, and its server hears nothing; the suggestions offer it with the resolver, and choosing that row opens it from the address the resolver answers, over plain http,
// asked for by the name as it is written. The address bar shows the name; a redirect to a written name stays on it; Enter on the name the tab shows opens it again. A page visited before
// is offered under its name, and never finishes what is typed. A name nobody holds opens the page that says so, under the name. With the resolver switched off nothing is offered. Set
// ORIVON_UI_SHOTS_DIR to also write screenshots in both colour schemes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-names-written-with-a-sign.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations, pressSwitch, rowNamed } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { shootDropdown } from '../support/search-engine-ui-support.js'
import { answerQuestion, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { activeTabInfo, findChrome, popoverShown, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { web2ResolverFiles } from '../apps/integrations/web2-resolver/site.mjs'

const TITLE = 'Signed names'
const SITE = 'signed-names.eth'
const OPEN_WITH = `Open with ${TITLE}`
const NOTHING_HERE = 'Nothing here'
const LOAD_TIMEOUT_MS = 60_000
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS + 360_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** A server that knows its sites by the names people write, and by nothing else. */
async function startNamedServer (): Promise<{ readonly port: number, readonly asked: string[], readonly close: () => void }> {
  const asked: string[] = []
  const titles: Record<string, string> = { 'alice@place': 'Page of Alice', '@place': 'Page of the place', '~bob': 'Page of Bob' }
  const server = createServer((request, response) => {
    const host = request.headers.host ?? ''
    if (request.url === '/favicon.ico') { response.writeHead(404).end(); return }
    asked.push(`${host}${request.url ?? ''}`)
    const title = titles[host]
    if (title === undefined) response.writeHead(421).end('no such site')
    else if (request.url === '/moved') response.writeHead(301, { location: 'http://alice@place/after' }).end()
    else response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<!doctype html><title>${title}${request.url === '/' ? '' : ` ${String(request.url)}`}</title><a href="/moved">moved</a>`)
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, asked, close: () => { server.closeAllConnections(); server.close() } }
}

const overlayOf = (app: ElectronApplication): Page | undefined => app.windows().find((window) => window.url().includes('overlay=omnibox'))
const rowsOf = async (app: ElectronApplication): Promise<string[]> => await popoverShown(app, 'overlay=omnibox') ? await overlayOf(app)?.locator('.listbox-item').allInnerTexts() ?? [] : []

/** Types `text` as a person does and answers the rows once the first of them is for it. */
async function typed (app: ElectronApplication, chrome: Page, text: string): Promise<string[]> {
  await chrome.click('#address')
  await chrome.keyboard.press('ControlOrMeta+A')
  await chrome.keyboard.type(text, { delay: 25 })
  await waitFor(async () => (await rowsOf(app))[0]?.includes(text) === true)
  return (await rowsOf(app)).map((row) => row.replace(/\s+/g, ' '))
}

const fieldOf = async (chrome: Page): Promise<string> => await chrome.inputValue('#address')

/** Chooses the suggestion that offers `text` with the resolver, with the keys. */
async function openOffered (app: ElectronApplication, chrome: Page, text: string): Promise<void> {
  const at = (await typed(app, chrome, text)).findIndex((row) => row.includes(OPEN_WITH))
  expect(at, `${text} is offered below the first row`).toBeGreaterThan(0)
  for (let step = 0; step < at; step += 1) await chrome.keyboard.press('ArrowDown')
  await waitFor(async () => (await overlayOf(app)?.locator('.listbox-item[aria-selected="true"]').innerText())?.includes(OPEN_WITH) === true)
  await chrome.keyboard.press('Enter')
}

it('[app:names-open-as-their-system-writes-them] a name written with a sign is searched when it is entered, offered by its resolver in the suggestions, and opened and shown as it is written', async () => {
  await runPhase('names-written-with-a-sign', async (check) => {
    const server = await startNamedServer()
    const resolver = await withDeclaredTree(web2ResolverFiles({
      title: TITLE,
      namespaces: ['.signed', '.waved'],
      addresses: { 'alice--place.signed': '127.0.0.1', 'place.signed': '127.0.0.1', 'bob.waved': '127.0.0.1' },
      writtenAs: [{ namespace: '.signed', sign: '@', places: ['before', 'between'] }, { namespace: '.waved', sign: '~', places: ['before'] }]
    }))
    const rig = await startRig({ resolver }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, {
        names: { [SITE]: 'resolver' },
        owners: ownedByPublisher(SITE),
        env: { ORIVON_TEST_NAME_FRONT_LOOPBACK: '1', ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT: String(server.port) }
      })
      const running = app
      await stubNativeDialogs(running)
      const chrome = findChrome(running)
      check('nothing is offered for the name before the resolver is added', !(await typed(running, chrome, 'alice@place')).some((row) => row.includes('Open with')))

      await running.evaluate((_, url) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string) }, `https://${SITE}/`)
      const asking = await waitQuestion(running, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      const question = JSON.stringify(await readQuestion(asking))
      check(`the question says how the names are written: ${question.slice(0, 900)}`, question.includes('name@place') && question.includes('~name'))
      await answerQuestion(running, 'Add to browser')

      check('the suggestions offer the name with the resolver, under the row of the search', await waitFor(async () => {
        const rows = await typed(running, chrome, 'alice@place')
        return rows[0]?.includes('Search') === true && rows[1]?.includes('alice@place') === true && rows[1].includes(OPEN_WITH)
      }, LOAD_TIMEOUT_MS))
      await chrome.keyboard.press('Enter')
      check('Enter searches for the text', await waitFor(async () => (await activeTabInfo(chrome)).address.includes('alice%40place'), LOAD_TIMEOUT_MS))
      check(`the server of the name heard nothing (${JSON.stringify(server.asked)})`, server.asked.length === 0)
      check('an e-mail address is offered by nobody', !(await typed(running, chrome, 'alice@place.com')).some((row) => row.includes('Open with')))

      await openOffered(running, chrome, 'alice@place')
      const opened = await waitForTab(chrome, { title: 'Page of Alice' }, LOAD_TIMEOUT_MS)
      check(`the row opens the name (${JSON.stringify(opened.info)} ${JSON.stringify(server.asked)})`, opened.ok)
      check('the bar shows the name as it is written', await waitFor(async () => (await activeTabInfo(chrome)).address === 'alice@place'))
      await shootDropdown(running, chrome, 'written-name-page')
      check('the page is marked as not secure', await waitFor(async () => (await chrome.locator('body').innerText()).includes('Not secure')))
      check(`the server was asked for the written name (${JSON.stringify(server.asked)})`, server.asked.length === 1 && server.asked[0] === 'alice@place/')

      await chrome.click('#address')
      await chrome.keyboard.press('Enter')
      check('Enter on the name the tab shows opens it again', await waitFor(() => server.asked.length === 2, LOAD_TIMEOUT_MS) && (await activeTabInfo(chrome)).address === 'alice@place')
      await typed(running, chrome, 'alice@place/moved')
      await chrome.keyboard.press('Enter')
      check('a path of the site the tab shows opens too, and its redirect to a written name is followed', (await waitForTab(chrome, { title: 'Page of Alice /after' }, LOAD_TIMEOUT_MS)).ok)
      check('the bar shows where the redirect led', await waitFor(async () => (await activeTabInfo(chrome)).address === 'alice@place/after'))

      await typed(running, chrome, 'https://alice--place.signed/secure')
      await chrome.keyboard.press('Enter')
      check('an https address of a name at a server ends at its server over http', (await waitForTab(chrome, { title: 'Page of Alice /secure' }, LOAD_TIMEOUT_MS)).ok && (await activeTabInfo(chrome)).address === 'alice@place/secure')

      await openOffered(running, chrome, '~bob')
      check('another sign works the same', (await waitForTab(chrome, { title: 'Page of Bob' }, LOAD_TIMEOUT_MS)).ok && await waitFor(async () => (await activeTabInfo(chrome)).address === '~bob'))
      await openOffered(running, chrome, '@place')
      check('a name with nothing before its sign opens', (await waitForTab(chrome, { title: 'Page of the place' }, LOAD_TIMEOUT_MS)).ok)

      const past = await typed(running, chrome, 'alice@pla')
      check(`a page visited before is offered under its name (${JSON.stringify(past)})`, past.some((row) => row.includes('Page of Alice') && row.includes('alice@place') && !row.includes('--')))
      await shootDropdown(running, chrome, 'written-name-suggestions')
      check('what is typed is never finished into such a name', await fieldOf(chrome) === 'alice@pla' && past[0]?.includes('Search') === true)

      await openOffered(running, chrome, 'nobody@place')
      const nobody = await waitForTab(chrome, { title: NOTHING_HERE }, LOAD_TIMEOUT_MS)
      check(`a name nobody holds opens the page that says so (${JSON.stringify(nobody.info)})`, nobody.ok && (await activeTabInfo(chrome)).address === 'nobody@place')
      const words = await running.windows().find((window) => window.url().startsWith('https://nobody--place.signed'))?.evaluate(() => document.body.innerText) ?? ''
      check(`that page names it as it is written (${words.slice(0, 200)})`, words.includes('nobody@place') && !words.includes('nobody--place'))

      const listing = await openIntegrations(running, chrome, '/type/name-resolution')
      for (const input of await rowNamed(listing, TITLE).locator('input[role="switch"], input[type="checkbox"]').all()) await pressSwitch(input)
      check('with the resolver off nothing is offered', await waitFor(async () => !(await typed(running, chrome, 'alice@place')).some((row) => row.includes('Open with')), LOAD_TIMEOUT_MS))
      await closeElectronApp(running, APP_CLOSE_RACE_MS)
      app = undefined
    } finally {
      if (app !== undefined) await closeElectronApp(app).catch(() => {})
      await rig.close()
      server.close()
    }
  })
}, TEST_TIMEOUT_MS)
