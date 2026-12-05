// A page of a scheme a protocol integration serves that its row answers with a redirect to an https address outside every host the browser serves, in
// the real shell. The request the browser follows to that address is any website's: it carries nothing the shell stamped on the request to the
// served host (the top-level page's origin, the person's choices for the site, a scope), because the row's own server would read it.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-off-site-redirect.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import type { IncomingHttpHeaders } from 'node:http'
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, closeElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { selfSigned } from '../support/self-signed.js'
import { findChrome, findViewShowing, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startInstall } from './install-seam-support.js'
import { installedOutcomes, NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'
import { shownPage } from './protocol-serving-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS * 2 + 600_000
const HELLO = 'https://hello.fixproto.orivon'
const OUTSIDE = 'outside.test'
const PAGE = { status: 200, type: 'text/html; charset=utf-8', body: '<!doctype html><meta charset="utf-8"><title>hello</title><p>Hello.</p>' }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** Waits for a frame of the page to load `path` of the page's own origin, which ends once the browser has followed the redirect it was answered with, to any origin. */
const loadFrame = async (view: Page, path: string): Promise<void> => {
  await view.evaluate(async (target) => await new Promise<void>((resolve) => {
    const frame = document.createElement('iframe')
    frame.onload = () => { resolve() }
    frame.src = target
    document.body.append(frame)
  }), path)
}

it('[app:protocol-off-site-redirect-carries-nothing-of-the-browser] a redirect of a served page to an address outside the served hosts is followed with none of the headers the shell stamps on a request to a served host', async () => {
  await runPhase('protocol-off-site-redirect', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-off-site-tls-'))
    const tls = selfSigned(dir, [OUTSIDE])
    const requests: IncomingHttpHeaders[] = []
    const outside: Server = createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
      requests.push({ ...req.headers })
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<!doctype html><title>outside</title>')
    })
    await new Promise<void>((resolve) => outside.listen(0, '127.0.0.1', resolve))
    const port = (outside.address() as AddressInfo).port
    const table = { hello: { index: PAGE, offsite: { status: 302, type: 'text/plain', body: '', headers: [{ name: 'location', value: `https://${OUTSIDE}/seen` }] } } }
    const rig = await startRig({ a: await withDeclaredTree(fixtureProtocolSiteFiles({ appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A, table })) }, {})
    let app: ElectronApplication | undefined
    try {
      app = await launchPhase(rig, { names: { [SITE_A]: 'a' }, owners: ownedByPublisher(SITE_A), args: [`--host-resolver-rules=MAP ${OUTSIDE} 127.0.0.1:${String(port)}, MAP * ~NOTFOUND, EXCLUDE 127.0.0.1`, `--ignore-certificate-errors-spki-list=${tls.spki}`] })
      const running = app
      const chrome = findChrome(app) as Page
      await stubNativeDialogs(app)
      await startInstall(app, ORIGIN_A)
      await waitQuestion(app, 90_000)
      await answerQuestion(app, 'Add to browser')
      expect(await waitFor(async () => (await installedOutcomes(running)).length === 1, 90_000)).toBe(true)
      await clickAddressBarRetrying(chrome, 'fixproto://hello/')
      const hello = await shownPage(app, chrome, `${HELLO}/`)
      check(`the page loads (${JSON.stringify(hello?.title)})`, hello?.title === 'hello')

      await loadFrame(findViewShowing(app, chrome, `${HELLO}/`) as Page, '/offsite')
      check(`the browser followed the redirect to the outside address (${String(requests.length)} requests)`, await waitFor(() => requests.length > 0, 20_000))
      const stamped = requests.flatMap((headers) => Object.keys(headers).filter((name) => name.startsWith('x-orivon-')))
      check(`and sent it none of the headers the shell stamps (${JSON.stringify(stamped)})`, requests.length > 0 && stamped.length === 0)
    } finally {
      if (app !== undefined) await closeElectron(app)
      await rig.close()
      outside.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
