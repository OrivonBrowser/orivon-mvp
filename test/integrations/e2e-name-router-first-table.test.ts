// Nothing leaves on a decision made before the name router knew the person's names. A name resolver for `*` (Every other name) is installed and placed above Orivon in a
// profile, which is then started again with the router's first table held back for a few seconds. In that time requests are made for a host the resolver answers, by the
// default session, by `net.fetch` and by a utility process (a request with no session, as the verifier host's are), from the moment the browser is ready. The computer's
// desktop names a manual proxy that logs what it is asked, which is the computer's DNS and proxy in one:
//   - the computer's proxy hears nothing of the host: not of a request made before the table, nor of the visit made after it;
//   - no request comes back with an answer before the table: a session's request waits for its first setting, and the requests with no session stay on the launch's dead end;
//   - a request of a session that was made before the table and waited is carried after it by the name front, from the address the resolver gave, and the host opens in a tab.
// Linux only: its computer's setting is GNOME's keyfile (the other systems' settings are the system's own, which `web3/system-proxy-support.ts` changes for specs of their own).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-name-router-first-table.test.ts
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { startRecordServer } from '../web3/record-server-support.js'
import { gnomeProxy, launchWithoutDesktop, carryContent, startLoggingProxy, visitReporting } from '../web3/system-proxy-support.js'
import { web2ResolverFiles } from '../apps/integrations/web2-resolver/site.mjs'
import type { NameRouterProbe } from '../../src/main/verifier/name-router-test-seam.js'

const ENGINE = 'Orivon'
const RESOLVER = 'Web2 names'
const HEADING = 'Every other name'
const HOST = 'www.example-web2.test'
const SITE = 'web2-first-table.eth'
const PAGE_TITLE = 'first table fixture'
/** How long the first table is held back: long enough for the browser to be ready and for several rounds of the probe's requests, and not a multiple of the probe's 400 ms, so that no round falls on the instant of the table. */
const HELD_MS = 4_200
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + 600_000

/** A utility process that makes a request with no session, as the verifier host's `net` does, and says what it came to. */
const CHILD = `const { net } = require('electron')
process.parentPort.on('message', async (event) => {
  try {
    const response = await net.fetch(event.data.url)
    process.parentPort.postMessage({ outcome: 'status ' + String(response.status) })
  } catch (error) {
    process.parentPort.postMessage({ outcome: 'error ' + String(error && error.message) })
  }
})
`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const rowOf = (page: Page, name: string): Locator => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: HEADING }) }).locator('.irow', { hasText: name })

/** Adds the resolver offered at `SITE` the way a person adds it from a site. */
async function install (app: ElectronApplication): Promise<void> {
  await app.evaluate((_, url) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string)
  }, `https://${SITE}/`)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  const installed = await waitFor(async () => await app.evaluate(() => ((globalThis as unknown as { __orivonDevIntegrationInstall?: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall?.outcomes ?? []).some((outcome) => outcome.outcome === 'installed')), 90_000)
  expect(installed, 'the resolver was installed').toBe(true)
}

const probeOf = async (app: ElectronApplication): Promise<NameRouterProbe | undefined> =>
  await app.evaluate(() => structuredClone((globalThis as unknown as { __orivonDevNameRouterProbe?: unknown }).__orivonDevNameRouterProbe)) as NameRouterProbe | undefined

it.skipIf(process.platform !== 'linux')('holds every session and the requests with no session until the name router has its first table, so a name the person gave to an integration never reaches the computer\'s proxy', async () => {
  await runPhase('name-router-first-table', async (check) => {
    const scratch = mkdtempSync(join(tmpdir(), 'orivon-first-table-'))
    const tls = selfSigned(scratch, [HOST])
    const fixturePage = { body: `<!doctype html><meta charset="utf-8"><title>${PAGE_TITLE}</title><body>${PAGE_TITLE}</body>`, type: 'text/html; charset=utf-8' }
    const server = await startRecordServer({ files: { '/': fixturePage }, tls })
    const proxy = await startLoggingProxy()
    const resolver = await withDeclaredTree(web2ResolverFiles({ title: RESOLVER, namespaces: ['*'], addresses: { [HOST]: '127.0.0.1' } }))
    const rig = await startRig({ resolver }, {})
    carryContent(proxy, rig.gateway)
    const childScript = join(scratch, 'probe-child.cjs')
    writeFileSync(childScript, CHILD)
    let running: ElectronApplication | undefined
    try {
      const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
      const base = {
        names: { [SITE]: 'resolver' },
        owners: ownedByPublisher(SITE),
        args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
        env: { ...desktop.env, ORIVON_TEST_NAME_FRONT_LOOPBACK: '1', ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT: new URL(server.url).port }
      }

      // The first run: the resolver is installed and placed above Orivon in the group of every other name, which the profile keeps.
      const first = await launchWithoutDesktop(async () => await launchPhase(rig, base))
      running = first
      await stubNativeDialogs(first)
      const firstChrome = findChrome(first)
      await install(first)
      const listing = await openIntegrations(first, firstChrome, '/type/name-resolution')
      check('the resolver is listed below Orivon to begin with', await waitFor(async () => JSON.stringify(await namesUnder(listing, HEADING)) === JSON.stringify([ENGINE, RESOLVER]), 30_000))
      await rowOf(listing, RESOLVER).locator('.drag-grip').focus()
      await listing.keyboard.press('Alt+ArrowUp')
      const sheet = listing.locator('.engine-sheet')
      await sheet.waitFor({ state: 'visible' })
      await sheet.getByRole('button', { name: 'Move above the built-in engine' }).click()
      check('the resolver is above Orivon once the sheet is confirmed', await waitFor(async () => JSON.stringify(await namesUnder(await openIntegrations(first, firstChrome, '/type/name-resolution'), HEADING)) === JSON.stringify([RESOLVER, ENGINE]), 30_000))
      const profile = profileOf(first)
      await closeElectronApp(first, APP_CLOSE_RACE_MS, { keepProfile: true })
      running = undefined
      proxy.seen.length = 0

      // The second run: the profile holds the order, and the router's first table comes late, with requests for the host made meanwhile.
      const second = await launchWithoutDesktop(async () => await launchPhase(rig, {
        ...base,
        reuse: profile,
        env: {
          ...base.env,
          ORIVON_TEST_NAME_ROUTER_FEED_DELAY_MS: String(HELD_MS),
          ORIVON_TEST_NAME_ROUTER_PROBE_HOST: HOST,
          ORIVON_TEST_NAME_ROUTER_PROBE_CHILD: childScript
        }
      }))
      running = second
      const chrome = findChrome(second)
      const settled = await waitFor(async () => {
        const probe = await probeOf(second)
        return probe?.fedAt !== undefined && probe.requests.length > 0 && probe.requests.every((request) => request.settledAt !== undefined)
      }, 60_000)
      const probe = await probeOf(second)
      check('the probe ran, the router was given its first table, and every request the probe made ended', settled && probe !== undefined)
      if (probe?.fedAt === undefined) throw new Error('the probe never saw the router fed')
      const fedAt = probe.fedAt
      const before = probe.requests.filter((request) => request.sentAt < fedAt)
      const vias = [...new Set(before.map((request) => request.via))].sort()
      check(`requests were made before the first table by each way a request is made (${vias.join(', ')} of ${String(before.length)})`, JSON.stringify(vias) === JSON.stringify(['default session', 'net.fetch', 'utility process']))
      const answered = before.filter((request) => request.settledAt !== undefined && request.settledAt < fedAt && !(request.outcome ?? '').startsWith('error'))
      check(`no request came back with an answer before the first table (${JSON.stringify(answered)})`, answered.length === 0)
      const waited = before.filter((request) => request.via !== 'utility process').map((request) => (request.settledAt ?? 0) >= fedAt)
      check('the requests of the sessions that were made before the table waited for it', waited.length > 0 && waited.every(Boolean))
      const heard = proxy.seen.filter((line) => line.includes(HOST))
      check(`the computer's proxy heard nothing of the host, before the table or after (${JSON.stringify(heard)})`, heard.length === 0)

      // After the table the host opens, carried by the name front from the address the resolver gave.
      const visit = await visitReporting(second, chrome, `https://${HOST}/`, PAGE_TITLE, 40_000)
      check(`the host opens from the fixture server once the table is there (${JSON.stringify(visit)})`, visit.result === 'page' && server.requests.some((request) => request.method === 'GET' && request.path === '/'))
      check('and the computer\'s proxy still has not heard of it', proxy.seen.filter((line) => line.includes(HOST)).length === 0)
      console.log(`[first-table] requests before the table: ${JSON.stringify(before)}; fedAt ${String(fedAt)}`)

      await closeElectronApp(second, APP_CLOSE_RACE_MS)
      running = undefined
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => {})
      await rig.close()
      await proxy.close()
      await server.close()
      rmSync(scratch, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
