// The verifier host's own request (the DNS-over-HTTPS server it reads a DNSLink from) takes the road a session takes. Here the server is a hostname, `gateway.hostnamed.test`, which no
// DNS knows: only a name resolver for every other name can say where it is. The computer's desktop names a manual proxy, a logging proxy that carries the name to the fixture server, so a
// request that left by the computer's setting is in its log, and one that did not is not.
//   (1) The resolver installed below Orivon (where a resolver for a name the internet answers lands): the server's name is Chromium's, the host's request follows the computer's setting for
//       it, the proxy carries it, and a `.eth` page named by a DNSLink loads.
//   (2) Moved above Orivon: the server's name is decided by the chain. The host's request goes to the name front, which asks the verifier host for the name's outcome (an address, the one
//       the resolver gave) and dials it with the name kept; a `.eth` page named by another DNSLink loads, read through the DNS-over-HTTPS server at the same name. The computer's proxy hears
//       nothing of the name.
// A server on this computer's own loopback address is no test of this: nothing in the chain decides an address.
// A page's blocks come by the IPFS reader, which dials the gateways its declaration lists, by those fixed names, and a test build's integration remap replaces the dial with the fixture
// server's address: no name reaches the name resolver, so the name road is proved here by the one request the verifier host still makes by a name it was told, the DNS-over-HTTPS server's.
// The gateway's name will be decided by the chain for a block read once the reader reads the rows of installed endpoints (`CallRow.endpoint`, a fetch held to the endpoint's origin under
// its integration's permissions, which no code fills yet): a gateway an integration brings under a name of its own is dialled by that name, and this spec's resolver can then decide it.
// An Ethereum node named by a host leaves by the same fetch (the verifier host's one `net` request); the test build reads only loopback origins for
// it, so the server stands for it here and `integration-guard.test.ts` for the rest.
// Linux only: its computer's setting is GNOME's keyfile.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-verifier-gateway-by-name.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { namesUnder, openIntegrations } from '../support/integrations-page-support.js'
import { selfSigned } from '../support/self-signed.js'
import { launchPhase, ownedByPublisher, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { gnomeProxy, launchWithoutDesktop, recordLoadFailures, report, carryContent, startLoggingProxy, visitReporting } from '../web3/system-proxy-support.js'
import { web2ResolverFiles } from '../apps/integrations/web2-resolver/site.mjs'
import type { FrontEndpointsSeam } from '../../src/main/route/front-endpoints-test-seam.js'
import { ipfsGatewayEnv } from '../support/ipfs-gateway-names.js'

const ENGINE = 'Orivon'
const RESOLVER = 'Web2 names'
const RESOLVER_SITE = 'gateway-resolver.eth'
const GATEWAY_HOST = 'gateway.hostnamed.test'
const GATEWAY_URL = `https://${GATEWAY_HOST}/`
const DNSLINK_DOMAIN = 'docs.hostnamed.test'
/** The DNSLink read while the resolver is below Orivon: another name than the one read above it, so what the host kept of the first answers nothing of the second. */
const DNSLINK_BELOW_DOMAIN = 'below-docs.hostnamed.test'
const TITLES = { below: 'page below Orivon', above: 'page above Orivon', named: 'page named by a DNSLink' } as const
const TEST_TIMEOUT_MS = DEFAULT_ACTION_TIMEOUT_MS * 40 + APP_CLOSE_RACE_MS * 2 + 600_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const sitePage = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })
const group = (page: Page): ReturnType<Page['locator']> => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: 'Every other name' }) })
const sheet = (page: Page): ReturnType<Page['locator']> => page.locator('.engine-sheet')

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

const askedAbout = async (app: ElectronApplication, host: string): Promise<Array<{ kind: string, reason?: string }>> =>
  (await app.evaluate(async () => {
    const found = (globalThis as unknown as { __orivonDevFrontEndpoints?: FrontEndpointsSeam }).__orivonDevFrontEndpoints
    if (found === undefined) throw new Error('the front endpoints seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    return await found.outcomes()
  })).filter((asked) => asked.host === host)

const outcomesOf = async (app: ElectronApplication, host: string): Promise<string[]> => (await askedAbout(app, host)).map((asked) => asked.kind)
/** What each answer was and, for a stop, why: a failed check names the reason. */
const reasonsOf = async (app: ElectronApplication, host: string): Promise<string[]> => (await askedAbout(app, host)).map((asked) => asked.reason === undefined ? asked.kind : `${asked.kind}: ${asked.reason}`)

/** What the application's own network context, which the verifier host's requests use, says carries `url`. */
const roadOf = async (app: ElectronApplication, url: string): Promise<string> => await app.evaluate(async ({ app: electron }, target) => await electron.resolveProxy(target), url)

it.skipIf(process.platform !== 'linux')('the verifier host reads a DNS-over-HTTPS server that is named by a host a resolver for every other name answers: from below Orivon by the computer\'s proxy, from above it by the name front, and the computer hears nothing of the name', async () => {
  await runPhase('verifier-gateway-by-name', async (check) => {
    const scratch = mkdtempSync(join(tmpdir(), 'orivon-gateway-by-name-'))
    const tls = selfSigned(scratch, [GATEWAY_HOST])
    const proxy = await startLoggingProxy()
    const resolver = await withDeclaredTree(web2ResolverFiles({ title: RESOLVER, namespaces: ['*'], addresses: { [GATEWAY_HOST]: '127.0.0.1' } }))
    const rig = await startRig({ resolver, below: sitePage(TITLES.below), above: sitePage(TITLES.above), named: sitePage(TITLES.named) }, {}, {}, tls)
    carryContent(proxy, rig.gateway)
    rig.dnslinks[DNSLINK_DOMAIN] = 'named'
    rig.dnslinks[DNSLINK_BELOW_DOMAIN] = 'named'
    const gatewayPort = Number(new URL(rig.gateway.url).port)
    // Until the resolver is above Orivon the gateway's name is Chromium's: the computer's proxy takes it to the fixture server, as a proxy that knows the name would.
    proxy.tunnelTo(GATEWAY_HOST, gatewayPort)
    let running: ElectronApplication | undefined
    try {
      const desktop = gnomeProxy(mkdtempSync(join(scratch, 'desktop-')), proxy.port)
      const app = await launchWithoutDesktop(async () => await launchPhase(rig, {
        names: { [RESOLVER_SITE]: 'resolver', 'below.eth': 'below', 'above.eth': 'above', 'named.eth': 'dnslink://' + DNSLINK_DOMAIN, 'namedbelow.eth': 'dnslink://' + DNSLINK_BELOW_DOMAIN },
        owners: ownedByPublisher(RESOLVER_SITE),
        args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
        env: { ...desktop.env, ...ipfsGatewayEnv(rig.gateway), ORIVON_TEST_DOH: `${GATEWAY_URL}dns-query`, ORIVON_TEST_NAME_FRONT_LOOPBACK: '1', ORIVON_TEST_NAME_FRONT_LOOPBACK_PORT: String(gatewayPort) }
      }))
      running = app
      await recordLoadFailures(app)
      await stubNativeDialogs(app)
      const chrome = findChrome(app)
      check('the mirror took the computer\'s setting', await waitFor(() => mainOutput(app).includes('system proxy: copied (gnome, manual, copied)'), 90_000))
      const gatewayRequests = (): string[] => [...rig.gateway.requests]
      const proxied = (): number => proxy.seen.filter((line) => line.includes(GATEWAY_HOST)).length
      const computers = new RegExp(`^PROXY 127\\.0\\.0\\.1:${String(proxy.port)}$`)
      const frontRoad = new RegExp(`^PROXY 127\\.0\\.0\\.1:(?!${String(proxy.port)}$)\\d+$`)
      const order = async (): Promise<string[]> => await namesUnder(await openIntegrations(app, chrome, '/type/name-resolution'), 'Every other name')

      await install(app, RESOLVER_SITE)

      // (1) Below Orivon.
      check('the resolver is listed below Orivon in its group', await waitFor(async () => JSON.stringify(await order()) === JSON.stringify([ENGINE, RESOLVER]), 30_000))
      check('the host\'s requests follow the computer\'s setting for the server\'s name', await waitFor(async () => computers.test(await roadOf(app, GATEWAY_URL)), 30_000))
      const below = await visitReporting(app, chrome, 'https://below.eth/', TITLES.below, 60_000)
      check(`a .eth page loads (${JSON.stringify(below)})`, below.result === 'page')
      // A page's blocks come by the reader, which dials the names its declaration lists and no name of this spec's: nothing yet has asked for the server's name, so the proxy has heard none.
      const proxiedBefore = proxied()
      const requestsBelow = gatewayRequests().length
      const namedBelow = await visitReporting(app, chrome, 'https://namedbelow.eth/', TITLES.named, 60_000)
      report('below Orivon', { namedBelow, road: await roadOf(app, GATEWAY_URL), seen: proxy.seen.slice(-12) })
      check(`a .eth page named by a DNSLink loads: its record is read through the DNS-over-HTTPS server at the name the computer's proxy carried (${JSON.stringify(namedBelow)})`, namedBelow.result === 'page')
      check('the DNS-over-HTTPS server was asked by that name', gatewayRequests().slice(requestsBelow).some((line) => line.startsWith('/dns-query')))
      check(`the computer's proxy was asked for the server's name (${String(proxied() - proxiedBefore)} times)`, proxied() > proxiedBefore)
      check('the name front was never asked about the server: it is Chromium\'s name', (await outcomesOf(app, GATEWAY_HOST)).length === 0)

      // (2) Above Orivon.
      const listing = await openIntegrations(app, chrome, '/type/name-resolution')
      await group(listing).locator('.irow', { hasText: RESOLVER }).locator('.drag-grip').focus()
      await listing.keyboard.press('Alt+ArrowUp')
      await sheet(listing).waitFor({ state: 'visible' })
      await sheet(listing).getByRole('button', { name: 'Move above the built-in engine' }).click()
      check('the resolver moves above Orivon after the confirmation', await waitFor(async () => JSON.stringify(await order()) === JSON.stringify([RESOLVER, ENGINE]), 30_000))
      check('the host\'s requests now go to the name front for the server\'s name', await waitFor(async () => frontRoad.test(await roadOf(app, GATEWAY_URL)), 30_000))
      const proxiedAbove = proxied()
      const requestsAbove = gatewayRequests().length
      const above = await visitReporting(app, chrome, 'https://above.eth/', TITLES.above, 60_000)
      check(`a .eth page loads (${JSON.stringify(above)})`, above.result === 'page')
      check('the gateway served that page\'s root', gatewayRequests().slice(requestsAbove).some((line) => line.includes(rig.gateway.roots['above']!)))

      const requestsNamed = gatewayRequests().length
      const named = await visitReporting(app, chrome, 'https://named.eth/', TITLES.named, 60_000)
      report('above Orivon', { named, road: await roadOf(app, GATEWAY_URL), outcomes: await reasonsOf(app, GATEWAY_HOST) })
      check(`a .eth page named by a DNSLink loads: its record is read through the DNS-over-HTTPS server at the name the name front reached (${JSON.stringify(named)})`, named.result === 'page')
      check('the DNS-over-HTTPS server was asked by that name', gatewayRequests().slice(requestsNamed).some((line) => line.startsWith('/dns-query')))
      check('the verifier host answered the front the address the resolver gave', (await outcomesOf(app, GATEWAY_HOST)).at(-1) === 'address')
      check(`the computer's proxy heard nothing of the server's name (${String(proxied() - proxiedAbove)} times)`, proxied() === proxiedAbove)

      expect(await noNativeDialogs(app)).toEqual([])
      await closeElectronApp(app, APP_CLOSE_RACE_MS)
      running = undefined
    } finally {
      if (running !== undefined) await closeElectronApp(running).catch(() => {})
      await rig.close()
      await proxy.close()
      rmSync(scratch, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
