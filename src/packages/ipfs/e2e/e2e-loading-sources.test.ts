// A source an installed integration brought is a row of the load order, and a name whose earlier rows cannot serve it loads from that row:
// an IPFS endpoint the integration names is asked for the name's IPNS record and then for blocks, every one checked against its hash.
//   - the Loading view lists the row, which the person moves below the IPFS gateways, with the IPFS badge, the name its declaration gave,
//     a note that says it is verified and which server sees what is opened, and On;
//   - a name whose IPNS key the gateways do not serve loads from the installed source, and the site info names that source as the one that
//     loaded it (the key's content is its word, so not checked against the name) and the gateways as tried first;
//   - a block the installed source changed is refused and its bytes never reach the page;
//   - with the row set to Off a name only that server serves does not load, and the server is not asked at all;
//   - a name whose content id the gateways row never answers for loads from the installed source once the gateways row's share of the time is up, and the
//     site info names that source (loaded from it, not checked by it: a server another integration brought says nothing of the identity it read) and the gateways as tried first.
// The sources are fixtures: the gateways row is a plain gateway on loopback that serves none of the keys, and the installed source is a TLS
// gateway on loopback (a test build lets an endpoint be on this computer, and Chromium is told to trust that gateway's key).
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { moveInList } from '../../../integrations/registry-edit.js'
import { ROW_WORDS } from '../../../protocols/resolution/load-order.js'
import { loadingSource } from '../../../main/integrations/builtins/loading.js'
import { createIntegrationsService } from '../../../main/integrations/integrations-service.js'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { installedRow, openIntegrations, SITE, seedInstalled } from '../../../../test/support/integrations-page-support.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { readSiteInfo } from '../../../../test/web3/record-server-support.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, IPFS_WORDS } from '../integration/tests/ipfs-rows.test-helpers.js'

const ROWS = '.load-order .lo-row'
const LOAD_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 16 + APP_CLOSE_RACE_MS * 2 + LOAD_TIMEOUT_MS * 4
const ROW = `${SITE}#mirror`
const SOURCE_NAME = 'Example mirror'
const MOVE_LIMIT = 8
const ERROR_TITLE = /^(Nothing here|Cannot (check|verify) this (site|name))/

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

interface LoadingRow {
  readonly id: string
  readonly badge: string
  readonly source: string
  readonly note: string
  readonly mode: string
}

/** The rows the Loading view draws, in the order drawn. */
async function drawnRows (view: Page): Promise<LoadingRow[]> {
  await view.waitForSelector(ROWS)
  return await view.evaluate((selector) => Array.from(document.querySelectorAll<HTMLElement>(selector), (row) => ({
    id: row.dataset['id'] ?? '',
    badge: row.querySelector('.lo-badge')?.textContent ?? '',
    source: row.querySelector('.lo-source')?.textContent ?? '',
    note: row.querySelector('.lo-note-text')?.textContent ?? '',
    mode: row.querySelector('.lo-switch')?.getAttribute('aria-checked') !== 'true' ? 'off' : row.querySelector('.lo-ask')?.getAttribute('aria-pressed') === 'true' ? 'ask' : 'on'
  })), ROWS)
}

/** The profile as a person who put the installed source first leaves it: an installed IPFS source lands right below the gateways, so the move below them is only the person's when they started from elsewhere. */
function seedSourceFirst (profile: string, declaration: Integration): void {
  seedInstalled(profile, [installedRow(declaration, 'ipfs')], [], loadingSource())
  const service = createIntegrationsService({ userData: profile, privateSession: false, log: () => {} })
  service.seedBuiltIns(loadingSource())
  expect(service.change((rows) => moveInList(rows, { id: ROW, key: 'ipfs' }, 0)).ok, 'the source went first').toBe(true)
}

/** Moves the installed row, by keyboard, to the place right below the IPFS gateways row. */
async function moveBelowGateways (view: Page): Promise<void> {
  const start = (await drawnRows(view)).map((row) => row.id)
  expect(start.indexOf(ROW), `the row starts above the gateways, where the profile left it (${start.join()})`).toBeLessThan(start.indexOf(IPFS_GATEWAYS))
  await view.locator(`${ROWS}[data-id="${ROW}"] .drag-grip`).focus()
  for (let presses = 0; presses < MOVE_LIMIT; presses++) {
    const before = (await drawnRows(view)).map((row) => row.id)
    if (before.indexOf(ROW) === before.indexOf(IPFS_GATEWAYS) + 1) break
    await view.keyboard.press('Alt+ArrowDown')
    await waitFor(async () => (await drawnRows(view)).map((row) => row.id).join() !== before.join(), 10_000)
  }
}

it('[app:eth-name-loads-from-installed-source] loads a name from the IPFS source an installed integration brought when the rows above it cannot serve its IPNS key, checks every block, and asks its server for nothing once its row is Off', async () => {
  await runPhase('loading-sources', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-loading-sources-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const mirror = await startNamedGateway({ mirrored: { 'index.html': page('mirrored page') }, tampered: { 'index.html': page('tampered page') }, second: { 'index.html': page('second page') } }, { tls, ipnsKeys: ['mirrored', 'tampered', 'second'] })
    const gateways = await startNamedGateway({ elsewhere: { 'index.html': page('elsewhere page') } })
    const declaration: Integration = { type: 'data-gathering', id: 'mirror', name: SOURCE_NAME, records: ['ipfs'], endpoint: mirror.url }
    const fixtures = JSON.stringify({
      'mirrored.eth': { contenthash: `ipns://${mirror.keys['mirrored']!}` },
      'tampered.eth': { contenthash: `ipns://${mirror.keys['tampered']!}` },
      'second.eth': { contenthash: `ipns://${mirror.keys['second']!}` }
    })
    let running: ElectronApplication | undefined
    try {
      running = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER, `--ignore-certificate-errors-spki-list=${tls.spki}`],
        seedProfile: async (profile: string) => { seedSourceFirst(profile, declaration) },
        env: { ORIVON_TEST_ETH_FIXTURES: fixtures, ...ipfsGatewayEnv(gateways), ORIVON_TEST_DOH: `${gateways.url}/dns-query`, ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' }
      })
      const app = running
      await waitFor(async () => await shellWindowCount(app) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      const open = async (name: string, title: string | RegExp): Promise<{ ok: boolean, title: string }> => {
        await clickAddressBarRetrying(chrome, name)
        const matches = (value: string): boolean => typeof title === 'string' ? value === title : title.test(value)
        let seen = ''
        const ok = await waitFor(async () => { seen = String((await activeTabInfo(chrome)).title); return matches(seen) }, LOAD_TIMEOUT_MS)
        return { ok, title: seen }
      }

      // The row is drawn the way a source is, and the person moves it below the last IPFS row.
      const loading = await openIntegrations(app, chrome, '/loading')
      await moveBelowGateways(loading)
      const rows = await drawnRows(loading)
      const ids = rows.map((row) => row.id)
      check(`the installed row sits right below the IPFS gateways row (${ids.join(', ')})`, ids.indexOf(ROW) >= 0 && ids.indexOf(ROW) === ids.indexOf(IPFS_GATEWAYS) + 1)
      const drawn = rows.find((row) => row.id === ROW)
      const host = new URL(mirror.url).host
      check(`it reads the IPFS badge, the name its declaration gave, a verified note naming the server, and on (${JSON.stringify(drawn)})`, drawn?.badge === 'IPFS' && drawn.source === SOURCE_NAME && drawn.note.startsWith('Verified.') && drawn.note.includes(host) && drawn.mode === 'on')
      check('the server was asked for nothing before a name needed it', mirror.requests.length === 0, JSON.stringify(mirror.requests))

      // A name the gateways do not have loads from the installed source.
      const loaded = await open('mirrored.eth', 'mirrored page')
      check(`mirrored.eth loads (${loaded.title})`, loaded.ok)
      check('the gateways row was asked first, and had no record of it', gateways.requests.some((request) => request.startsWith('/ipns/')), JSON.stringify(gateways.requests))
      check(`the installed source was asked for its IPNS record and for blocks, nothing else (${JSON.stringify(mirror.requests.slice(0, 4))})`, mirror.requests.length > 0 && mirror.requests.every((request) => request.startsWith('/ipfs/') || request.startsWith('/ipns/')))
      const view = findViewShowing(app, chrome, 'https://mirrored.eth/')
      check('the page runs at the name\'s own origin', view !== undefined && await evaluateRetrying(view, () => location.origin) === 'https://mirrored.eth')
      const info = await readSiteInfo(app, chrome)
      const brought = `IPFS ${SOURCE_NAME}`
      // A name that leads to an IPNS key is the reader's word for the key's content, and no check of the bytes against what the name holds: the installed source is named, and the page is not called verified.
      check(`the site info names the installed source as the one that loaded the page, not checked against the name (${info.slice(0, 300).replaceAll('\n', ' | ')})`, info.includes('Loaded from') && info.includes(`${brought} · not checked`))
      check('and the gateways as tried first', info.includes('Tried first') && info.includes(`${IPFS_WORDS.gateways.name} could not load it`))

      // A block the installed source changed is refused.
      mirror.tamper('tampered', 'index.html')
      const requestsBefore = mirror.requests.length
      const refused = await open('tampered.eth', /^Cannot verify this site/)
      check(`tampered.eth ends in an error page, not the site (${refused.title})`, refused.ok)
      check('and the server was asked for the block it changed', mirror.requests.length > requestsBefore)
      const errorView = findViewShowing(app, chrome, 'https://tampered.eth/')
      const shown = errorView === undefined ? '' : await evaluateRetrying(errorView, () => document.body.innerText)
      check(`its bytes never reach the page (${shown.slice(0, 200).replaceAll('\n', ' | ')})`, !shown.includes('tampered page'))

      // Off: a name only that server has does not load, and the server is not asked.
      const again = await openIntegrations(app, chrome, '/loading')
      await again.locator(`${ROWS}[data-id="${ROW}"] .lo-switch`).click()
      check('the row reads Off', await waitFor(async () => (await drawnRows(again)).find((row) => row.id === ROW)?.mode === 'off', 10_000))
      const requestsOff = mirror.requests.length
      const offLoad = await open('second.eth', ERROR_TITLE)
      check(`with the row Off second.eth does not load (${offLoad.title})`, offLoad.ok)
      check('and the server was asked for nothing', mirror.requests.length === requestsOff, JSON.stringify(mirror.requests.slice(requestsOff)))
    } finally {
      if (running !== undefined) await closeElectronApp(running)
      await mirror.close()
      await gateways.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)

it('[app:eth-name-loads-from-installed-source] hands a content id the gateways row never answers for to the installed source within the first-load deadline, and the site info names it', async () => {
  await runPhase('loading-sources-stalled', async (check) => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-loading-sources-stalled-'))
    const tls = selfSigned(dir, ['127.0.0.1'])
    const mirror = await startNamedGateway({ pinned: { 'index.html': page('pinned page') } }, { tls })
    const stalled = await startNamedGateway({}, { hang: true })
    const declaration: Integration = { type: 'data-gathering', id: 'mirror', name: SOURCE_NAME, records: ['ipfs'], endpoint: mirror.url }
    let running: ElectronApplication | undefined
    try {
      running = await launchElectron({
        appPath: '.',
        args: [HERMETIC_RESOLVER, `--ignore-certificate-errors-spki-list=${tls.spki}`],
        seedProfile: async (profile: string) => { seedSourceFirst(profile, declaration) },
        env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'pinned.eth': { contenthash: `ipfs://${mirror.roots['pinned']!}` } }), ...ipfsGatewayEnv(stalled), ORIVON_TEST_DOH: `${stalled.url}/dns-query`, ORIVON_TEST_RECORD_URLS_ON_LOOPBACK: '1' }
      })
      const app = running
      await waitFor(async () => await shellWindowCount(app) === 2)
      const chrome = findChrome(app)
      await waitForAddressBarStable(chrome)
      await moveBelowGateways(await openIntegrations(app, chrome, '/loading'))
      await clickAddressBarRetrying(chrome, 'pinned.eth')
      const loaded = await waitFor(async () => String((await activeTabInfo(chrome)).title) === 'pinned page', LOAD_TIMEOUT_MS)
      check('pinned.eth loads from the installed source', loaded)
      check('the gateways row was asked first and never answered', stalled.requests.length > 0, JSON.stringify(stalled.requests))
      const info = await readSiteInfo(app, chrome)
      // The identity a row another integration brought reports is not taken as a check (`scheme-claims.ts`): the page is shown loaded from it, not checked by it, and the files are still checked against the content the name points to.
      check(`the site info names the installed source as the one that loaded the page (${info.slice(0, 300).replaceAll('\n', ' | ')})`, info.includes('Loaded from') && info.includes(`IPFS ${SOURCE_NAME} · not checked`) && info.includes('Every file shown was checked against the content this name points to'))
    } finally {
      if (running !== undefined) await closeElectronApp(running)
      await mirror.close()
      await stalled.close()
      rmSync(dir, { recursive: true, force: true })
    }
  })
}, TEST_TIMEOUT_MS)
