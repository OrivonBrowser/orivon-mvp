// A protocol that lists a record type in `readsEndpoints` reads the server another integration brought for it, in the real shell.
// The site of test/apps/integrations/endpoint-row-site/ brings a server for the records of IPFS (a fixture server on loopback, over TLS), the site of test/apps/integrations/fixture-protocol/
// is the protocol that reads it, and a name installed from a resolver site holds an `ipfs` record. Opening that name makes the protocol's page read the server through the row's `endpoint.fetch`
// three times, and show what each read came to:
//   - a path of the server is read: the fixture server is asked for it, and the page shows the answer;
//   - an address of another origin is refused, and the second fixture server (which a read could be sent to) is asked nothing;
//   - a path the server answers with a redirect to that second server is refused, and the second server is asked nothing;
//   - with the integration that brought the server switched off, a name is not loaded through its row and the server is asked nothing.
// That each read is the declaring integration's own request, counted to it and sent on the route of the call, is pinned by the unit tests of `row-endpoint-install.test.ts`: a server sees
// no principal. The built-in IPFS rows are off here: this spec is not about them.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-protocol-reads-endpoint-rows.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { ENDPOINT_INTEGRATION_ID, endpointRowSiteFiles } from '../apps/integrations/endpoint-row-site/site.mjs'
import { FIXTURE_ENDPOINT_ROW, fixtureProtocolSiteFiles } from '../apps/integrations/fixture-protocol/site.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { savedLoadOrder, setLoadRowMode } from '../support/load-order-support.js'
import { prepareWindow } from '../support/qa-visual.js'
import { answerQuestion, noNativeDialogs, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { selfSigned } from '../support/self-signed.js'
import { ABSENCE_SETTLE_MS, findChrome, tabViews, waitFor } from '../support/smoke-helpers.mjs'
import { launchPhase, startRig } from '../web3/app-update-support.js'
import type { Rig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { outcomes, startInstall } from './install-seam-support.js'
import { NAME_A, ORIGIN_A, SITE_A } from './protocol-support.js'
import { readPage } from './protocol-serving-support.js'
import type { ShownPage } from './protocol-serving-support.js'
import { request } from './web3-protocol-support.js'

const RESOLVER_SITE = 'fixturens-resolver.eth'
const RESOLVER_ORIGIN = `https://${RESOLVER_SITE}`
const ENDPOINT_SITE = 'fixendpoint.eth'
const ENDPOINT_ORIGIN = `https://${ENDPOINT_SITE}`
const NAMESPACE = 'fixturens'
const SERVED = `served.${NAMESPACE}`
const SWITCHED_OFF = `off.${NAMESPACE}`
const IPFS_VALUE = 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SERVED_TEXT = 'served by the fixture server'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 60 + APP_CLOSE_RACE_MS * 2 + 400_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface FixtureServer {
  readonly url: string
  /** The path of every request it was asked, in order. */
  readonly requests: string[]
  readonly close: () => Promise<void>
}

/** A TLS server on loopback that records the path of each request and answers as `answer` says. */
async function startServer (tls: { readonly cert: string, readonly key: string }, answer: (path: string) => { status: number, headers?: Record<string, string>, body?: string }): Promise<FixtureServer> {
  const requests: string[] = []
  const server: Server = createServer({ cert: tls.cert, key: tls.key }, (incoming, outgoing) => {
    const path = incoming.url ?? ''
    requests.push(path)
    const reply = answer(path)
    outgoing.writeHead(reply.status, { 'content-type': 'text/plain', ...reply.headers })
    outgoing.end(reply.body ?? '')
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { url: `https://127.0.0.1:${String((server.address() as AddressInfo).port)}`, requests, close: async () => await new Promise<void>((resolve) => { server.close(() => { resolve() }); server.closeAllConnections() }) }
}

/** The tab at `prefix` whose page text says `wanted`, once one does. */
async function pageSaying (app: ElectronApplication, chrome: Page, prefix: string, wanted: string, timeoutMs = 60_000): Promise<ShownPage | undefined> {
  let found: ShownPage | undefined
  await waitFor(async () => {
    for (const view of tabViews(app, chrome) as Page[]) {
      if (!view.url().startsWith(prefix)) continue
      const page = await readPage(view).catch(() => undefined)
      if (page?.text.includes(wanted) === true) { found = page; return true }
    }
    return false
  }, timeoutMs)
  return found
}

/** What the tab at `prefix` shows once its load has ended and has stayed so. */
async function settledPage (app: ElectronApplication, chrome: Page, prefix: string): Promise<ShownPage | undefined> {
  if (!await waitFor(() => (tabViews(app, chrome) as Page[]).some((view) => view.url().startsWith(prefix)), 60_000)) return undefined
  const view = (tabViews(app, chrome) as Page[]).find((candidate) => candidate.url().startsWith(prefix)) as Page
  await view.waitForLoadState('load')
  await chrome.waitForTimeout(ABSENCE_SETTLE_MS)
  return await readPage(view)
}

/** Adds the integration the site at `origin` offers, answering its question, and waits for the install to end. */
async function addFrom (app: ElectronApplication, origin: string): Promise<string | undefined> {
  const before = (await outcomes(app)).length
  await startInstall(app, origin)
  const asking = await waitQuestion(app, 90_000)
  await asking.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  await waitFor(async () => (await outcomes(app)).length === before + 1, 90_000)
  return (await outcomes(app))[before]?.outcome
}

it('[app:protocol-reads-the-servers-other-integrations-name] a protocol that reads servers is given the server another integration brought: it reaches that server alone, a read of another origin and a redirect off it are refused, and the row of an integration that is off reads nothing', async () => {
  await runPhase('protocol-reads-endpoint-rows', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-endpoint-rows-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const other = await startServer(tls, () => ({ status: 200, body: 'the other origin' }))
    const server = await startServer(tls, (path) => path === '/data'
      ? { status: 200, body: SERVED_TEXT }
      : path === '/moved' ? { status: 302, headers: { location: `${other.url}/other` } } : { status: 404 })
    const protocol = await withDeclaredTree(fixtureProtocolSiteFiles({
      appId: 'fixture.a.example', protocolId: 'fix', protocolName: NAME_A, loadRows: [FIXTURE_ENDPOINT_ROW], rowIdentity: 'ipfs', readsEndpoints: ['ipfs'], endpointProbe: { otherOrigin: other.url }
    }))
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      names: Object.fromEntries([SERVED, SWITCHED_OFF].map((name) => [name, { records: [{ type: 'ipfs', value: IPFS_VALUE }] }]))
    }))
    const endpoint = await withDeclaredTree(endpointRowSiteFiles({ endpoint: server.url }))
    const rig: Rig = await startRig({ a: protocol, resolver, endpoint }, {})
    try {
      const app = await launchPhase(rig, {
        names: { [SITE_A]: 'a', [RESOLVER_SITE]: 'resolver', [ENDPOINT_SITE]: 'endpoint' },
        args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
        env: { ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' }
      })
      await prepareWindow(app)
      await stubNativeDialogs(app)
      const chrome = findChrome(app) as Page
      const go = async (name: string): Promise<void> => { await clickAddressBarRetrying(chrome, `https://${name}/`) }

      // ---- 1. the integrations are added, and the built-in IPFS rows, which are not what this spec is about, are off ----
      check('the name resolver is added', await addFrom(app, RESOLVER_ORIGIN) === 'installed')
      check('the integration that brings the server is added', await addFrom(app, ENDPOINT_ORIGIN) === 'installed')
      check('the protocol that reads servers is added', await addFrom(app, ORIGIN_A) === 'installed')
      const loading = await openIntegrations(app, chrome, '/loading')
      await loading.waitForSelector('.load-order .lo-row')
      await setLoadRowMode(loading, 'ipfs-node', 'off')
      await setLoadRowMode(loading, 'ipfs-gateways', 'off')
      check('the built-in IPFS rows are off', await waitFor(async () => { const saved = await savedLoadOrder(app); return saved?.includes('ipfs-node:off') === true && saved.includes('ipfs-gateways:off') }, 15_000))
      check('the server was asked for nothing before a name needed it', server.requests.length === 0 && other.requests.length === 0, JSON.stringify([server.requests, other.requests]))

      // ---- 2. a name whose record the server's row serves: the three reads of the page ----
      await go(SERVED)
      const shown = await pageSaying(app, chrome, `https://${SERVED}/`, 'served=')
      const text = shown?.text ?? ''
      check(`a path of the server is read, and the page shows what it answered (${JSON.stringify(text)})`, text.includes(`served=ok:${SERVED_TEXT}`))
      check(`an address of another origin is refused (${JSON.stringify(text)})`, text.includes('other=refused:denied'))
      check(`a path the server answers with a redirect is refused (${JSON.stringify(text)})`, text.includes('moved=refused:denied'))
      check(`the server was asked for the two paths of its own and nothing else (${JSON.stringify(server.requests)})`, server.requests.join() === '/data,/moved')
      check(`the other origin, which an address and a redirect named, was asked nothing (${JSON.stringify(other.requests)})`, other.requests.length === 0)

      // ---- 3. the integration that brought the server switched off: its row is not read and the server is asked nothing ----
      const asked = server.requests.length
      const state = JSON.stringify(await request(await openIntegrations(app, chrome), { type: 'setState', id: `${ENDPOINT_ORIGIN}#${ENDPOINT_INTEGRATION_ID}`, key: 'ipfs', state: 'off' }))
      check(`the integration is switched off (${state})`, state === '{"ok":true}')
      await go(SWITCHED_OFF)
      const stopped = await settledPage(app, chrome, `https://${SWITCHED_OFF}/`)
      check(`a name is not loaded through its row (${JSON.stringify(stopped)})`, stopped !== undefined && !stopped.text.includes('served='))
      check(`the server is asked nothing (${JSON.stringify(server.requests)})`, server.requests.length === asked && other.requests.length === 0)
      check('no native message box was opened', (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await rig.close()
      await server.close()
      await other.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
