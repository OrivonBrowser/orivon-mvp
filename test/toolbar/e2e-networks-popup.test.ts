// The Available networks popup in the running shell: it lists the three nodes Orivon runs on this computer, each with
// its status and a switch; a switch writes the setting or the row Settings and Integrations use for the same thing, so they show it moved;
// Helios is a package, so it has no node card: while the run forces it off its row draws no card; and the dot on the toolbar button says nothing runs
// while no node does; an installed integration that failed has a card with a Report this problem link that opens the report
// page at that failure. The popup's lifecycle (Escape, a click away, reopening after a crash) is in
// e2e-toolbar-popups.test.ts. Set ORIVON_UI_SHOTS_DIR to also write screenshots in both colour schemes.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/toolbar/e2e-networks-popup.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { shoot } from '../support/auth-support.js'
import { SWARM_ROW, loadRowMode, savedLoadOrder } from '../support/load-order-support.js'
import { evaluateRetrying, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { readInstalledEntries } from '../../src/main/integrations/registry-store.js'
import { seam } from '../integrations/channel-support.js'
import { integrationCardsOf, launchSites } from '../integrations/lifetime-support.js'
import { GATEWAYS_ROW_ID as IPFS_GATEWAYS, NODE_ROW_ID as IPFS_NODE } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const popupOf = (app: ElectronApplication): Page | undefined => app.windows().find((w) => w.url().endsWith('/renderer/networks/index.html') && !w.isClosed())

async function openPopup (app: ElectronApplication, chrome: Page): Promise<Page> {
  await chrome.locator('#networks-btn').click()
  expect(await waitFor(() => popupOf(app) !== undefined)).toBe(true)
  const popup = popupOf(app) as Page
  await popup.waitForSelector('.card')
  return popup
}

interface CardRead { readonly id: string, readonly name: string, readonly status: string, readonly on: boolean, readonly disabled: boolean, readonly note: string }

async function cards (popup: Page): Promise<CardRead[]> {
  // The nodes' own list: the cards of the packages the build adds, which draw while a node they need is not set up, are in the integrations' list below it.
  return await evaluateRetrying(popup, () => Array.from(document.querySelectorAll<HTMLElement>('#cards .card')).map((card) => {
    const control = card.querySelector<HTMLButtonElement>('.switch')
    return {
      id: card.dataset['id'] ?? '',
      name: card.querySelector('.card-name')?.textContent ?? '',
      status: card.querySelector('.card-status')?.textContent ?? '',
      on: control?.getAttribute('aria-checked') === 'true',
      disabled: control?.disabled ?? false,
      note: card.querySelector('.card-note')?.textContent ?? ''
    }
  }))
}

/** The mark on each card, and whether the browser decoded it: a file the page may not load, or one that is not there, has no width. */
async function marksOf (popup: Page): Promise<Array<{ readonly id: string, readonly drawn: boolean }>> {
  return await evaluateRetrying(popup, () => Array.from(document.querySelectorAll<HTMLImageElement>('#cards .card .card-mark')).map((mark) => ({
    id: mark.closest<HTMLElement>('.card')?.dataset['id'] ?? '',
    drawn: !mark.hidden && mark.complete && mark.naturalWidth > 0
  })))
}

const cardOf = async (popup: Page, id: string): Promise<CardRead | undefined> => (await cards(popup)).find((card) => card.id === id)

async function settingsFile (app: ElectronApplication): Promise<Record<string, unknown>> {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  try {
    const parsed = JSON.parse(readFileSync(join(userData, 'settings.json'), 'utf8')) as { values?: Record<string, unknown>, settings?: Record<string, unknown> }
    return parsed.values ?? parsed.settings ?? parsed
  } catch {
    return {}
  }
}

/** The state the profile's file holds for the row the Swarm package declares: the one the Swarm card's switch moves. */
async function savedSwarmRow (app: ElectronApplication): Promise<string | undefined> {
  const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
  return readInstalledEntries(userData).find((entry) => entry.id === SWARM_ROW)?.state
}

it('lists the three nodes in order, each with a status word and a switch, under a heading and one plain line', async () => {
  // With Helios on, no package of the build waits for an Ethereum node, so no integration card shows and the dot is the nodes' alone.
  const { app, chrome } = await launchShell({ env: { ...REAL_IPFS_NODE, ORIVON_ETH_LIGHT_CLIENT: 'on' } })
  try {
    const popup = await openPopup(app, chrome)
    expect(await popup.locator('h1').textContent()).toBe('Available networks')
    expect(await popup.locator('.subtitle').textContent()).toContain('so pages load without a company\'s server in between')
    const read = await cards(popup)
    expect(read.map((card) => card.name)).toEqual(['IPFS node', 'Swarm node', 'Nym tunnel'])
    for (const card of read) expect(['Running', 'Starting', 'Syncing', 'Asleep', 'Off', 'Not running']).toContain(card.status)
    expect(await popup.locator('#cards .card .switch').count()).toBe(3)
    // Each card wears the mark of the service it is, drawn from a file this build bundles (the popup's CSP allows nothing else).
    expect(await waitFor(async () => (await marksOf(popup)).every((mark) => mark.drawn) && (await marksOf(popup)).length === 3)).toBe(true)
    expect((await marksOf(popup)).map((mark) => mark.id)).toEqual(['ipfs', 'swarm', 'nym'])
    // No node failed, so no card offers a report: the link is only on a card that failed (e2e-eth-light-client-status.test.ts).
    expect(await popup.locator('.card-report:visible').count()).toBe(0)
    expect(await chrome.locator('#networks-btn .networks-dot').getAttribute('data-dot')).toBe('none')
    // Set ORIVON_UI_SHOTS_DIR to also photograph the popup in both colour schemes.
    await shoot(app, chrome, popup, 'networks-popup')
    await shoot(app, chrome, chrome, 'networks-toolbar')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('holds the IPFS and Swarm switches and points to Integrations, Health while a list of built-in choices cannot be used, and moves nothing', async () => {
  const newerChoices = (dir: string): void => {
    mkdirSync(join(dir, 'integrations'), { recursive: true })
    writeFileSync(join(dir, 'integrations', 'builtins.json'), JSON.stringify({ version: 2, entries: [] }))
  }
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE, seedProfile: newerChoices })
  try {
    const popup = await openPopup(app, chrome)
    expect(await waitFor(async () => (await cardOf(popup, 'ipfs'))?.disabled === true)).toBe(true)
    // The packages are not added while a list cannot be used, so no row of the order reads through the node: its card stands Off, and held.
    expect(await cardOf(popup, 'ipfs')).toMatchObject({ on: false, disabled: true, note: expect.stringContaining('A file of your integrations cannot be used, so this switch cannot be changed. Integrations, Health says which file and how to go on.') as string })
    // The Swarm switch moves a row of the same registry, so it is held with the same words, and with no Swarm row in the order its card stands Off as the IPFS card does.
    expect(await cardOf(popup, 'swarm')).toMatchObject({ on: false, disabled: true, note: expect.stringContaining('A file of your integrations cannot be used, so this switch cannot be changed. Integrations, Health says which file and how to go on.') as string })
    // The switches are held, and a press that reaches main anyway is refused: the file is as it was written.
    for (const id of ['ipfs', 'swarm']) expect(await popup.evaluate(async (card) => await (window as unknown as { orivonNetworks: { setSwitch: (id: string, on: boolean) => Promise<boolean> } }).orivonNetworks.setSwitch(card, false), id)).toBe(false)
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    expect(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')).toBe(JSON.stringify({ version: 2, entries: [] }))
    // Another switch of the popup, one that writes a setting and no row, moves as ever.
    await popup.locator('.card[data-id="nym"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.on === false)).toBe(true)
    expect((await cardOf(popup, 'ipfs'))?.on).toBe(false)
    expect((await cardOf(popup, 'swarm'))?.on).toBe(false)
    await shoot(app, chrome, popup, 'networks-popup-ipfs-held')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('has no Helios card while the run switches the package off, and the integrations that need an Ethereum node say so', async () => {
  const { app, chrome } = await launchShell()
  try {
    const popup = await openPopup(app, chrome)
    // Helios runs as a package: its row draws a card only when it fails or waits, and a row that is off does neither, so the popup holds no card for it, in the nodes' list or under it.
    expect(await cardOf(popup, 'light-client')).toBeUndefined()
    expect(await popup.locator('.integration-card[data-id^="https://helios.orivon.eth#"]').count()).toBe(0)
    // What the switch leaves undone is told where it is felt: a package that needs an Ethereum node has the card that says none answers.
    const waiting = async (): Promise<string[]> => await evaluateRetrying(popup, () => Array.from(document.querySelectorAll<HTMLElement>('#integrations .integration-card .card-state')).map((state) => state.textContent ?? ''))
    expect(await waitFor(async () => (await waiting()).includes('Needs setup: no Ethereum node'))).toBe(true)
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves the IPFS, Swarm and Nym switches by the rows and the setting Integrations and Settings use, and they show them moved', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    const popup = await openPopup(app, chrome)
    expect((await cardOf(popup, 'ipfs'))?.on).toBe(true)

    await popup.locator('.card[data-id="ipfs"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'ipfs'))?.on === false)).toBe(true)
    expect(await cardOf(popup, 'ipfs')).toMatchObject({ status: 'Off', note: expect.stringContaining('public gateways') as string })
    // The switch moves the IPFS rows of the load order: the node Off, the gateways On, the rest as they were.
    expect(await waitFor(async () => {
      const order = await savedLoadOrder(app) ?? ''
      return order.includes(`${IPFS_NODE}:off`) && order.includes(`${IPFS_GATEWAYS}:on`)
    })).toBe(true)

    await popup.locator('.card[data-id="swarm"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'swarm'))?.on === false)).toBe(true)
    // The switch moves the Swarm package's row of the load order, kept in the registry's file, and writes no setting of its own.
    expect(await waitFor(async () => await savedSwarmRow(app) === 'off')).toBe(true)
    expect((await settingsFile(app))['web3.swarmNode']).toBeUndefined()

    await popup.locator('.card[data-id="nym"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.on === false)).toBe(true)
    expect(await cardOf(popup, 'nym')).toMatchObject({ status: 'Off', note: expect.stringContaining('not sent directly') as string })
    expect(await waitFor(async () => (await settingsFile(app))['network.nym.enabled'] === false)).toBe(true)

    // Settings and Integrations are the other doors to the same switches: they show them where the popup left them.
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/web3') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
    const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
    await settings.waitForSelector('#row-web3-load-order')
    // The Swarm switch is the package's row now, which Integrations shows below: Settings holds no switch for it.
    expect(await settings.locator('#row-web3-swarm-enabled').count()).toBe(0)
    expect(await settings.locator('#row-web3-load-order .value').textContent()).not.toContain("Orivon's IPFS node")
    await chrome.evaluate(() => { (window as unknown as { orivonShell: { openInternal: (page: string, path?: string) => void } }).orivonShell.openInternal('settings', '/integrations/loading') })
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings/integrations') && !w.isClosed()))).toBe(true)
    const loading = app.windows().find((w) => w.url().startsWith('orivon://settings/integrations') && !w.isClosed()) as Page
    await loading.waitForSelector('.load-order .lo-row')
    expect(await loadRowMode(loading, IPFS_NODE)).toBe('off')
    expect(await loadRowMode(loading, IPFS_GATEWAYS)).toBe('on')
    expect(await loadRowMode(loading, SWARM_ROW)).toBe('off')

    // Moving it back from the popup is as good as from Settings.
    await chrome.evaluate(() => { document.querySelectorAll<HTMLElement>('.tab')[0]?.click() })
    await chrome.locator('#networks-btn').click()
    const again = await waitFor(() => popupOf(app) !== undefined)
    expect(again).toBe(true)
    const reopened = popupOf(app) as Page
    await reopened.waitForSelector('.card')
    await reopened.locator('.card[data-id="swarm"] .switch').click()
    expect(await waitFor(async () => (await cardOf(reopened, 'swarm'))?.on === true)).toBe(true)
    // Back On, the row is On in the registry's file again, and still no setting of its own is kept.
    expect(await waitFor(async () => await savedSwarmRow(app) === 'on')).toBe(true)
    expect((await settingsFile(app))['web3.swarmNode']).toBeUndefined()
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('offers a report on the card of an installed integration that failed, and opens the report page at that problem', async () => {
  const run = await launchSites({ nodeBackground: false })
  try {
    const { app } = run
    const chrome = findChrome(app)
    // Three missed deadlines, counted at once through the test build's seam, make the installed node fail.
    for (let miss = 0; miss < 3; miss++) await seam(app, 'strike', run.node, 'deadline')
    const popup = await openPopup(app, chrome)
    expect(await waitFor(async () => (await integrationCardsOf(popup)).length === 1)).toBe(true)
    // The packages the build adds have cards of their own here, each with a report link it keeps hidden: the spec's node is the card at its own address.
    const link = popup.locator(`#integrations .integration-card[data-id^="${run.nodeOrigin}#"] .card-report`)
    expect(await waitFor(async () => await link.isVisible())).toBe(true)
    expect(await link.textContent()).toBe('Report this problem')
    // The nodes run, so only the integration's card offers a report.
    expect(await popup.locator('.card-report:visible').count()).toBe(1)

    await link.click()
    expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://report/problem/') && !w.isClosed()), 15_000)).toBe(true)
    const report = app.windows().find((w) => w.url().startsWith('orivon://report/problem/') && !w.isClosed()) as Page
    await report.waitForSelector('#report-what')
    const noted = /^orivon:\/\/report\/problem\/([0-9a-f]{16})\/?$/.exec(report.url())?.[1]
    expect(noted, report.url()).toBeDefined()
    expect(await waitFor(async () => (await report.inputValue('#report-crash')) === noted, 10_000)).toBe(true)
    // The chosen problem is the integration's, in words that name neither it nor its site.
    const label = await report.locator('#report-crash option:checked').textContent() ?? ''
    expect(label.startsWith('An integration you installed (network node): Failing.')).toBe(true)
    expect(label).toContain('(integration,')
    expect(label).not.toContain('Chain node')
    expect(label).not.toContain(new URL(run.nodeOrigin).host)
    expect(await waitFor(() => popupOf(app) === undefined, 10_000)).toBe(true)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)
