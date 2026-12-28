// A journey across the types a site can bring. One site (test/apps/integrations/journey-site/) declares a network node, a data source, a Web3
// Score provider and a name resolver, three of them pages. Four launches on one profile:
//   1. the site's popover lists what it brings and one question adds all four, after the browser has started each page and run its tests;
//   2. on the next start, a name under the resolver's namespace opens, a page the provider rates shows its level, a name
//      whose only record is an Arweave transaction loads through the source, a second site's call is answered by the node, the status chip shows
//      while the node holds a call, the site info lists the use, Health has no card for any of the four, and the three hosts of one site read
//      nothing of one another's storage and each has a process, a session and a net surface of its own;
//   3. a private window lists the provider the person allowed there and none of the others, and writes nothing to the profile;
//   4. removing the four leaves no row, grant, pinned file, host behind.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integrations-journey.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { hostPartition } from '../../src/main/integration-host/host-partition.js'
import { SHARED_HOST_URL } from '../../src/main/integration-host/shared-wire.js'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { openIntegrations } from '../support/integrations-page-support.js'
import { startArwStore } from '../support/arw-store-fixture.js'
import { visit } from '../support/qa-helpers.js'
import { launchPhase, profileOf, startRig } from '../web3/app-update-support.js'
import { withDeclaredTree } from '../web3/first-visit-support.js'
import { readScore } from '../web3/score-provider-support.js'
import { NODE_ADDRESSES } from '../apps/integrations/node-pages/eth-site.mjs'
import { JOURNEY_NODE_CODE, journeySiteFiles } from '../apps/integrations/journey-site/site.mjs'
import { openSite, runCode } from './code-support.js'
import { bundleDirectory, outcome, rowIds, seam, siteGrants, startInstall } from './install-seam-support.js'
import { chipGone, chipShows, identifierOf, loadedFromText, namesOfType, PROVIDER_NAME, providerTree, request } from './journey-support.js'
import { closeSiteInfo, openSiteInfo, readUses } from './use-support.js'

const IDS = ['names', 'node', 'score', 'source'] as const
const SECOND_NAME = 'second.eth'
const ARW_NAME = 'journeyarw.eth'
const FIXTURE_NAME = 'site.fixturens'
const STORE_ID = 'J'.repeat(43)
const CHIP_WORDS = 'Asking your Ethereum node...'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 8 + DEFAULT_ACTION_TIMEOUT_MS * 80 + APP_CLOSE_RACE_MS * 8 + 600_000

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`
const enc = (text: string): Uint8Array => new TextEncoder().encode(text)

interface Hook {
  readonly removals: Array<{ ok: boolean, reason?: string, bundleReleased?: boolean }>
}

async function removals (app: ElectronApplication): Promise<Hook['removals']> {
  return await app.evaluate(() => [...(globalThis as unknown as { __orivonDevIntegrationInstall: Hook }).__orivonDevIntegrationInstall.removals])
}

async function startRemoval (app: ElectronApplication, id: string): Promise<void> {
  await app.evaluate((_, removed) => {
    (globalThis as unknown as { __orivonDevIntegrationInstall: { remove: (id: string) => void } }).__orivonDevIntegrationInstall.remove(removed as string)
  }, id)
}

const filesOf = (folder: string): Record<string, string> =>
  Object.fromEntries(['installed.json', 'grants.json', 'builtins.json'].map((name) => [name, existsSync(join(folder, 'integrations', name)) ? readFileSync(join(folder, 'integrations', name), 'utf8') : '']))

it('one site brings a node, a source, a score provider and a name resolver; they are added in one question, used from other sites, kept out of a private window unless allowed, and removed without a trace', async () => {
  await runPhase('integrations-journey', async (check) => {
    const target = { 'index.html': page('journey name target') }
    const second = { 'index.html': page('journey second page') }
    const store = await startArwStore({ [STORE_ID]: { '/index.html': enc(page('journey stored page')) } })
    const targetId = await identifierOf(target)
    const secondId = await identifierOf(second)
    const provider = await providerTree(`cid:${secondId}`, 3, SECOND_NAME)
    const providerId = await identifierOf(provider)
    const journey = await withDeclaredTree(journeySiteFiles({
      store: `http://127.0.0.1:${String(store.port)}`,
      scoreAddress: `ipfs://${providerId}`,
      names: { [FIXTURE_NAME]: { ownerDefault: { type: 'ipfs', value: `ipfs://${targetId}` } } }
    }))
    const rig = await startRig({ journey, provider, second, target }, {})
    const ROOT = rig.gateway.roots['journey']!
    const ORIGIN = `https://${ROOT}.ipfs.orivon`
    const principalOf = (id: string): string => integrationPrincipal(ORIGIN, id) ?? ''
    const idOf = (id: string): string => `${ORIGIN}#${id}`
    const names = { [SECOND_NAME]: 'second', [ARW_NAME]: { 'content.arw': `ar://${STORE_ID}` } }
    try {
      check('the rig serves the provider and the page at the identifiers the site names', rig.gateway.roots['provider'] === providerId && rig.gateway.roots['second'] === secondId && rig.gateway.roots['target'] === targetId)

      // ---- 1. the popover lists what the site brings, and one question adds all four ----
      let app = await launchPhase(rig, { names: {} })
      await stubNativeDialogs(app)
      let chrome = findChrome(app)
      const profile = profileOf(app)
      await clickAddressBarRetrying(chrome, `ipfs://${ROOT}`)
      const entered = await waitForTab(chrome, { address: `ipfs://${ROOT}/`, title: 'Journey site' }, 60_000)
      check(`the site opened (${JSON.stringify(entered.info)})`, entered.ok)
      const popup = await openSiteInfo(app, chrome)
      const summary = await popup.locator('#uses-summary').textContent()
      await popup.click('#uses-summary')
      await popup.waitForSelector('#brings-list')
      const brought = await popup.locator('#brings-list .brings-name').allTextContents()
      check(`the popover says the site brings four integrations and names each (${summary}; ${JSON.stringify(brought)})`, /^Brings 4 .* of its own$/.test(summary ?? '') && ['Journey names', 'Journey node', 'Journey score', 'Journey source'].every((name) => brought.includes(name)))
      await closeSiteInfo(app, popup)

      await startInstall(app, ORIGIN)
      const asking = await waitQuestion(app, 90_000)
      await asking.waitForSelector('.q:not(.arming)')
      const asked = await readQuestion(asking)
      check(`one question is for all four (${asked.title})`, asked.title.startsWith('Add 4 integrations from '))
      check(`it says that their tests passed before anyone was asked (${JSON.stringify(asked.facts)})`, asked.facts.some((fact) => /^Checked: \d+ tests passed$/.test(fact)))
      check('nothing is written and no host is left while it is open', rowIds(profile).length === 0 && siteGrants(profile, ORIGIN).length === 0 && (await seam<unknown[]>(app, 'hosts')).length === 0)
      await answerQuestion(app, 'Add to browser')
      const added = await outcome(app, 1)
      await delay(ABSENCE_SETTLE_MS)
      check('the name resolver adds no question about a restart: the one question was the install\'s', await questionGone(app))
      check(`all four are added (${JSON.stringify(added)})`, added.outcome === 'installed' && added.ids?.length === 4)
      check(`each is a row of the registry and holds a record (${JSON.stringify(rowIds(profile))})`, JSON.stringify(rowIds(profile)) === JSON.stringify(IDS.map(idOf)) && siteGrants(profile, ORIGIN).length === 4)
      check('the files they run from are pinned once for the site', existsSync(join(bundleDirectory(profile, ORIGIN), 'pin.json')))
      check('and no host is left from the tests, no native box was opened', (await seam<unknown[]>(app, 'hosts')).length === 0 && (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // ---- 2. the next start: the name opens, the score shows, the Arweave record loads, a call is answered ----
      app = await launchPhase(rig, { names, reuse: profile })
      await stubNativeDialogs(app)
      chrome = findChrome(app)
      const hostCall = async <T>(id: string, name: string, argument?: unknown): Promise<T> => await seam<T>(app, 'call', principalOf(id), name, argument)

      await clickAddressBarRetrying(chrome, `https://${FIXTURE_NAME}/`)
      const opened = await waitForTab(chrome, { title: 'journey name target' }, 60_000)
      check(`a name under the resolver's namespace opens from what the resolver said (${JSON.stringify(opened.info)})`, opened.ok)
      check('and it was the resolver\'s page that was asked', (await hostCall<string[]>('names', 'askedNames')).includes(FIXTURE_NAME))

      await clickAddressBarRetrying(chrome, `https://${SECOND_NAME}/`)
      const rated = await waitForTab(chrome, { title: 'journey second page' }, 60_000)
      const score = await readScore(app, '3')
      check(`the page the installed provider rates shows its level, and the label names it (${rated.ok}; ${score.level}; ${score.label})`, rated.ok && score.level === '3' && score.label.includes(`judged by ${PROVIDER_NAME}`))

      await clickAddressBarRetrying(chrome, `https://${ARW_NAME}/`)
      const stored = await waitForTab(chrome, { title: 'journey stored page' }, 90_000)
      check(`a name whose only record is an Arweave transaction loads through the installed source (${JSON.stringify(stored.info)})`, stored.ok)
      const info = await loadedFromText(app, chrome)
      check(`the site info names the source that loaded it (${info.slice(0, 300).replaceAll('\n', ' | ')})`, info.includes('Loaded from') && info.includes('Journey source'))
      check(`the store was read for the site under one key (${JSON.stringify(store.reads.map((read) => read.path))})`, store.reads.length > 0 && new Set(store.reads.map((read) => read.key)).size === 1)

      // A second site asks for the Ethereum network: the node is placed first and answers; a held call shows the chip.
      const row = readInstalledEntries(profile).find((entry) => entry.id === idOf('node'))
      const placed = await seam<{ ok: boolean }>(app, 'place', idOf('node'), row?.key ?? '', 0)
      check(`the node is placed first among the providers of its code (${JSON.stringify(placed)})`, placed.ok)
      const reader = await openSite(app, chrome, 'journey-reader', [{ code: 'ETH_NET_0_1', groups: ['read'] }])
      try {
        const answered = (await runCode(reader.site, reader.view, 'ETH_NET_0_1', [{ fn: 'getBalance', args: [NODE_ADDRESSES.known] }], { groups: ['read'] })).steps[0]
        check(`a second site's call for a balance is answered by the installed node (${JSON.stringify(answered)})`, answered?.ok === true && answered.value === '0x2a')
        // The three pages are three hosts: a process, a session and a net surface each, and no store in common.
        // Typing a name also starts what this browser carries to serve it, in its own page of Workers: none of the site's is in it.
        const running = await seam<Array<{ url: string, pid: number, storagePath: string | null }>>(app, 'hosts')
        const hosts = running.filter((host) => host.url.startsWith(`${ORIGIN}/`))
        check(`no other page of an integration runs than the browser's page of Workers (${JSON.stringify(running)})`, running.every((host) => host.url === SHARED_HOST_URL || hosts.includes(host)) && new Set(running.map((host) => host.pid)).size === running.length)
        check(`the node, the source and the resolver were started on demand, three hosts with a process and a session of their own (${JSON.stringify(hosts)})`, hosts.length === 3 && ['node.html', 'source.html', 'names.html'].every((entry) => hosts.some((host) => host.url.endsWith(`/${entry}`))) && new Set(hosts.map((host) => host.pid)).size === 3 && new Set(hosts.map((host) => host.storagePath)).size === 3 &&
          IDS.filter((id) => id !== 'score').every((id) => hosts.some((host) => host.storagePath?.endsWith((hostPartition(ORIGIN, id) ?? '').replace(/^persist:/, '')) === true)))
        const surface = async (id: string): Promise<{ keys: string[], netKeys: string[] }> => await hostCall(id, 'probeSurface')
        const [node, source, resolver] = [await surface('node'), await surface('source'), await surface('names')]
        check(`only the two that reach a network are handed net (${JSON.stringify([node, source, resolver])})`, node.keys.includes('net') && source.keys.includes('net') && !resolver.keys.includes('net') && resolver.netKeys.length === 0)
        await hostCall('node', 'probeStore', 'the node wrote this')
        await hostCall('source', 'probeStore', 'the source wrote this')
        await hostCall('names', 'probeStore', 'the resolver wrote this')
        const read = async (id: string): Promise<string | null> => await hostCall<string | null>(id, 'probeStore')
        check('each host reads what it stored and nothing of the others\': the two that reach a network read nothing the resolver stored, and the resolver nothing of theirs',
          await read('node') === 'the node wrote this' && await read('source') === 'the source wrote this' && await read('names') === 'the resolver wrote this')
        const held = runCode(reader.site, reader.view, 'ETH_NET_0_1', [{ fn: 'getBalance', args: [NODE_ADDRESSES.slow] }], { groups: ['read'] }).catch(() => undefined)
        check('while the node holds a call the status chip says whom the browser is asking', await chipShows(chrome, CHIP_WORDS))
        await chrome.click('#integration-chip button')
        check('the chip opens the site info', await waitFor(() => app.windows().some((w) => w.url().includes('/site-info/') && !w.isClosed()), 10_000))
        const uses = app.windows().find((w) => w.url().includes('/site-info/') && !w.isClosed()) as Page
        await uses.waitForSelector('#uses-list .use-row')
        const rows = await readUses(uses)
        check(`its Uses page lists the use of the Ethereum network (${JSON.stringify(rows.map((each) => `${each.code} ${each.group}`))})`, rows.some((each) => each.code === 'ETH_NET_0_1' && each.group === 'read' && each.on))
        await closeSiteInfo(app, uses)
        await visit(app, chrome, `${reader.site.origin}/?left`)
        check('the call is withdrawn from the node when the page goes, and the chip goes', await waitFor(async () => ((await hostCall<{ aborted: unknown[] }>('node', 'nodeState')).aborted.length > 0), 20_000) && await chipGone(chrome))
        await held
      } finally {
        await reader.site.close()
      }

      // Health has a card for each integration that is not working: none of the four.
      const health = await openIntegrations(app, chrome, '/health')
      await health.waitForSelector('.health-ok, .health-card')
      const cards = await health.locator('.health-card').evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset['id'] ?? ''))
      check(`Health has no card for any of the four (${JSON.stringify(cards)})`, IDS.every((id) => !cards.includes(idOf(id))))

      // Each is a row of the page for its type, and the person allows the provider in private windows.
      check('the node, the resolver and the provider are rows of their types', (await namesOfType(app, chrome, 'network-node', JOURNEY_NODE_CODE)).includes('Journey node') && (await namesOfType(app, chrome, 'name-resolution')).includes('Journey names') && (await namesOfType(app, chrome, 'web3-score')).includes(PROVIDER_NAME))
      const loading = await openIntegrations(app, chrome, '/loading')
      check('and the source is a row of Loading', await waitFor(async () => (await loading.locator(`.load-order .lo-row[data-id="${idOf('source')}"]`).count()) === 1, 15_000))
      const allowed = await request(loading, { type: 'setPrivateWindows', id: idOf('score'), allowed: true })
      check(`the provider is allowed in private windows (${JSON.stringify(allowed)})`, JSON.stringify(allowed) === '{"ok":true}')
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })

      // ---- 3. a private window lists the provider that was allowed and none of the others ----
      const before = filesOf(profile)
      app = await launchPhase(rig, { names, reuse: profile, args: ['--orivon-private'] })
      chrome = findChrome(app)
      const session = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
      check('the window has a copy of its own', session !== profile)
      check(`the copy holds the provider and nothing else of the site (${JSON.stringify(rowIds(session))})`, JSON.stringify(rowIds(session)) === JSON.stringify([idOf('score')]))
      check('the provider is listed there, the node and the resolver are not', (await namesOfType(app, chrome, 'web3-score')).includes(PROVIDER_NAME) && !(await namesOfType(app, chrome, 'network-node', JOURNEY_NODE_CODE)).includes('Journey node') && !(await namesOfType(app, chrome, 'name-resolution')).includes('Journey names'))
      await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      check('and the profile was not written to', JSON.stringify(filesOf(profile)) === JSON.stringify(before))

      // ---- 4. removing the four leaves nothing ----
      app = await launchPhase(rig, { names, reuse: profile })
      await stubNativeDialogs(app)
      for (const [index, id] of IDS.entries()) {
        await startRemoval(app, idOf(id))
        check(`${id} is removed`, await waitFor(async () => (await removals(app)).length === index + 1, 60_000) && (await removals(app))[index]?.ok === true)
      }
      check(`no row, record or pinned file of the site is left (${JSON.stringify(rowIds(profile))})`, rowIds(profile).length === 0 && siteGrants(profile, ORIGIN).length === 0 && !existsSync(join(bundleDirectory(profile, ORIGIN), 'pin.json')))
      check('and no host is left', (await seam<string[]>(app, 'live')).length === 0 && (await seam<unknown[]>(app, 'hosts')).length === 0)
      check('no native box was opened', (await noNativeDialogs(app)).length === 0)
      await closeElectronApp(app)
    } finally {
      await rig.close()
      await store.close()
    }
  })
}, TEST_TIMEOUT_MS)
