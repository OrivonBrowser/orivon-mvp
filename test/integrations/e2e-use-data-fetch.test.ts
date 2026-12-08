// What a page gets from the fetch group of DATA_GATHERING_0_1 through orivon.use, from a real page in the real shell: the bytes of one file of
// the content a record names, read through the person's own rows for the record's type and checked against the record, with the identity the
// page supplied and nothing that names the source. An Arweave record is read by the source the person installed (a page, test/apps/integrations/
// arw-like-source/), an IPFS record by the node Orivon runs, a mutable address and the web are refused, a source that says it loaded other
// content is refused, and a record the person's own site loaded is read again in the page's space rather than found warm.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-data-fetch.test.ts
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { GATEWAYS_ROW_ID } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { encodeLoadOrder } from '../../src/protocols/resolution/load-order.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { openIntegrations } from '../support/integrations-page-support.js'
import { FRESH_LOAD_ORDER, loadRowMode, setLoadRowMode } from '../support/load-order-support.js'
import { activeTabId } from '../support/web3site-data-support.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { startArwStore } from '../support/arw-store-fixture.js'
import { devGrant, grantRequest, manifestOf } from '../support/web3sites-kept-support.js'
import { launchPhase, ownedByPublisher, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { arwSourceSiteFiles } from '../apps/integrations/arw-like-source/site.mjs'
import { seam } from './channel-support.js'
import { closeSiteInfo, openSiteInfo, readUses } from './use-support.js'
import { openSite, runCode, textOf } from './code-support.js'
import type { AppServer, StepOutcome } from './code-support.js'

const CODE = 'DATA_GATHERING_0_1'
const SOURCE_SITE = 'arwsource.eth'
const SOURCE_ORIGIN = `https://${SOURCE_SITE}`
const SOURCE = integrationPrincipal(SOURCE_ORIGIN, 'arw-source') ?? ''
const LOADED_SITE = 'arwloaded.eth'
const LOADED_ID = 'C'.repeat(43)
const LIAR_ID = 'D'.repeat(43)
const KEY = /^[A-Za-z0-9_-]{43}$/
const NOTE = 'a note read from IPFS'
const enc = (text: string): Uint8Array => new TextEncoder().encode(text)
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 900_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/**
 * The person's yes to the public gateways, written into a fresh profile before its first start: the source site's files are on the rig's gateway alone, and a build with a stand-in node reads the person's
 * rows as they are, where the gateways row asks first. The node stays the first row, so the fetches of an IPFS record still reach it.
 */
const gatewaysOn = async (dir: string): Promise<void> => {
  const file = join(dir, 'settings.json')
  const settings = JSON.parse(await readFile(file, 'utf8')) as { values: Record<string, unknown> }
  settings.values['web3.loadOrder'] = encodeLoadOrder(FRESH_LOAD_ORDER.map((row) => row.id === GATEWAYS_ROW_ID ? { ...row, mode: 'on' as const } : row))
  await writeFile(file, JSON.stringify(settings))
}

const value = (step: StepOutcome | undefined): Record<string, unknown> => {
  if (step === undefined || !step.ok) throw new Error(`the step failed: ${JSON.stringify(step)}`)
  return step.value as Record<string, unknown>
}

it('[app:data-gathering-fetch-from-page] a page fetches the file of a record by its address through the sources the person ordered, is told the identity it supplied and no source, and is refused a mutable address, the web and a source that lies', async () => {
  await runPhase('data-fetch', async (check) => {
    const store = await startArwStore({
      [LOADED_ID]: { '/index.html': enc('<!doctype html><meta charset="utf-8"><title>loaded</title><body>loaded</body>'), '/doc.txt': enc('the document'), '/readme': enc('a file with no extension') },
      [LIAR_ID]: { '/doc.txt': enc('never served') }
    })
    const node = await startFixtureGateway({ docs: { 'note.txt': NOTE, 'deep/inner.txt': 'a file in a folder' } }, { features: 'add,pin' })
    const rig = await startRig({ v1: await withDeclaredTree(arwSourceSiteFiles({ store: `http://127.0.0.1:${String(store.port)}` })) }, {})
    let page: AppServer | undefined
    try {
      // The stand-in node is named from the first start: the IPFS package's node rows start Off in a run that has no node (launch-env.mjs `defaultRowsOff`), only when the start adds its packet, and a profile carries them Off into every later start.
      const nodeEnv = { ORIVON_TEST_IPFS_NODE: node.url, ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500' }
      let app = await launchPhase(rig, { names: { [SOURCE_SITE]: 'v1' }, owners: ownedByPublisher(SOURCE_SITE), env: nodeEnv, seed: gatewaysOn })
      await devGrant(app, grantRequest(SOURCE_ORIGIN, manifestOf('app.orivon.integrations.arw', 'Arweave source site')))
      const installed = await seam<{ outcome: string }>(app, 'install', `${SOURCE_ORIGIN}/`, ['arw-liar', 'arw-source'])
      if (installed.outcome !== 'installed') throw new Error(`the two sources were not installed: ${JSON.stringify(installed)}`)
      const profile = profileOf(app)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      app = await launchPhase(rig, {
        names: { [SOURCE_SITE]: 'v1', [LOADED_SITE]: { 'content.arw': `ar://${LOADED_ID}` } },
        owners: ownedByPublisher(SOURCE_SITE),
        reuse: profile,
        env: nodeEnv
      })
      const liar = integrationPrincipal(SOURCE_ORIGIN, 'arw-liar') ?? ''
      const started = [await seam<{ ok: boolean }>(app, 'start', liar), await seam<{ ok: boolean }>(app, 'start', SOURCE)]
      if (!started.every((one) => one.ok)) throw new Error(`a host did not start: ${JSON.stringify(started)}`)

      const chrome = findChrome(app)
      // The person's own site loads the record first, so its mount and its reads are warm for any lookup that shares its space.
      await clickAddressBarRetrying(chrome, LOADED_SITE)
      const loaded = await waitForTab(chrome, { title: 'loaded' }, 120_000)
      check(`the person's site loads the record from the installed source (${JSON.stringify(loaded.info)})`, loaded.ok)
      const siteKeys = new Set(store.reads.filter((read) => read.id === LOADED_ID).map((read) => read.key))
      check(`and files its reads under one key (${[...siteKeys].join()})`, siteKeys.size === 1)

      const opened = await openSite(app, chrome, 'data-fetch', [{ code: CODE, groups: ['fetch'] }])
      page = opened.site
      const run = await runCode(opened.site, opened.view, CODE, [
        { fn: 'fetch', args: ['arw', LOADED_ID, '/doc.txt'] },
        { fn: 'fetch', args: ['arw', LOADED_ID, '/readme'] },
        { fn: 'fetch', args: ['arw', LOADED_ID, '/index.html'] },
        { fn: 'fetch', args: ['arw', LOADED_ID, '/doc.txt', 5] },
        { fn: 'fetch', args: ['arw', LOADED_ID, '/absent.txt'] },
        { fn: 'fetch', args: ['arw', LOADED_ID, '/../doc.txt'] },
        { fn: 'fetch', args: ['https', 'https://example.com/'] },
        { fn: 'fetch', args: ['ipfs', `/ipns/${node.roots['docs'] as string}`] },
        { fn: 'fetch', args: ['ipfs', 'docs.example.com'] },
        { fn: 'fetch', args: ['bzz', `${'ab'.repeat(20)}/${'cd'.repeat(32)}`] },
        { fn: 'fetch', args: ['arw', 'not a transaction id'] }
      ])
      check(`the page holds the fetch function and not the gather group (${JSON.stringify(run.functions)})`, run.functions?.join() === 'fetch')
      const [doc, readme, index, limited, absent, leaving, web, ipns, dnslink, feed, malformed] = run.steps
      check('an Arweave record is read from the installed source: the bytes, and the identity the page supplied', textOf(value(doc)['bytes']) === 'the document' && value(doc)['identity'] === `arw:${LOADED_ID}`)
      check(`and the answer holds the bytes and the identity and nothing that names a source (${Object.keys(value(doc)).join()})`, Object.keys(value(doc)).sort().join() === 'bytes,identity')
      check(`a file with no extension carries the type the source gave it (${JSON.stringify(value(readme)['contentType'])})`, textOf(value(readme)['bytes']) === 'a file with no extension' && value(readme)['contentType'] === 'text/html; charset=utf-8')
      check('a file past the limit the page named is refused as over the limit', limited?.ok === false && limited.code === 'limit')
      check(`a path the content does not have, and one that leaves it, are refused (${JSON.stringify([absent, leaving])})`, absent?.ok === false && absent.code === 'unavailable' && leaving?.ok === false && leaving.code === 'invalid')
      check(`the web, an IPNS name, a DNSLink domain, a Swarm feed and text that is no id are refused as invalid (${JSON.stringify([web, ipns, dnslink, feed, malformed])})`,
        [web, ipns, dnslink, feed, malformed].every((step) => step?.ok === false && step.code === 'invalid'))

      const pageReads = store.reads.filter((read) => read.id === LOADED_ID && !siteKeys.has(read.key))
      const pageKeys = new Set(pageReads.map((read) => read.key))
      const [pageKey = ''] = pageKeys
      check(`a record the person's site loaded is read again in the page's own space: ${String(pageReads.length)} reads under one key that is not the site's`, pageReads.length > 0 && pageKeys.size === 1 && KEY.test(pageKey) && !siteKeys.has(pageKey))
      check(`the page's key is salted for this profile, not the plain hash of its origin, and no path the store was sent names the page (${pageKey})`,
        pageKey !== createHash('sha256').update(opened.site.origin).digest('base64url') && store.reads.every((read) => !read.path.includes(opened.site.origin)))
      check('the index the site had read is read again for the page, never taken from the site\'s mount', pageReads.some((read) => read.path === '/index.html' && read.key === pageKey))
      check('a mutable address is looked up nowhere: no request reached the node or the gateways for it', !node.requests.some((request) => request.includes('/ipns/')) && !rig.gateway.requests.some((request) => request.includes('dns-query') && request.includes('example.com')))

      const popup = await openSiteInfo(app, chrome)
      await popup.click('#uses-summary')
      await popup.waitForSelector('#uses-list .use-row')
      const uses = await readUses(popup)
      await closeSiteInfo(app, popup)
      const fetchUse = uses.find((use) => use.code === CODE && use.group === 'fetch')
      check(`the Uses page lists the fetch group of the code, on (${JSON.stringify(fetchUse)})`, fetchUse?.on === true)
      check(`and says which installed source answered the site's fetches (${String(fetchUse?.provider)})`, fetchUse?.provider.includes('last answered by') === true && fetchUse.provider.includes('Arweave'))

      const ipfs = await runCode(opened.site, opened.view, CODE, [
        { fn: 'fetch', args: ['ipfs', node.roots['docs'] as string, 'note.txt'] },
        { fn: 'fetch', args: ['ipfs', node.roots['docs'] as string, '/deep/inner.txt'] }
      ])
      check('an IPFS record is read from the node, every block checked, with its content id as the identity', textOf(value(ipfs.steps[0])['bytes']) === NOTE && value(ipfs.steps[0])['identity'] === `cid:${node.roots['docs'] as string}`)
      check('and a file in a folder is read by its path', textOf(value(ipfs.steps[1])['bytes']) === 'a file in a folder')
      check('no public gateway is asked for the content', !rig.gateway.requests.some((request) => request.includes(node.roots['docs'] as string)))

      // The person turns the honest source Off in Loading; the liar, still On and first, is the only row left to ask.
      const pageTab = await activeTabId(chrome)
      const loading = await openIntegrations(app, chrome, '/loading')
      const loadingTab = await activeTabId(chrome)
      await setLoadRowMode(loading, `${SOURCE_ORIGIN}#arw-source`, 'off')
      check('the honest source is Off in Loading', await waitFor(async () => (await loadRowMode(loading, `${SOURCE_ORIGIN}#arw-source`)) === 'off'))
      await chrome.evaluate((id: string) => { (window as unknown as { orivonShell: { closeTab: (id: string) => void } }).orivonShell.closeTab(id) }, loadingTab)
      check('the page\'s own tab is in front again', await waitFor(async () => (await activeTabId(chrome)) === pageTab))
      const lied = await runCode(opened.site, opened.view, CODE, [{ fn: 'fetch', args: ['arw', LIAR_ID, '/doc.txt'] }])
      const liarReads = store.reads.filter((read) => read.id === LIAR_ID)
      check(`the source that says it loaded other content was asked, and serves nothing (${JSON.stringify([lied.steps, liarReads.map((read) => read.path)])})`,
        lied.steps[0]?.ok === false && lied.steps[0].code === 'unavailable' && liarReads.some((read) => read.path === '/.mounted') && liarReads.every((read) => read.path === '/.mounted'))
    } finally {
      await page?.close()
      await rig.close()
      await node.close()
      await store.close()
    }
  })
}, TEST_TIMEOUT_MS)
