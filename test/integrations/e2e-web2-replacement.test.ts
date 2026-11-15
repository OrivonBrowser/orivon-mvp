// An installed name resolver replaces Web2 names. The fixture claims `*` (Every other name) in one run and `.com` (a delegated top-level domain,
// with its own group) in the other, and answers the NAMES_0_3 address of an https server on this computer for one host of each; for every other
// host it answers nothing. The computer's desktop names a manual proxy, which is a logging proxy that refuses what it was not told to serve: it is
// the computer's DNS and proxy in one, so a host it never hears of was never put to the computer. A host opens only if the name front dials the
// address the resolver gave, with the name kept, and Chromium checks the server's own certificate for it.
//   (1) The resolver installed below Chromium (where a resolver for a name the internet answers lands): the host takes Chromium's path, which is
//       the computer's proxy, and finds no page.
//   (2) Moved above Chromium with the confirmation sheet: the host opens from the fixture server, the site sheet says which integration answered
//       it, still says so after another answer replaced the router's decision, the computer's proxy never heard of it, and no request the fixture
//       server received, the first included, carries a header that names Orivon.
//   (3) A host the resolver does not know falls through to Chromium's path: the computer's proxy is asked for it.
//   (4) Chromium switched off in the group, allowed while a resolver above it is on: the chain stops for that host, the tab shows the verifier's
//       refusal, and the computer's proxy is never asked for it.
//   (5) In the group of every other name the resolver cannot be switched off while Chromium is: the page says why and the resolver stays on. A
//       group of a delegated top-level domain may have every row off, and its names are then nothing, never the internet's. With Chromium on
//       again and the resolver off, the host goes Chromium's way.
// The refusal's words are the verifier's: a host the chain ends on, whichever top-level domain it is under, gets the Nothing here page, with
// nothing dialled and nothing asked of the computer.
// Linux only: its computer's setting is GNOME's keyfile (the other systems' settings are the system's own, which `web3/system-proxy-support.ts` changes for
// specs of their own).
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-web2-replacement.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, readShield, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startRecordServer } from '../web3/record-server-support.js'
import { gnomeProxy, launchWithoutDesktop, recordLoadFailures, report, startLoggingProxy, visitReporting, waitForAnswer } from '../web3/system-proxy-support.js'
import type { LoggingProxy, Visit } from '../web3/system-proxy-support.js'
import { web2ResolverFiles } from '../apps/integrations/web2-resolver/site.mjs'
import type { FrontEndpointsSeam } from '../../src/main/route/front-endpoints-test-seam.js'

const ENGINE = 'Chromium'
const RESOLVER = 'Web2 names'
const PAGE_TITLE = 'web2 replacement fixture'
const NOTHING_HERE = 'Nothing here'
/** A title no page of this spec has: a visit that is to fail waits for the sheet that says why, never for a title the tab already shows. */
const NO_PAGE = 'no page is shown'
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 2 + 600_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** One group of name resolvers the proof is made in: where its row sits on the page, the host the resolver answers, and one it does not. */
interface Group {
  readonly label: string
  readonly heading: string
  readonly namespace: string
  readonly answered: string
  readonly lacking: string
  readonly site: string
  /** Whether the group refuses to be left with Chromium off and no resolver on above it: only the group of every other name does. */
  readonly engineNeeded: boolean
}

const STAR: Group = { label: 'every other name', heading: 'Every other name', namespace: '*', answered: 'www.example-web2.test', lacking: 'www.unknown-web2.test', site: 'web2-star.eth', engineNeeded: true }
const COM: Group = { label: '.com', heading: 'Names ending .com', namespace: '.com', answered: 'www.web2-fixture.com', lacking: 'www.unknown-web2-fixture.com', site: 'web2-com.eth', engineNeeded: false }

const group = (page: Page, heading: string): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })
const rowOf = (page: Page, heading: string, name: string): Locator => group(page, heading).locator('.irow', { hasText: name })
const sheet = (page: Page): Locator => page.locator('.engine-sheet')
/** What the page says when main refused a change: the red notice above the list. */
const refusedWith = async (page: Page): Promise<string> => (await page.locator('.banner.error:not(.blocked)').textContent()) ?? ''

/** Nudges the row `name` of `heading` one place up, with the keys a person without a mouse uses. */
async function nudgeUp (page: Page, heading: string, name: string): Promise<void> {
  await rowOf(page, heading, name).locator('.drag-grip').focus()
  await page.keyboard.press('Alt+ArrowUp')
}

/** Installs the resolver offered at `site` the way a person adds it from a site: the install's one question, and nothing after it. */
async function install (app: ElectronApplication, site: string): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${site}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  const installed = await waitFor(async () => await app.evaluate(() => ((globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall?.outcomes ?? []).some((outcome) => outcome.outcome === 'installed')), 90_000)
  expect(installed, `${site} was installed`).toBe(true)
}

const seam = async <K extends keyof FrontEndpointsSeam>(app: ElectronApplication, method: K, ...args: Parameters<FrontEndpointsSeam[K]>): Promise<Awaited<ReturnType<FrontEndpointsSeam[K]>>> =>
  await app.evaluate(async (_electron, [name, params]) => {
    const found = (globalThis as unknown as { __orivonDevFrontEndpoints?: Record<string, (...rest: unknown[]) => unknown> }).__orivonDevFrontEndpoints
    if (found === undefined) throw new Error('the front endpoints seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found[name as string]!(...(params as unknown[]))
  }, [method, args] as const) as Awaited<ReturnType<FrontEndpointsSeam[K]>>

/** What the verifier host answered each time the fronts asked it about `host`, oldest first: `address`, `engine`, `content` or `stop`. */
const outcomesOf = async (app: ElectronApplication, host: string): Promise<string[]> => (await seam(app, 'outcomes')).filter((asked) => asked.host === host).map((asked) => asked.kind)

interface Watched {
  readonly visit: Visit
  /** How many times the computer's proxy was asked for the host during the visit: Chromium's own path, which the name front takes only for a host the order sends to the engine. */
  readonly proxied: number
}

/** Opens `https://host/` in the tab in front and reports what it came to show and whether the computer's proxy was asked for the host. */
async function visitWatched (app: ElectronApplication, chrome: Page, proxy: LoggingProxy, host: string, title: string): Promise<Watched> {
  const asked = (): number => proxy.seen.filter((line) => line.includes(host)).length
  const before = asked()
  const visit = await visitReporting(app, chrome, `https://${host}/`, title, 40_000)
  // A late request (a retry, a speculative one) counts too.
  await new Promise((resolve) => { setTimeout(resolve, 1_500) })
  return { visit, proxied: asked() - before }
}

interface Refused {
  /** What the verifier host answered the front the last time it was asked about the host, and why when it stopped the chain. */
  readonly outcome: string | undefined
  readonly reason: string | undefined
  /** The words of the page the tab shows for the host. */
  readonly words: string
  readonly proxied: number
}

/** The words of the page of `https://host/` the tab shows, or an empty string while there is none. */
async function wordsOf (app: ElectronApplication, host: string): Promise<string> {
  const shown = app.windows().filter((window) => !window.isClosed() && window.url() === `https://${host}/`).at(-1)
  return shown === undefined ? '' : await shown.evaluate(() => document.body.innerText).catch(() => '')
}

/**
 * Opens `https://host/` for a host no resolver answers and Chromium is not asked for, and reports what the verifier host answered the front
 * and what the tab shows. The visit waits for the question to reach the verifier host and for a page to show, never for a title.
 */
async function visitRefused (app: ElectronApplication, chrome: Page, proxy: LoggingProxy, host: string): Promise<Refused> {
  const asked = (await outcomesOf(app, host)).length
  const proxiedBefore = proxy.seen.filter((line) => line.includes(host)).length
  const stops = async (): Promise<Array<{ kind: string, reason?: string }>> => (await seam(app, 'outcomes')).filter((answer) => answer.host === host)
  await clickAddressBarRetrying(chrome, `https://${host}/`)
  await waitFor(async () => (await stops()).length > asked, 40_000)
  await waitFor(async () => (await wordsOf(app, host)) !== '', 20_000)
  await new Promise((resolve) => { setTimeout(resolve, 1_500) })
  const last = (await stops()).at(-1)
  return { outcome: last?.kind, reason: last?.reason, words: (await wordsOf(app, host)).trim().slice(0, 160), proxied: proxy.seen.filter((line) => line.includes(host)).length - proxiedBefore }
}

/** Whether a refused visit ended the way a host no one answers must: stopped by the chain, nothing sent to the computer's proxy, and a page that says the verifier has nothing for it. */
const endedInNothing = (refused: Refused): boolean =>
  refused.outcome === 'stop' && refused.reason === 'not-found' && refused.proxied === 0 && refused.words.includes(NOTHING_HERE)

/** The text of the site sheet the toolbar's shield opens, once it says how the name was answered; the shield is clicked again to close it. */
async function siteSheetText (app: ElectronApplication, chrome: Page): Promise<string> {
  const popupOf = (): Page | undefined => app.windows().find((window) => window.url().includes('/site-info/') && !window.isClosed())
  await chrome.click('#web3-score-btn')
  if (!await waitFor(() => popupOf() !== undefined, 8_000)) throw new Error('the site sheet did not open')
  const popup = popupOf()!
  await waitFor(async () => (await popup.evaluate(() => document.body.innerText)).includes('address of its server'), 8_000)
  const text = await popup.evaluate(() => document.body.innerText)
  await chrome.click('#web3-score-btn')
  await waitFor(() => popupOf() === undefined, 8_000)
  await chrome.waitForTimeout(400)
  return text
}

const sameWords = (text: string): string => text.replace(/\s+/g, ' ')

async function proveReplacement (target: Group, spec: string): Promise<void> {
  await runPhase(spec, async (check) => {
    const scratch = mkdtempSync(join(tmpdir(), 'orivon-web2-replacement-'))
    const tls = selfSigned(scratch, [target.answered])
    // The connection the answer leaves open is the browser's to close: a router change closes the idle connections of the sessions that follow the computer, so the next load asks the front again.
    const fixturePage = { body: `<!doctype html><meta charset="utf-8"><title>${PAGE_TITLE}</title><body>${PAGE_TITLE}</body>`, type: 'text/html; charset=utf-8' }
    const server = await startRecordServer({ files: { '/': fixturePage }, tls })
    const proxy = await startLoggingProxy()
    const resolver = await withDeclaredTree(web2ResolverFiles({ title: RESOLVER, namespaces: [target.namespace], addresses: { [target.answered]: '127.0.0.1' } }))
    const rig = await startRig({ resolver }, {})
    let running: ElectronApplication | undefined
    try {
      const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
      const app = await launchWithoutDesktop(async () => await launchPhase(rig, {
        names: { [target.site]: 'resolver' },
        args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
        env: { ...desktop.env, ORIVON_TEST_NAME_FRONT_LOOPBACK: '1', ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT: new URL(server.url).port }
      }))
      running = app
      await recordLoadFailures(app)
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      check('the mirror took the computer\'s setting', await waitFor(() => mainOutput(app).includes('system proxy: copied (gnome, manual, copied)'), 90_000))
      await install(app, target.site)
      const served = (): number => server.requests.filter((request) => request.method === 'GET' && request.path === '/').length
      const page = async (): Promise<Page> => await openIntegrations(app, chrome, '/type/name-resolution')
      const order = async (): Promise<string[]> => await namesUnder(await page(), target.heading)
      const visitAnswered = async (title: string): Promise<Watched> => await visitWatched(app, chrome, proxy, target.answered, title)
      const visitLacking = async (title: string): Promise<Watched> => await visitWatched(app, chrome, proxy, target.lacking, title)
      const answers = async (host: string, expected: RegExp): Promise<boolean> => await waitForAnswer(app, `https://${host}/`, expected, 45_000).then(() => true, () => false)
      const computers = new RegExp(`^PROXY 127\\.0\\.0\\.1:${String(proxy.port)}$`)
      const front = new RegExp(`^PROXY 127\\.0\\.0\\.1:(?!${String(proxy.port)}$)\\d+$`)

      // (1) Below Chromium, where a resolver for a name the internet answers lands.
      check('the resolver is listed below Chromium in its group', await waitFor(async () => JSON.stringify(await order()) === JSON.stringify([ENGINE, RESOLVER]), 30_000))
      check('the sessions send the host to the computer\'s proxy', await answers(target.answered, computers))
      const below = await visitAnswered(NO_PAGE)
      report(`${target.label} below Chromium`, below)
      check(`below Chromium the host takes Chromium's path: the computer's proxy is asked for it and it finds no page (${JSON.stringify(below)})`, below.visit.result === 'error' && below.proxied > 0)
      check('and the fixture server was never asked', served() === 0)

      // (2) Above Chromium, with the confirmation sheet.
      const listing = await page()
      await nudgeUp(listing, target.heading, RESOLVER)
      await sheet(listing).waitFor({ state: 'visible' })
      await sheet(listing).getByRole('button', { name: 'Move above Chromium' }).click()
      check('the resolver moves above Chromium after the confirmation', await waitFor(async () => JSON.stringify(await order()) === JSON.stringify([RESOLVER, ENGINE]), 30_000))
      check('the sessions send the host to the name front, whatever the computer\'s proxy is', await answers(target.answered, front))
      const above = await visitAnswered(PAGE_TITLE)
      report(`${target.label} above Chromium`, above)
      check(`above Chromium the host opens from the fixture server (${JSON.stringify(above.visit)})`, above.visit.result === 'page' && served() > 0)
      check('the verifier host answered the host with an address', (await outcomesOf(app, target.answered)).at(-1) === 'address')
      // The first request of a fresh launch is stamped before the front has decided the host: it waits for the decision and goes out with nothing of Orivon's on it.
      const marked = server.requests.flatMap((request) => Object.keys(request.headers).filter((name) => name.startsWith('x-orivon-')))
      check(`no request the address's server received, the first included, carries an x-orivon header (${JSON.stringify(marked)} in ${String(server.requests.length)} requests)`, server.requests.length > 0 && marked.length === 0)
      check(`the computer's proxy was never asked for the host (${String(above.proxied)} times)`, above.proxied === 0)
      const shield = await readShield(chrome)
      check(`the page shows Level 2 at most (${JSON.stringify(shield)})`, shield.level !== null && Number(shield.level) <= 2)
      const sheetText = sameWords(await siteSheetText(app, chrome))
      check(`the site sheet names the integration that answered, and says the DNS did not (${sheetText.slice(Math.max(0, sheetText.indexOf('answered') - 80), sheetText.indexOf('answered') + 400)})`, sheetText.includes(`answered with the address of its server by ${RESOLVER}, not by the internet's DNS`) && sheetText.includes("site's own certificate was checked"))
      // The router forgets a decision, or another connection replaces it: the page that stays open is held to the integration that answered it, whatever the router says by then.
      await seam(app, 'decide', target.answered, 'content', undefined)
      const replaced = sameWords(await siteSheetText(app, chrome))
      check(`the site sheet still names the integration once another answer replaced the decision the page was loaded under (${replaced.slice(Math.max(0, replaced.indexOf('answered') - 80), replaced.indexOf('answered') + 200)})`, replaced.includes(`answered with the address of its server by ${RESOLVER}, not by the internet's DNS`))
      await seam(app, 'decide', target.answered, 'address', undefined)

      // (3) A host the resolver lacks goes Chromium's way: the front asks the chain, which answers the engine, and the name goes to the computer's proxy as a name.
      const served1 = served()
      const lacking = await visitLacking(NO_PAGE)
      report(`${target.label} a host the resolver lacks`, lacking)
      check(`a host the resolver does not know takes Chromium's path: the computer's proxy is asked for it and it finds no page (${JSON.stringify(lacking)})`, lacking.visit.result === 'error' && lacking.proxied > 0 && (await outcomesOf(app, target.lacking)).at(-1) === 'engine' && served() === served1)

      // (4) Chromium off, allowed while the resolver above it is on.
      const listed = await page()
      const engineSwitch = rowOf(listed, target.heading, ENGINE).locator('.switch input')
      check('Chromium\'s switch can be moved once the resolver above it is on', await waitFor(async () => await engineSwitch.isEnabled()))
      await rowOf(listed, target.heading, ENGINE).locator('.switch').click()
      check('Chromium is then off', await waitFor(async () => await rowOf(listed, target.heading, ENGINE).evaluate((row) => row.classList.contains('off'))))
      const nothing = await visitRefused(app, chrome, proxy, target.lacking)
      report(`${target.label} Chromium off`, nothing)
      check(`with Chromium off the host the resolver lacks ends in "${NOTHING_HERE}": the chain stops, the computer's proxy hears nothing of it (${JSON.stringify(nothing)})`, endedInNothing(nothing))
      const stillOpens = await visitAnswered(PAGE_TITLE)
      check(`the host the resolver answers still opens from the fixture server (${JSON.stringify(stillOpens)})`, stillOpens.visit.result === 'page' && stillOpens.proxied === 0)

      // (5) With Chromium off, the resolver of the group of every other name cannot be switched off: the page says why and no one is asked.
      const refusing = await page()
      await rowOf(refusing, target.heading, RESOLVER).locator('.switch').click()
      if (target.engineNeeded) {
        check(`the page says why the resolver stays on (${await refusedWith(refusing)})`, await waitFor(async () => (await refusedWith(refusing)).includes('Chromium answers every name no other resolver covers')))
        check('the resolver stays on', await waitFor(async () => await rowOf(refusing, target.heading, RESOLVER).locator('.switch input').isChecked()))
        const afterRefusal = await visitRefused(app, chrome, proxy, target.lacking)
        check(`after the refusal the host the resolver lacks still ends in "${NOTHING_HERE}" (${JSON.stringify(afterRefusal)})`, endedInNothing(afterRefusal))
      } else {
        // A group of a delegated top-level domain may have nothing on: its names are then nothing, and still never the internet's.
        check('the resolver switches off, with Chromium off beside it', await waitFor(async () => await rowOf(refusing, target.heading, RESOLVER).evaluate((row) => row.classList.contains('off'))))
        const served0 = served()
        const bare = await visitRefused(app, chrome, proxy, target.answered)
        report(`${target.label} every row off`, bare)
        check(`with every row of the group off the host the resolver answered ends in "${NOTHING_HERE}" too, and the fixture server is not asked (${JSON.stringify(bare)})`, endedInNothing(bare) && served() === served0)
      }

      // With Chromium on again the resolver can be switched off, and the host goes Chromium's way.
      const restoring = await page()
      await rowOf(restoring, target.heading, ENGINE).locator('.switch').click()
      check('Chromium is on again', await waitFor(async () => !(await rowOf(restoring, target.heading, ENGINE).evaluate((row) => row.classList.contains('off')))))
      if (target.engineNeeded) await rowOf(restoring, target.heading, RESOLVER).locator('.switch').click()
      check('the resolver is off', await waitFor(async () => await rowOf(restoring, target.heading, RESOLVER).evaluate((row) => row.classList.contains('off'))))
      check('the group stays on the integration path while the resolver that was switched off sits above Chromium: the sessions still send the host to the name front', await answers(target.answered, front))
      const served2 = served()
      const off = await visitAnswered(NO_PAGE)
      report(`${target.label} resolver off`, { off, outcomes: await outcomesOf(app, target.answered), served: served() - served2 })
      check(`with the resolver off the front answers the engine for the host, and Chromium's path, the computer's proxy, is asked for it and finds no page (${JSON.stringify(off)})`, off.visit.result === 'error' && off.proxied > 0 && (await outcomesOf(app, target.answered)).at(-1) === 'engine' && served() === served2)

      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
      running = undefined
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => {})
      await rig.close()
      await proxy.close()
      await server.close()
      rmSync(scratch, { recursive: true, force: true })
    }
  })
}

it.skipIf(process.platform !== 'linux')('[app:names-0-3-answers-the-address-of-a-server] a resolver for every other name, placed above Chromium, opens a host from the address it gave with the site\'s own certificate and the site sheet names it; a host it lacks takes Chromium\'s path, Chromium off ends the host in nothing, and the resolver stays on while Chromium is off', async () => {
  await proveReplacement(STAR, 'web2-replacement-star')
}, TEST_TIMEOUT_MS)

it.skipIf(process.platform !== 'linux')('[app:integration-namespace-star-and-delegated-domains] a resolver for .com replaces the internet\'s DNS for the names it answers in that group, with the group\'s own sheet, and the same rules hold', async () => {
  await proveReplacement(COM, 'web2-replacement-com')
}, TEST_TIMEOUT_MS)
