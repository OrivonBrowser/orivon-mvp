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
import { bindingOf, keyCapsOf } from '../support/e2e-helpers.js'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { backLink, indexRow, openIntegrations } from '../support/integrations-page-support.js'
import { loadRowModes, savedLoadOrder, setLoadRowMode } from '../support/load-order-support.js'
import { openWeb3site } from '../support/web3sites-support.js'
import { startIngest, telemetryHomeFolder } from '../support/telemetry-ingest.js'
import type { DevGrantRequest } from '../../src/main/dev/dev-grant.js'
import type { Grant, Manifest } from '../../src/contracts/index.js'
import { PAYLOAD_SCHEMA } from '../../src/telemetry/disclosure.js'
import { NOTICE_VERSION } from '../../src/telemetry/consent.js'
import { ETHFS_ROW_ID } from '../../src/packages/ethfs/integration/declaration.js'

/** The registry id of the row the eth:// integration brings: a declared row, named by its origin, as any installed row is. */
const ETHFS_ROW = `${ETHFS_ROW_ID}@ethfs`
afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const TEST_TIMEOUT_MS = 60_000

async function launched (): Promise<{ app: ElectronApplication, chrome: Page }> {
  const app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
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

it('says how the light client is, and shows its switch off and out of reach while this run has it forced off', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/web3')
    await page.waitForSelector('#row-web3-light-client')
    // Every test launch forces the light client off (launch-electron.mjs), whatever the stored choice says.
    await page.waitForSelector('#row-web3-forced-off')
    expect(await page.locator('#row-web3-forced-off .value').textContent()).toBe('Off for this run')
    const toggle = page.locator('#row-web3-light-client input[type=checkbox]')
    expect(await toggle.isDisabled()).toBe(true)
    expect(await toggle.isChecked()).toBe(false)
    // The sentence only, with no machine word in front of it.
    const state = (await page.locator('#row-web3-state .value').textContent()) ?? ''
    expect(state).toMatch(/^[A-Z]/)
    expect(state).not.toMatch(/^[a-z]+: /)
    expect(await page.locator('#row-web3-servers .value').textContent()).toContain('https://')
    // A restart inherits the forced switch, so none is offered.
    expect(await page.locator('#row-web3-restart').count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, TEST_TIMEOUT_MS)

it('summarises the load order, shows the node\'s state, and hides the lookup service switch once the IPFS node row is Off in Integrations', async () => {
  const { app, chrome } = await launched()
  try {
    const page = await openSettings(app, chrome, '/web3')
    await page.waitForSelector('#row-web3-load-order .value')
    expect(await page.locator('#row-web3-load-order .value').textContent()).toBe("Site Owner Default, then Orivon's IPFS node, then Orivon's Swarm node, then EthFS Files on Ethereum, then IPFS Public gateways (asks first), then Web3 Sites on Ethereum, then HTTPS The site's server")
    expect(await page.locator('#row-web3-load-order button').textContent()).toBe('Change in Integrations')
    expect(await page.locator('#row-web3-ipfs-lookup input[type=checkbox]').isChecked()).toBe(true)
    expect(await page.locator('#row-web3-ipfs-lookup label, #row-web3-ipfs-lookup .label').first().textContent()).toContain('Use a lookup service to find IPFS sites faster')
    expect(await waitFor(async () => (await page.locator('#row-web3-ipfs-node .value').textContent().catch(() => '')) !== '')).toBe(true)
    expect(await page.locator('#row-web3-ipfs-node .value').textContent()).toMatch(/^Off/)

    const loading = await openIntegrations(app, chrome, '/loading')
    expect(await loadRowModes(loading)).toEqual(['owner:on', 'ipfs-node:on', 'swarm-node:on', `${ETHFS_ROW}:on`, 'ipfs-gateways:ask', 'web3:on', 'https:on', 'http:off'])
    await setLoadRowMode(loading, 'ipfs-node', 'off')
    expect(await waitFor(async () => (await savedLoadOrder(app))?.includes('ipfs-node:off') === true)).toBe(true)
    // The Web3 section is drawn again in the same tab, from what the table saved.
    const web3 = await openSettings(app, chrome, '/web3')
    await web3.waitForSelector('#row-web3-load-order .value')
    expect(await waitFor(async () => await web3.locator('#row-web3-ipfs-lookup').count() === 0)).toBe(true)
    expect(await waitFor(async () => await web3.locator('#row-web3-ipfs-node').count() === 0)).toBe(true)
    expect(await web3.locator('#row-web3-load-order .value').textContent()).not.toContain("Orivon's IPFS node")
    expect(await web3.locator('#row-web3-servers .value').textContent()).toContain('IPFS gateways:')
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
