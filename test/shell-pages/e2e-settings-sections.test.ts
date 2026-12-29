// The Settings sections that report on and control what is particular to
// Orivon: the apps that hold permissions and taking one back, the Ethereum light
// client and its switch, usage statistics (off until chosen, the exact text
// shown, the switch, Delete my data and the privacy notice), looking for updates (off until turned on), and the way to the
// bug report form.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, launchElectron, mainOutput } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { bindingOf, keyCapsOf } from '../support/e2e-helpers.js'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { backLink, indexRow, openIntegrations } from '../support/integrations-page-support.js'
import { FRESH_LOAD_ORDER, loadRowModes, savedLoadOrder, setLoadRowMode } from '../support/load-order-support.js'
import { isPacketRow, withoutPackets } from '../support/preinstalled-packets.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { startIngest, telemetryHomeFolder } from '../support/telemetry-ingest.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import type { Grant, Manifest } from '../../src/contracts/index.js'
import { PAYLOAD_SCHEMA } from '../../src/telemetry/disclosure.js'
import { NOTICE_VERSION } from '../../src/telemetry/consent.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 60_000

async function launched (env: Record<string, string> = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findChrome(app) }
}

async function openSettings (app: ElectronApplication, chrome: Page, path: string): Promise<Page> {
  await chrome.evaluate((at) => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', at) }, path)
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings')))).toBe(true)
  const page = app.windows().find((w) => w.url().startsWith('orivon://settings')) as Page
  await page.waitForSelector('.layout')
  return page
}

interface DrawnRow { readonly id: string, readonly name: string, readonly mode: string }

/** The rows of the Loading page as drawn, in order: the id, the name the row's source goes by and its mode. */
async function drawnRows (loading: Page): Promise<DrawnRow[]> {
  await loading.waitForSelector('.load-order .lo-row')
  const modes = await loadRowModes(loading)
  const names = await loading.locator('.load-order .lo-row .lo-source-name').allTextContents()
  return modes.map((entry, index) => ({ id: entry.slice(0, entry.lastIndexOf(':')), mode: entry.slice(entry.lastIndexOf(':') + 1), name: names[index] ?? '' }))
}

/** The Integrations places, by their own label, that a search of Settings for `word` finds: the Nodes list and the Loading list. */
async function placesFound (page: Page, word: string): Promise<string[]> {
  const search = page.getByRole('searchbox', { name: 'Search settings' })
  await search.fill('')
  await search.fill(word)
  const hits = await page.locator('button.hit').evaluateAll((buttons) => buttons.map((button) => [button.querySelector('.hit-label')?.textContent ?? '', button.querySelector('.hit-section')?.textContent ?? '']))
  return hits.filter(([label, section]) => section === 'Integrations' && (label === 'Nodes' || label === 'Loading')).map(([label]) => label as string)
}

/** The name the Web3 section gives a row: the browser's own web server rows carry the badge of their record type, which the Loading page draws beside them. */
const summaryName = (row: DrawnRow): string => row.id === 'https' || row.id === 'http' ? `${row.id.toUpperCase()} ${row.name}` : row.name

/** What the Web3 section says of an order: the rows that are not Off, in order, each by its name, and "asks first" where it is set to Ask. */
const summaryOf = (rows: readonly DrawnRow[]): string => rows.filter((row) => row.mode !== 'off').map((row) => row.mode === 'ask' ? `${summaryName(row)} (asks first)` : summaryName(row)).join(', then ')

const userDataOf = async (app: ElectronApplication): Promise<string> => await app.evaluate(({ app: electron }) => electron.getPath('userData'))

function manifest (): Manifest {
  return {
    orivonApiVersion: 0,
    id: 'app.orivon.settings-sections-e2e',
    name: 'Settings sections e2e fixture',
    version: '1.0.0',
    entry: 'index.html',
    assets: [],
    capabilities: { net: { tcp: { connect: ['127.0.0.1:9'] } } }
  }
}

it('lists an app that holds a permission with what it has stored, and switches the permission off and on', async () => {
  const { app, chrome } = await launched()
  try {
    const origin = 'http://127.0.0.1:47391'
    const registered = await app.evaluate(async (_electron, request: DevGrantRequest) => {
      const hook = (globalThis as unknown as { __orivonDevGrant?: (r: DevGrantRequest) => Promise<Grant> }).__orivonDevGrant
      if (typeof hook !== 'function') return false
      await hook(request)
      return true
    }, { origin, manifest: manifest(), capability: 'tcp.connect', patterns: ['127.0.0.1:9'] } satisfies DevGrantRequest)
    expect(registered).toBe(true)

    const page = await openSettings(app, chrome, '/apps')
    await page.waitForSelector('li.w3s-site')
    const card = await openWeb3site(page, '127.0.0.1:47391')
    expect(await card.locator('.w3s-name').textContent()).toBe('Settings sections e2e fixture')
    expect(await card.locator('.w3s-stored').textContent()).toContain('Keeps 0 bytes of files')
    expect(await card.locator('.perm').count()).toBe(1)
    // A Linux run has no keyring under its password store, so the identity key is remade on each start; macOS and
    // Windows always keep it in theirs (the Keychain, DPAPI).
    expect(await page.locator('#row-apps-identity .value').textContent()).toContain(process.platform === 'linux' ? 'Made again each time' : 'Kept in your system\'s keyring')

    const permission = card.locator('.perm[data-capability="tcp.connect"]')
    expect(await permission.locator('input').isChecked()).toBe(true)
    await permission.locator('.switch').click()
    // The row stays, off, so the app is still where the person finds it to allow it again.
    expect(await waitFor(async () => !(await permission.locator('input').isChecked()))).toBe(true)
    expect(await card.locator('.perm').count()).toBe(1)
    await permission.locator('.switch').click()
    expect(await waitFor(async () => await permission.locator('input').isChecked())).toBe(true)

    // With two sites listed, a switch of the second keeps the keyboard after the redraw, not the first site's.
    const second = 'http://127.0.0.1:47392'
    await app.evaluate(async (_electron, request: DevGrantRequest) => {
      const hook = (globalThis as unknown as { __orivonDevGrant?: (r: DevGrantRequest) => Promise<Grant> }).__orivonDevGrant
      if (typeof hook === 'function') await hook(request)
    }, { origin: second, manifest: manifest(), capability: 'tcp.connect', patterns: ['127.0.0.1:9'] } satisfies DevGrantRequest)
    await page.locator(`li.w3s-site[data-origin="${second}"]`).waitFor()
    const other = await openWeb3site(page, '127.0.0.1:47392')
    await other.locator('.perm[data-capability="tcp.connect"] input').focus()
    await other.locator('.perm[data-capability="tcp.connect"] input').press('Space')
    expect(await waitFor(async () => !(await other.locator('.perm[data-capability="tcp.connect"] input').isChecked()))).toBe(true)
    expect(await page.evaluate((origin) => document.activeElement?.closest('.w3s-site')?.getAttribute('data-origin') === origin, second)).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('draws no switch, state line or server list for the Ethereum light client, which are the package\'s own page, and still lists the servers Orivon asks', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/web3')
    await page.waitForSelector('#row-web3-servers .value')
    // The light client is a package's integration: its switch, its state, its servers and its restart are the package's own page, so Settings holds none of them.
    for (const id of ['web3-light-client', 'web3-forced-off', 'web3-state', 'web3-eth-servers', 'web3-eth-rpcs', 'web3-eth-beacon', 'web3-restart']) expect(await page.locator(`#row-${id}`).count(), id).toBe(0)
    expect(await page.locator('#row-web3-servers .value').textContent()).toContain('https://')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('summarises the load order, has no state line for the nodes (their cards and package pages say it), and has no router port switch in Settings, whether or not a row that reads through a node is on in Integrations', async () => {
  const { app, chrome } = await launched(REAL_IPFS_NODE)
  try {
    // The order is read from the Loading page first, so the summary is checked against the rows the profile holds and their words, whatever the build lists.
    const loading = await openIntegrations(app, chrome, '/loading')
    const fresh = await drawnRows(loading)
    expect(await loadRowModes(loading)).toEqual(FRESH_LOAD_ORDER.map((row) => `${row.id}:${row.mode}`))
    const built = fresh.filter((row) => isPacketRow({ id: row.id }))
    expect(built.length, 'the build lists rows of its own on the Loading page').toBeGreaterThan(1)
    expect(fresh[0]?.id, 'the owner\'s record is the first row').toBe('owner')
    const page = await openSettings(app, chrome, '/web3')
    await page.waitForSelector('#row-web3-load-order .value')
    expect(await page.locator('#row-web3-load-order .value').textContent()).toBe(summaryOf(fresh))
    expect(await page.locator('#row-web3-load-order button').textContent()).toBe('Change in Integrations')
    // The node's own settings (lookup service, relay, keeping sites announced) are the IPFS package's page, not Settings', and so is whether its page may ask the router for a port: that is the node's `tcp.router` grant, which the person gives and takes back on the package's page.
    expect(await page.locator('#row-web3-ipfs-lookup, #row-web3-ipfs-relay, #row-web3-ipfs-keep-announced, #row-web3-ipfs-open-port').count()).toBe(0)
    // A node's state is drawn from its row, on its Available networks card and on its package's page, so Settings holds no line for any node.
    expect(await page.locator('#row-web3-ipfs-node, #row-web3-swarm-node').count()).toBe(0)

    const again = await openIntegrations(app, chrome, '/loading')
    expect(await drawnRows(again)).toEqual(fresh)
    // Two rows of the build go Off, the first two it lists after the owner's record.
    const off = built.slice(0, 2)
    for (const row of off) {
      await setLoadRowMode(again, row.id, 'off')
      expect(await waitFor(async () => (await savedLoadOrder(app))?.includes(`${row.id}:off`) === true)).toBe(true)
    }
    // The Web3 section is drawn again in the same tab, from what the table saved.
    const web3 = await openSettings(app, chrome, '/web3')
    await web3.waitForSelector('#row-web3-load-order .value')
    expect(await web3.locator('#row-web3-ipfs-open-port').count()).toBe(0)
    const left = fresh.map((row) => off.some((turned) => turned.id === row.id) ? { ...row, mode: 'off' } : row)
    expect(summaryOf(left)).not.toBe(summaryOf(fresh))
    expect(await waitFor(async () => (await web3.locator('#row-web3-load-order .value').textContent()) === summaryOf(left))).toBe(true)
    const servers = await web3.locator('#row-web3-servers .value').textContent()
    expect(servers, 'the line lists what the shell itself asks').toContain('DNS-over-HTTPS, for DNSLink:')
    expect(servers, 'and none of an integration\'s servers, which are on its own page').not.toContain('IPFS gateways')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('lists Integrations in the Privacy and owning group of the sidebar as one line, draws the whole section in the page, and lists its types in an index that opens each one', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/integrations')
    await page.waitForSelector('.integrations-body .index-list')
    // Settings' sidebar has Integrations as one line: none of the section's places is a line of it.
    const sidebarLines = await page.locator('.nav-item').count()
    const sidebarLabels = await page.locator('.nav-item .nav-label').allTextContents()
    expect(sidebarLabels.filter((label) => label === 'Integrations')).toHaveLength(1)
    for (const place of ['Nodes', 'Loading', 'Health']) expect(sidebarLabels).not.toContain(place)
    expect(await page.locator('.nav-group').allTextContents()).toContain('Privacy and owning')
    expect(await page.locator('.nav-item.current .nav-label').textContent()).toBe('Integrations')
    expect(await page.locator('.nav-item.current svg').count()).toBe(1)
    // The index is headed by the feature's own name; every place under it keeps the section's.
    expect(await page.locator('.integrations-body h2').first().textContent()).toBe('Play with Ownership')
    expect(await page.locator('.integrations-body p.intro').textContent()).toBe('What your browser uses for each job. Sites ask for these; you choose who answers.')
    expect(await page.title()).toBe('Integrations')
    expect(await page.locator('#row-integrations-open').count()).toBe(0)
    // The types are rows of the section's index, not lines of Settings' sidebar; picking one stays in this tab.
    expect(await page.locator('.nav-list .nav-count').count()).toBe(0)
    expect(await page.locator('.nav-item').count()).toBe(sidebarLines)
    const labels = await page.locator('.index-row .index-label').allTextContents()
    expect(labels.slice(0, 3)).toEqual(['Nodes', 'Name resolution', 'Loading'])
    expect(labels.at(-1)).toBe('Health')
    await indexRow(page, 'Scores').click()
    await page.waitForFunction(() => document.querySelector('.integrations-body .type-title')?.textContent === 'Scores')
    expect(page.url()).toBe('orivon://settings/integrations/type/web3-score')
    expect(await page.locator('.nav-item.current .nav-label').textContent()).toBe('Integrations')
    expect(await page.locator('.nav-item').count()).toBe(sidebarLines)
    expect(await backLink(page).isVisible()).toBe(true)
    expect(app.windows().filter((w) => w.url().startsWith('orivon://settings'))).toHaveLength(1)
    // A search finds a type and opens it.
    await page.locator('input.search').fill('loading')
    await page.locator('button.hit', { hasText: 'Loading' }).first().click()
    await page.waitForFunction(() => document.querySelector('.integrations-body .type-title')?.textContent === 'Loading')
    expect(page.url()).toBe('orivon://settings/integrations/loading')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('finds the Integrations places by the names of the rows the profile holds and by no word they carry themselves, and words Clear data with the domains its name resolvers resolve', async () => {
  // The words of a row's name that the Nodes list and the Loading list both show: the build's own rows are on both, and the words are read from them, not named here.
  const byRows: string[] = []
  const { app, chrome } = await launched()
  try {
    const loading = await openIntegrations(app, chrome, '/loading')
    const built = (await drawnRows(loading)).filter((row) => isPacketRow({ id: row.id }))
    const words = [...new Set(built.flatMap((row) => row.name.toLowerCase().split(/[^a-z0-9]+/)).filter((word) => word.length >= 4))]
    const nodes = await openIntegrations(app, chrome, '/type/network-node')
    await waitFor(async () => (await nodes.locator('body').innerText()).trim().length > 0)
    const nodesText = (await nodes.locator('body').innerText()).toLowerCase()
    const shared = words.filter((word) => nodesText.includes(word))
    expect(shared.length, 'a word of a row\'s name is on the Nodes list too').toBeGreaterThan(0)
    const page = await openSettings(app, chrome, '/privacy')
    const search = page.getByRole('searchbox', { name: 'Search settings' })
    // A search finds both places by such a word once the page holds the profile's rows.
    const found = await waitFor(async () => {
      for (const word of shared) {
        const places = await placesFound(page, word)
        if (places.includes('Nodes') && places.includes('Loading')) return true
      }
      return false
    }, 20_000)
    expect(found).toBe(true)
    for (const word of shared) {
      const places = await placesFound(page, word)
      if (places.includes('Nodes') && places.includes('Loading')) byRows.push(word)
    }
    await search.fill('')
    const options = await page.locator('.clear-option').allTextContents()
    const history = options.find((text) => text.startsWith('Browsing history')) ?? ''
    expect(history).toMatch(/Clearing all time also forgets which network each .*name was last found on\./)
    expect(history).not.toMatch(/undefined|\[object/)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
  // The control: a run that adds none of the build's rows. A word the places carry in their own label, line or keywords still finds one there, and is no proof that a row's name did; at least one word must find neither place.
  const bare = withoutPackets()
  const empty = await launched(bare.env)
  try {
    const page = await openSettings(empty.app, empty.chrome, '/privacy')
    expect(await waitFor(async () => (await placesFound(page, 'nodes')).includes('Nodes')), 'the search finds the Nodes list by its own label on a run with no rows of the build').toBe(true)
    const own: string[] = []
    for (const word of byRows) if ((await placesFound(page, word)).length > 0) own.push(word)
    expect(byRows.filter((word) => !own.includes(word)).length, `no word of a row's name finds the places by the row alone: ${own.join(', ')} are words the places carry themselves`).toBeGreaterThan(0)
    expect(mainOutput(empty.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(empty.app)
    bare.dispose()
  }
}, TEST_TIMEOUT_MS)

async function telemetryOn (home: string, ingestUrl: string): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    env: { ORIVON_TELEMETRY: 'on', ORIVON_TELEMETRY_HOME: home, ORIVON_TELEMETRY_URL: ingestUrl, ORIVON_TELEMETRY_TICK_MS: '60000' }
  })
  expect(await waitFor(() => { try { findChrome(app); return true } catch { return false } })).toBe(true)
  return { app, chrome: findChrome(app) }
}

const readConsent = (home: string): Record<string, unknown> | undefined => {
  try { return JSON.parse(readFileSync(join(home, 'consent.json'), 'utf8')) as Record<string, unknown> } catch { return undefined }
}

it('says telemetry is off for a launch that has it off, and offers no switch to turn it on', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/privacy')
    const row = page.locator('#row-usage-statistics')
    await row.waitFor()
    await page.waitForSelector('#row-usage-statistics #usage-state')
    expect(await row.locator('#usage-state').textContent()).toContain('turned off for this launch')
    expect(await row.locator('#usage-switch').isDisabled()).toBe(true)
    expect(await row.locator('#usage-delete').count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('shows usage statistics as not chosen yet with the exact text that would be sent, and the switch turns them on and off for the whole computer', async () => {
  const ingest = await startIngest()
  const { home, remove } = await telemetryHomeFolder()
  const { app, chrome } = await telemetryOn(home, ingest.url)
  try {
    const page = await openSettings(app, chrome, '/privacy')
    const row = page.locator('#row-usage-statistics')
    await row.waitFor()
    await page.waitForSelector('#row-usage-statistics #usage-state')
    expect(await row.locator('#usage-state').textContent()).toContain('Not chosen yet')
    expect(await row.locator('#usage-switch').isChecked()).toBe(false)
    expect(await row.locator('#usage-install-id').count()).toBe(0)
    // Nothing was ever sent from this computer, so there is nothing to delete and no button for it.
    expect(await row.locator('#usage-nothing-sent').textContent()).toBe('Nothing has been sent from this computer.')
    expect(await row.locator('#usage-delete').count()).toBe(0)

    await row.locator('summary', { hasText: 'What is sent' }).click()
    const usage = JSON.parse(await row.locator('#usage-json').textContent() ?? '{}') as Record<string, unknown>
    expect(Object.keys(usage).sort()).toEqual(['activeSec', 'backgroundSec', 'classes', 'country', 'flavour', 'installId', 'period', 'schema', 'stream', 'version'])
    expect(usage['installId']).toBe('(made when you turn this on)')
    const sites = JSON.parse(await row.locator('#sites-json').textContent() ?? '{}') as Record<string, unknown>
    expect(Object.keys(sites).sort()).toEqual(['installId', 'period', 'schema', 'sites', 'stream', 'version'])
    expect(readConsent(home)).toBeUndefined()

    await row.locator('.switch').click()
    await page.waitForFunction(() => document.querySelector('#usage-state')?.textContent?.startsWith('On.') === true)
    expect(await waitFor(() => readConsent(home)?.['state'] === 'accepted')).toBe(true)
    expect(readConsent(home)).toMatchObject({ source: 'settings', noticeVersion: NOTICE_VERSION })
    const installId = await row.locator('#usage-install-id').textContent()
    expect(installId).toMatch(/^[0-9a-f]{32}$/)
    expect(JSON.parse(await row.locator('#usage-json').textContent() ?? '{}')).toMatchObject({ installId })

    await row.locator('.switch').click()
    await page.waitForFunction(() => document.querySelector('#usage-state')?.textContent?.startsWith('Off.') === true)
    expect(await waitFor(() => readConsent(home)?.['state'] === 'declined')).toBe(true)
    expect(await row.locator('#usage-install-id').count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
    await ingest.close()
    await remove()
  }
}, TEST_TIMEOUT_MS)

it('Delete my data asks the server to erase the install ID, turns telemetry off and says done; and says failed when the server cannot be reached', async () => {
  const ingest = await startIngest()
  const { home, remove } = await telemetryHomeFolder()
  const { app, chrome } = await telemetryOn(home, ingest.url)
  try {
    const page = await openSettings(app, chrome, '/privacy')
    const row = page.locator('#row-usage-statistics')
    await row.waitFor()
    await page.waitForSelector('#row-usage-statistics #usage-state')
    await row.locator('.switch').click()
    await row.locator('#usage-install-id').waitFor()
    await row.locator('#usage-delete').waitFor()
    expect(await row.locator('#usage-nothing-sent').count()).toBe(0)
    const installId = await row.locator('#usage-install-id').textContent()

    await row.locator('#usage-delete').click()
    await page.waitForFunction(() => document.querySelector('#usage-erase')?.textContent?.startsWith('Done.') === true)
    expect(ingest.requests.filter((request) => request.path === '/v1/erase')).toEqual([{ path: '/v1/erase', body: { schema: PAYLOAD_SCHEMA, installId } }])
    expect(readConsent(home)?.['state']).toBe('declined')
    expect(await row.locator('#usage-state').textContent()).toContain('Off.')

    // Deleted, so there is nothing left to delete; turned on again, there is, and the server is now gone.
    expect(await row.locator('#usage-delete').count()).toBe(0)
    await row.locator('.switch').click()
    await row.locator('#usage-delete').waitFor()
    await ingest.close()
    await row.locator('#usage-delete').click()
    await page.waitForFunction(() => document.querySelector('#usage-erase')?.textContent?.startsWith('The request did not reach the server') === true)
  } finally {
    await closeElectron(app)
    await remove()
  }
}, TEST_TIMEOUT_MS)

it('shows the privacy notice from the page itself, with no network, and draws it as text', async () => {
  const ingest = await startIngest()
  const { home, remove } = await telemetryHomeFolder()
  const { app, chrome } = await telemetryOn(home, ingest.url)
  try {
    const page = await openSettings(app, chrome, '/privacy')
    const row = page.locator('#row-usage-statistics')
    await row.waitFor()
    await page.waitForSelector('#row-usage-statistics #usage-notice-toggle')
    expect(await row.locator('.usage-notice').count()).toBe(0)
    await row.locator('#usage-notice-toggle').click()
    await row.locator('.usage-notice').waitFor()
    expect(await row.locator('.usage-notice h4').allTextContents()).toContain('What telemetry sends')
    expect(await row.locator('.usage-notice table td').allTextContents()).toContain('classes.web3')
    expect(await row.locator('.usage-notice img, .usage-notice script, .usage-notice a').count()).toBe(0)
    expect(ingest.requests).toEqual([])
  } finally {
    await closeElectron(app)
    await ingest.close()
    await remove()
  }
}, TEST_TIMEOUT_MS)

it('looks for updates by default, and keeps it off once it is turned off', async () => {
  const { app, chrome } = await launched()
  try {
    const userData = await userDataOf(app)
    const page = await openSettings(app, chrome, '/about')
    const toggle = page.locator('#row-updates-check input[type=checkbox]')
    await toggle.waitFor({ state: 'attached' })
    expect(await toggle.isChecked()).toBe(true)
    expect(await page.locator('#row-updates-result').count()).toBe(0)

    await toggle.click()
    expect(await waitFor(() => { try { return (JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as { values: Record<string, unknown> }).values['updates.check'] === false } catch { return false } })).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('lists "Report a problem" after About, and its button opens the report form in a tab of its own', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/report')
    expect((await page.locator('.nav-item').allTextContents()).slice(-2)).toEqual(['About', 'Report a problem'])
    expect(await page.locator('.nav-item.current').textContent()).toBe('Report a problem')
    expect(await page.locator('#row-report-shortcut .value').textContent()).toBe(keyCapsOf(bindingOf('report.open')).join('+'))

    const before = await chrome.locator('.tab').count()
    await page.getByRole('button', { name: 'Open the report form' }).click()
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://report') && !w.isClosed()))).toBe(true)
    const form = app.windows().find((w) => w.url().startsWith('orivon://report') && !w.isClosed()) as Page
    await form.waitForSelector('#report-what')
    // The form is a tab of its own, and Settings stays in the tab it was in.
    expect(await chrome.locator('.tab').count()).toBe(before + 1)
    expect(app.windows().filter((w) => w.url().startsWith('orivon://settings') && !w.isClosed()).length).toBe(1)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)
