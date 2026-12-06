// A name resolver installed while the browser runs may list the web hosts that serve its names (`gateways`), and an address under one opens as the
// name only while the resolver's row is on and the person accepted the gateways: the install's grant `name-gateways`. The fixture resolver lists
// `names.gateway.test` for `.fixturens`, so `site.names.gateway.test` stands for `site.fixturens`. The proof is a gateway address typed into a tab and
// followed as a link from a page (the web-request path), in four states of the same installed resolver: its grant off, on, its row off with the grant on, and
// its row on again. Only the third and the first leave the address as written, and the host itself, which names no name, never opens as one.
//
// The install question draws the grant's row, required, so the resolver arrives with it on; this spec writes the grant item through the test seam
// (`setGrantItem`, as a switch would) and starts by turning it off, to measure each state of the same installed resolver.
// The browser opens a gateway address as a name only for a name it can load now; the fixture names are listed in the verifier's test fixtures so that
// check holds without a light client, and the page itself is the one the resolver names. Nothing leaves the machine.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/web3/e2e-name-gateway-declared.test.ts
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, activeTabInfo, delay, findChrome, tabViews, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { fixturensResolverFiles } from '../apps/integrations/fixturens-resolver/site.mjs'
import { installResolver, ORIGIN } from '../integrations/resolver-install-support.js'
import { launchPhase, ownedByPublisher, startRig } from './app-update-support.js'
import { withDeclaredTree } from './first-visit-support.js'

const SITE = 'fixturens-resolver.eth'
const NAME = 'site.fixturens'
const GATEWAY_HOST = 'names.gateway.test'
const GATEWAY_ADDRESS = `site.${GATEWAY_HOST}`
const PAGE_TITLE = 'declared gateway fixture'
const PAGE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${PAGE_TITLE}</title><body>opened as a name from a declared gateway</body>` }
const ROW = `${ORIGIN}#fixturens`
const GRANT = 'name-gateways'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + DEFAULT_ACTION_TIMEOUT_MS * 30 + APP_CLOSE_RACE_MS + 300_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The content identifier the fixture gateway gives `PAGE`: the same for the same files, so the resolver's table can name it before the rig that serves both exists. */
async function pageIdentifier (): Promise<string> {
  const probe = await startFixtureGateway({ page: PAGE }, {})
  try {
    return probe.roots['page']!
  } finally {
    await probe.close()
  }
}

/** Writes the grant item the way the install question's answer does; the seam says whether the row had a record to write it to. */
async function setGateways (app: ElectronApplication, on: boolean): Promise<boolean> {
  return await app.evaluate((_, args) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { setGrantItem: (id: string, item: { id: string, risk: number, optional: boolean, on: boolean }) => boolean } }).__orivonDevIntegrations
    return hook?.setGrantItem(args.row, { id: args.grant, risk: 6, optional: true, on: args.on }) === true
  }, { row: ROW, grant: GRANT, on })
}

/** Switches the resolver's row as the person's own switch does. */
async function switchRow (app: ElectronApplication, on: boolean): Promise<boolean> {
  return await app.evaluate((_, args) => {
    const hook = (globalThis as unknown as { __orivonDevIntegrations?: { switchOn: (id: string, key: string) => boolean, switchOff: (id: string, key: string) => boolean } }).__orivonDevIntegrations
    if (hook === undefined) return false
    return args.on ? hook.switchOn(args.row, '.fixturens') : hook.switchOff(args.row, '.fixturens')
  }, { row: ROW, on })
}

/** Types `address` into a tab of its own and answers whether it opened as the name (the page the resolver names) or stayed as written, once the load settled either way. */
async function typed (chrome: Page, address: string, mapped: boolean): Promise<{ ok: boolean, info: unknown }> {
  await chrome.click('#new-tab')
  await clickAddressBarRetrying(chrome, address)
  return mapped ? await waitForTab(chrome, { title: PAGE_TITLE }) : await stayed(chrome, address)
}

/** Whether the active tab still shows `address` as written, and not the page of the name, after the load had every chance to be redirected. */
async function stayed (chrome: Page, address: string): Promise<{ ok: boolean, info: unknown }> {
  await delay(ABSENCE_SETTLE_MS)
  const info = await activeTabInfo(chrome)
  return { ok: info.title !== PAGE_TITLE && (info.address ?? '').includes(address), info }
}

it('opens an address under a gateway a resolver declared as the name, only while its row is on and the person accepted the gateways', async () => {
  await runPhase('name-gateway-declared', async (check) => {
    const cid = await pageIdentifier()
    const resolver = await withDeclaredTree(fixturensResolverFiles({
      title: 'Declared gateway names',
      gateways: [{ host: GATEWAY_HOST, namespace: '.fixturens' }],
      names: { [NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${cid}` } } }
    }))
    const rig = await startRig({ resolver, page: PAGE }, {})
    const links = createServer((_request, response) => {
      response.setHeader('content-type', 'text/html; charset=utf-8')
      response.end(`<!doctype html><title>links</title><a id="gateway" href="https://${GATEWAY_ADDRESS}/">through the gateway</a>`)
    })
    await new Promise<void>((resolve) => { links.listen(0, '127.0.0.1', resolve) })
    const loopback = `http://127.0.0.1:${String((links.address() as AddressInfo).port)}`
    let running: ElectronApplication | undefined
    try {
      const app = await launchPhase(rig, { names: { [SITE]: 'resolver', [NAME]: 'page' }, owners: ownedByPublisher(SITE) })
      running = app
      const chrome = findChrome(app)
      const added = await installResolver(app)
      check(`the resolver is added (${added})`, added === 'installed')

      // 1. The grant off, whatever the install wrote: the gateway is in force nowhere.
      check('the resolver\'s record took the grant item off', await setGateways(app, false))
      const offBefore = await typed(chrome, GATEWAY_ADDRESS, false)
      check(`with the grant off the gateway address stays as written (${JSON.stringify(offBefore.info)})`, offBefore.ok)

      // 2. The grant on: a typed address opens as the name, and so does a link followed from a page.
      check('the grant item went on', await setGateways(app, true))
      const on = await typed(chrome, GATEWAY_ADDRESS, true)
      check(`with the grant on a typed gateway address opens as the name (${JSON.stringify(on.info)})`, on.ok)
      check('the view is at the name\'s own address', tabViews(app, chrome).some((view: Page) => view.url() === `https://${NAME}/`))
      await chrome.click('#new-tab')
      await clickAddressBarRetrying(chrome, `${loopback}/links`)
      expect((await waitForTab(chrome, { title: 'links' })).ok).toBe(true)
      const page = tabViews(app, chrome).find((view: Page) => view.url() === `${loopback}/links`)
      if (page === undefined) throw new Error('the links page has no view')
      await page.click('#gateway').catch((error: unknown) => { if (!/closed/.test(String(error))) throw error })
      const followed = await waitForTab(chrome, { title: PAGE_TITLE })
      check(`a link to a gateway address opens as the name in the same tab (${JSON.stringify(followed.info)})`, followed.ok)
      const host = await typed(chrome, GATEWAY_HOST, false)
      check(`the gateway's own host names no name and stays as written (${JSON.stringify(host.info)})`, host.ok)

      // 3. The row off with the grant still on: nothing is in force.
      check('the row switched off', await switchRow(app, false))
      const rowOff = await typed(chrome, GATEWAY_ADDRESS, false)
      check(`with the row off the gateway address stays as written (${JSON.stringify(rowOff.info)})`, rowOff.ok)

      // 4. The row on again: the table follows with no restart.
      check('the row switched on', await switchRow(app, true))
      const again = await typed(chrome, GATEWAY_ADDRESS, true)
      check(`with the row on again the gateway address opens as the name (${JSON.stringify(again.info)})`, again.ok)

      // 5. The grant off again: the table follows.
      check('the grant item went off', await setGateways(app, false))
      const offAfter = await typed(chrome, GATEWAY_ADDRESS, false)
      check(`with the grant off again the gateway address stays as written (${JSON.stringify(offAfter.info)})`, offAfter.ok)
    } finally {
      links.closeAllConnections()
      await new Promise<void>((resolve) => { links.close(() => { resolve() }) })
      if (running !== undefined) await closeElectronApp(running)
      await rig.close()
    }
  })
}, TEST_TIMEOUT_MS)
