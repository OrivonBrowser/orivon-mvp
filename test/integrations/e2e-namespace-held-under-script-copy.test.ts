// A name resolver installed in the run for a namespace that was not mapped at launch, on a computer whose desktop names a proxy
// script that Orivon has copied. The copy answers the name front for the namespaces the launch mapped and no others, so what keeps a name
// under the new namespace from the script is the hold: the request is cancelled before any lookup and before any proxy is asked
// where it goes. The script says each host it is run with (`alert`, which Chromium's net log records) and resolves it
// (`dnsResolve`), so a name put to it would show in the log and be handed to a DNS server. The control is the same name before the
// install, which is any other name to the browser and which the script is run with.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-namespace-held-under-script-copy.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { noNativeDialogs, stubNativeDialogs } from '../support/question-support.js'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { gnomeScriptProxy, launchWithoutDesktop, startLoggingProxy, startScriptServer, visitReporting } from '../web3/system-proxy-support.js'
import { readNetLog, readPacAlerts, startNetLog, stopNetLog } from '../web3/root-dot-support.js'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { installResolver, NAME, resolvedServer, resolverRulesFor, RESTART_WORDS, sheetOnceShown, SITE } from './held-namespace-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 4 + 400_000
const LINUX = process.platform === 'linux'
const QUIET = 'http://quiet.test:8080/'
const HINTS = 'http://hints.test:8080/'
const OWN = 'https://own.hint.fixturens/'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** Says which host it is run with, resolves it, and sends it to the proxy that serves the ordinary sites: the same answer to every question, so the copy agrees with Chromium's own session. */
const hostileScript = (port: number): string =>
  `function FindProxyForURL(url, host) { alert("asked " + host); dnsResolve(host + ".leak.test"); return "PROXY 127.0.0.1:${String(port)}" }`

/** A page that names the namespace in every way a page can ask for a name other than a link the person follows. */
const HINTS_BODY = `<link rel="dns-prefetch" href="//dns-prefetch.hint.fixturens">
<link rel="preconnect" href="https://preconnect.hint.fixturens">
<link rel="prefetch" href="https://prefetch.hint.fixturens/x.js">
<link rel="preload" as="script" href="https://preload.hint.fixturens/x.js">
<link rel="stylesheet" href="https://sheet.hint.fixturens/x.css">
<img src="https://picture.hint.fixturens/a.png"><iframe src="https://frame.hint.fixturens/"></iframe>
<script>
const socketEnds = (address) => new Promise((done) => { try { const socket = new WebSocket(address); socket.onclose = socket.onerror = () => { done() } } catch (error) { done() } })
Promise.allSettled([fetch('https://data.hint.fixturens/data'), socketEnds('wss://socket.hint.fixturens/socket')]).then(() => { document.title = 'held hints settled' })
</script>`

it.skipIf(!LINUX)('[app:integration-namespace-needs-restart] a name under a namespace installed in the run is never put to a proxy script the browser has copied', async () => {
  await runPhase('namespace-held-under-script-copy', async (check) => {
    const scratch = mkdtempSync(join(tmpdir(), 'orivon-held-script-copy-'))
    const resolver = await withDeclaredTree(fixturensResolverFiles())
    const rig = await startRig({ resolver }, {})
    const resolved = await resolvedServer()
    const proxy = await startLoggingProxy()
    proxy.serve('quiet.test:8080', 'quiet')
    proxy.serve('hints.test:8080', 'held hints', HINTS_BODY)
    const scripts = await startScriptServer()
    scripts.serve(hostileScript(proxy.port))
    try {
      const desktop = gnomeScriptProxy(mkdtempSync(join(scratch, 'desktop-')), scripts.url)
      const app = await launchWithoutDesktop(async () => await launchPhase(rig, { names: { [SITE]: 'resolver' }, args: [resolverRulesFor(resolved)], env: desktop.env }))
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      check('the mirror copied the script', await waitFor(() => mainOutput(app).includes('system proxy: copied (gnome, script, copied)'), 90_000))

      // Control: nothing claims the namespace yet, so the name is any other name, and the script is run with it.
      const before = join(scratch, 'before.json')
      await startNetLog(app, before)
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      check('before the install the proxy the script names is asked to carry the name', await waitFor(() => proxy.seen.some((line) => line.includes(NAME)), 30_000))
      await stopNetLog(app)
      const controlAlerts = await readPacAlerts(before)
      check(`and the net log shows the script run with it (${JSON.stringify(controlAlerts.filter((said) => said.includes('fixturens')))})`, controlAlerts.some((said) => said.includes(NAME)))

      // The questions of an install wait behind a sheet over the tab: the tab leaves it first.
      check('a quiet page opens through the proxy', (await visitReporting(app, chrome, QUIET, 'quiet')).result === 'page')
      const offered = await installResolver(app, 1)
      check(`the install offers the restart for the namespace (${JSON.stringify(offered)})`, JSON.stringify(offered) === JSON.stringify(['.fixturens']))

      // The same name, now claimed and not mapped: held, and never put to the script.
      const seenBefore = proxy.seen.length
      const connectedBefore = resolved.connections()
      const during = join(scratch, 'during.json')
      await startNetLog(app, during)
      await clickAddressBarRetrying(chrome, `https://${NAME}/`)
      const sheet = await sheetOnceShown(app, 60_000, (text) => text.includes(RESTART_WORDS))
      check(`the sheet says to restart (${sheet.slice(0, 120)})`, sheet.includes(RESTART_WORDS))
      for (const address of [`http://${NAME}/plain`, `https://${NAME}./rooted`, `https://${NAME}../rooted-twice`]) {
        await clickAddressBarRetrying(chrome, address)
        await sheetOnceShown(app, 60_000, (text) => text.includes(RESTART_WORDS))
      }
      const hints = await visitReporting(app, chrome, HINTS, 'held hints settled', 40_000)
      check(`a page that names the namespace in every way settles (${JSON.stringify(hints)})`, hints.result === 'page')
      const own = await app.evaluate(async ({ net, session }, target) => {
        const asked: Array<[string, () => Promise<unknown>]> = [
          ['net.fetch', async () => await net.fetch(target)],
          ['session.fetch', async () => await session.defaultSession.fetch(target)]
        ]
        const outcomes: Record<string, string> = {}
        for (const [name, ask] of asked) {
          try { await ask(); outcomes[name] = 'answered' } catch (error) { outcomes[name] = String(error) }
        }
        return outcomes
      }, OWN)
      await new Promise((resolve) => { setTimeout(resolve, 3_000) })
      await stopNetLog(app)

      const alerts = await readPacAlerts(during)
      check(`the script is run with the hints page's host, so the log shows what it is run with (${JSON.stringify(alerts)})`, alerts.some((said) => said.includes('hints.test')))
      check(`the script is never run with a name under the namespace (${JSON.stringify(alerts.filter((said) => said.includes('fixturens')))})`, alerts.every((said) => !said.includes('fixturens')))
      check(`the proxy is never asked for one (${JSON.stringify(proxy.seen.slice(seenBefore).filter((line) => line.includes('fixturens')))})`, proxy.seen.slice(seenBefore).every((line) => !line.includes('fixturens')))
      check(`nothing is looked up or dialled for one (${resolved.connections() - connectedBefore} connections)`, resolved.connections() === connectedBefore)
      const logged = await readNetLog(during, 'fixturens')
      check(`the net log holds no host-resolution event, no tunnel and no proxy list for one (${JSON.stringify(logged)})`, logged.lookups.length === 0 && logged.tunnelled.length === 0 && logged.proxies.length === 0)
      check(`the shell's own requests for one are refused (${JSON.stringify(own)})`, Object.values(own).every((outcome) => outcome !== 'answered'))
      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app)
    } finally {
      await proxy.close()
      await scripts.close()
      await resolved.close()
      await rig.close()
      rmSync(scratch, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
