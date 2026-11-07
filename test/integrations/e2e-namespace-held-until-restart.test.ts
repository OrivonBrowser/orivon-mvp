// A name resolver installed for a namespace that was not mapped at launch: Chromium reads its resolver rules once, so a name under
// that namespace would go to a DNS resolver, and with the whole browser on a tunnel to the tunnel's exit, until the browser starts
// again. The name is held instead: cancelled before any lookup in every request a tab makes (the page, a frame, a picture, a
// script, a WebSocket, a prefetch, a preload, a ping), the sheet over the tab says to restart, and after the restart the name opens.
// The proof is the engine's own net log (no resolver event names the host) and the SOCKS5 fixture standing for a tunnel's exit
// (no request names it), each with a control that shows the same record does hold the lookup when the name is not held.
// The installing site is at a .eth name, never loopback: a loopback site's rows are not kept across a restart.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-namespace-held-until-restart.test.ts
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { startSocks5Fixture } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { evaluateRetrying, findChrome, tabViews, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { html, startServer, visit } from '../support/qa-helpers.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { installResolver, NAME, removeResolver, resolvedServer, resolverRulesFor, RESTART_WORDS, sheetOnceShown, SITE } from './held-namespace-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 400_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const isHeld = (text: string): boolean => text.includes(RESTART_WORDS)

/** Names under the namespace that a page can ask for in ways other than a link the person follows. */
const HINTED = {
  picture: 'picture.hint.fixturens',
  script: 'script.hint.fixturens',
  sheet: 'sheet.hint.fixturens',
  data: 'data.hint.fixturens',
  socket: 'socket.hint.fixturens',
  frame: 'frame.hint.fixturens',
  dnsPrefetch: 'dns-prefetch.hint.fixturens',
  preconnect: 'preconnect.hint.fixturens',
  prefetch: 'prefetch.hint.fixturens',
  preload: 'preload.hint.fixturens',
  modulepreload: 'modulepreload.hint.fixturens',
  ping: 'ping.hint.fixturens'
}

/** The spelling with two root dots, which no match pattern names: whether the engine looks such a name up at all is read from the counter before the install. */
const twoDotsPage = (): string => `<!doctype html><meta charset="utf-8"><title>two root dots</title>
<img src="https://picture.twodots.fixturens../a.png"><iframe src="https://frame.twodots.fixturens../"></iframe>`

const hintsPage = (): string => `<!doctype html><meta charset="utf-8"><title>names a held namespace</title>
<link rel="dns-prefetch" href="//${HINTED.dnsPrefetch}">
<link rel="preconnect" href="https://${HINTED.preconnect}">
<link rel="prefetch" href="https://${HINTED.prefetch}/x.js">
<link rel="preload" as="script" href="https://${HINTED.preload}/x.js">
<link rel="modulepreload" href="https://${HINTED.modulepreload}/x.js">
<link rel="stylesheet" href="https://${HINTED.sheet}/x.css">
<a id="ping" href="#here" ping="https://${HINTED.ping}/ping">ping</a>
<img src="https://${HINTED.picture}/a.png"><script src="https://${HINTED.script}/a.js"></script>
<iframe src="https://${HINTED.frame}/"></iframe>
<script>try { new WebSocket('wss://${HINTED.socket}/socket') } catch (e) {} fetch('https://${HINTED.data}/data').catch(() => {})</script>`

it('[app:integration-namespace-needs-restart] a name under a namespace installed in the run is held, never looked up, until the browser starts again', async () => {
  await runPhase('namespace-held', async (check) => {
    const resolver = await withDeclaredTree(fixturensResolverFiles())
    const rig = await startRig({ resolver }, {})
    const resolved = await resolvedServer()
    const server = await startServer((request, response) => {
      if (request.url === '/favicon.ico') { response.statusCode = 404; response.end(); return }
      const page = request.url?.startsWith('/quiet') === true ? '<!doctype html><meta charset="utf-8"><title>quiet</title><body>quiet' : request.url?.startsWith('/twodots') === true ? twoDotsPage() : hintsPage()
      html(response, page)
    })
    try {
      let app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, args: [resolverRulesFor(resolved)] })
      await stubNativeDialogs(app)
      const profile = profileOf(app)
      const chrome = findChrome(app)
      const reached = async (from: number, ms = 60_000): Promise<boolean> => await waitFor(() => resolved.connections() > from, ms)

      // Controls: nothing claims the namespace yet, so a name under it is any other name, and the resolver is asked for it and dialled.
      let sheet = ''
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      check(`before the install the name is looked up and dialled (${resolved.connections()} connections)`, await reached(0))
      sheet = await sheetOnceShown(app, 60_000, (text) => !isHeld(text))
      check(`and the sheet is not the one of a held name (${sheet.slice(0, 120)})`, !sheet.includes('Restart Orivon'))
      const lookedUp = resolved.connections()
      await visit(app, chrome, `${server.origin}/`)
      check(`a page that names the namespace has its requests dialled the same way (${resolved.connections()} connections)`, await reached(lookedUp))

      const beforeTwoDots = resolved.connections()
      await visit(app, chrome, `${server.origin}/twodots`)
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      const engineDialsTwoDots = resolved.connections() > beforeTwoDots
      console.log(`two root dots, name not claimed: ${String(resolved.connections() - beforeTwoDots)} connections`)

      // The questions of an install wait behind a sheet over the tab: the tab leaves it first.
      await visit(app, chrome, `${server.origin}/quiet`)
      const offered = await installResolver(app, 1)
      check(`the install offers the restart for the namespace (${JSON.stringify(offered)})`, JSON.stringify(offered) === JSON.stringify(['.fixturens']))

      // The same name, now claimed and not mapped: held. The address was asked for once before the claim, and that does not serve it.
      const claimed = resolved.connections()
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      sheet = await sheetOnceShown(app, 60_000, isHeld)
      check('the tab still names the address that was held', (await waitForTab(chrome, { address: `https://${NAME}/` }, 30_000)).ok)
      check(`the sheet says to restart, in the words of the install's question (${sheet.slice(0, 160)})`, isHeld(sheet) && sheet.includes('This name opens after a restart'))
      await clickAddressBarRetrying(chrome, `http://${NAME}/plain`)
      await sheetOnceShown(app, 60_000, isHeld)
      await clickAddressBarRetrying(chrome, `https://${NAME}./rooted`)
      await sheetOnceShown(app, 60_000, isHeld)

      // What a page asks for under the namespace, and every hint it gives, is held the same way.
      const page = await visit(app, chrome, `${server.origin}/`)
      await page.click('#ping', { noWaitAfter: true }).catch(() => {})
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await visit(app, chrome, `${server.origin}/twodots`)
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      check(`nothing was looked up or dialled for the name, its subresources, its hints or its two-root-dot spelling (${resolved.connections() - claimed} connections; the engine dials that spelling when unclaimed: ${String(engineDialsTwoDots)})`, resolved.connections() === claimed)

      // The claim follows the registry: the name is released when the resolver is removed, and held again when it is added.
      await removeResolver(app, 1)
      await clickAddressBarRetrying(chrome, `https://${NAME}/after-removal`)
      sheet = await sheetOnceShown(app, 60_000, (text) => !isHeld(text))
      check(`with the resolver removed the name is any other name again (${resolved.connections() - claimed} connections)`, await reached(claimed))
      const released = resolved.connections()
      await visit(app, chrome, `${server.origin}/quiet`)
      await installResolver(app, 2)
      await clickAddressBarRetrying(chrome, `https://${NAME}/after-reinstall`)
      sheet = await sheetOnceShown(app, 60_000, isHeld)
      await new Promise((resolve) => setTimeout(resolve, 1_500))
      check(`added again it is held again, without a connection (${resolved.connections() - released})`, resolved.connections() === released)
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // The next start maps the namespace to the verifier, which answers for it.
      app = await launchPhase(rig, { names: { [SITE]: 'resolver' }, reuse: profile })
      await stubNativeDialogs(app)
      const restarted = findChrome(app)
      await clickAddressBarRetrying(restarted, `https://${NAME}/`)
      const opened = await waitForTab(restarted, { title: 'Nothing here' }, 60_000)
      check(`after the restart the name opens at the verifier (${JSON.stringify(opened.info)})`, opened.ok)
      const [view] = tabViews(app, restarted)
      const text = view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      check(`its page names the name, and none of a held name's words is on it (${text.slice(0, 160)})`, text.includes(NAME) && !text.includes('Restart Orivon'))
      await closeElectronApp(app)
    } finally {
      await server.close()
      await resolved.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:integration-namespace-needs-restart] with the whole browser on a SOCKS5 tunnel, a held name is never handed to the tunnel\'s exit', async () => {
  await runPhase('namespace-held-in-a-tunnel', async (check) => {
    const resolver = await withDeclaredTree(fixturensResolverFiles())
    const rig = await startRig({ resolver }, {})
    const socks = await startSocks5Fixture({ preferAuth: true })
    const server = await startServer((_request, response) => { html(response, '<!doctype html><meta charset="utf-8"><title>quiet</title><body>quiet') })
    try {
      const app = await launchPhase(rig, {
        names: { [SITE]: 'resolver' },
        seed: (dir) => {
          writeFileSync(join(dir, 'settings.json'), JSON.stringify({ version: 2, values: { 'web3.scoreProvider': rig.providerAddress, 'network.tunnel.everywhere': true, 'network.route.kind': 'socks5', 'network.route.proxy': `127.0.0.1:${String(socks.port)}` } }))
        }
      })
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      const asked = (): number => socks.requests.filter((request) => request.destination === NAME).length

      // Control: before the claim the exit is asked for the name, which is what the held name must never reach.
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      check(`before the install the exit is asked for the name (${asked()} requests)`, await waitFor(() => asked() > 0, 60_000))
      const wasAsked = asked()

      await visit(app, chrome, `${server.origin}/quiet`)
      await installResolver(app, 1)
      await clickAddressBarRetrying(chrome, `https://${NAME}/again`)
      const sheet = await sheetOnceShown(app, 60_000, isHeld)
      await clickAddressBarRetrying(chrome, `http://${NAME}/plain`)
      await sheetOnceShown(app, 60_000, isHeld)
      await new Promise((resolve) => setTimeout(resolve, 2_000))
      check(`the sheet says to restart (${sheet.slice(0, 120)})`, isHeld(sheet))
      check(`the exit was asked for the name no more than before the claim (${wasAsked} then, ${asked()} now: ${JSON.stringify(socks.requests.filter((request) => request.destination.includes('fixturens')))})`, asked() === wasAsked)
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await server.close()
      await socks.close()
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
