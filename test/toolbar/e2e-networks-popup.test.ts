// The Available networks popup in the running shell: it lists a card for each network node that runs on this computer (each installed row that says so) and one for the Nym tunnel, each with
// its status and a switch; the Nym switch writes the setting Settings uses for the same thing, so it shows it moved (a node's switch writes rows of the load order,
// in the specs of the packages whose nodes these are); no node card stands while a file of the registry cannot be used and no package was added;
// the dot on the toolbar button says nothing runs while no node does; an installed integration that failed has a card with a Report this problem link that opens the report
// page at that failure. The popup's lifecycle (Escape, a click away, reopening after a crash) is in
// e2e-toolbar-popups.test.ts. Set ORIVON_UI_SHOTS_DIR to also write screenshots in both colour schemes.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/toolbar/e2e-networks-popup.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { shoot } from '../support/auth-support.js'
import { cardOf, cards, marksOf, openPopup, popupOf, settingsFile } from '../support/networks-popup-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { seam } from '../integrations/channel-support.js'
import { integrationCardsOf, launchSites } from '../integrations/lifetime-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('lists a card for each node that runs on this computer, then the Nym tunnel, each with a status word and a switch, under a heading and one plain line', async () => {
  // With Helios on, no package of the build waits for an Ethereum node, so no integration card shows and the dot is the nodes' alone.
  const { app, chrome } = await launchShell({ env: { ...REAL_IPFS_NODE, ORIVON_ETH_LIGHT_CLIENT: 'on' } })
  try {
    const popup = await openPopup(app, chrome)
    expect(await popup.locator('h1').textContent()).toBe('Available networks')
    expect(await popup.locator('.subtitle').textContent()).toContain('so pages load without a company\'s server in between')
    const read = await cards(popup)
    // A node's card is its row's: the id is the row's, `<origin>#<declarationId>`, and the Nym tunnel's card is last.
    expect(read.length).toBeGreaterThanOrEqual(2)
    expect(read.slice(0, -1).every((card) => card.id.includes('#') && card.name !== '')).toBe(true)
    expect(read.at(-1)?.id).toBe('nym')
    for (const card of read) expect(['Running', 'Starting', 'Syncing', 'Asleep', 'Off', 'Not running', 'Needs setup', 'Needs your OK']).toContain(card.status)
    expect(await popup.locator('#cards .card .switch').count()).toBe(read.length)
    // Each card wears its mark: a node the icon its install vetted, the Nym tunnel a file this build bundles (the popup's CSP allows nothing else).
    expect(await waitFor(async () => (await marksOf(popup)).every((mark) => mark.drawn) && (await marksOf(popup)).length === read.length)).toBe(true)
    expect((await marksOf(popup)).map((mark) => mark.id)).toEqual(read.map((card) => card.id))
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

it('draws no node while a list of built-in choices cannot be used and no package was added, and refuses a switch press for a node, moving nothing', async () => {
  const newerChoices = (dir: string): void => {
    mkdirSync(join(dir, 'integrations'), { recursive: true })
    writeFileSync(join(dir, 'integrations', 'builtins.json'), JSON.stringify({ version: 2, entries: [] }))
  }
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE, seedProfile: newerChoices })
  try {
    const popup = await openPopup(app, chrome)
    // The packages are not added while a list cannot be used, so no row stands for a node on this computer: the Nym tunnel's card is the only one. (The held switch of a node that is there is a unit of the source.)
    expect((await cards(popup)).map((card) => card.id)).toEqual(['nym'])
    // A press for a node that reaches main anyway is refused: the file is as it was written.
    for (const id of ['https://nodes.example#node', 'ipfs', 'swarm']) expect(await popup.evaluate(async (card) => await (window as unknown as { orivonNetworks: { setSwitch: (id: string, on: boolean) => Promise<boolean> } }).orivonNetworks.setSwitch(card, false), id)).toBe(false)
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    expect(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')).toBe(JSON.stringify({ version: 2, entries: [] }))
    // Another switch of the popup, one that writes a setting and no row, moves as ever.
    await popup.locator('.card[data-id="nym"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.on === false)).toBe(true)
    await shoot(app, chrome, popup, 'networks-popup-ipfs-held')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves the Nym switch by the setting Settings uses, and the card shows it moved', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    const popup = await openPopup(app, chrome)
    expect((await cardOf(popup, 'nym'))?.on).toBe(true)

    await popup.locator('.card[data-id="nym"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.on === false)).toBe(true)
    expect(await cardOf(popup, 'nym')).toMatchObject({ status: 'Off', note: expect.stringContaining('not sent directly') as string })
    expect(await waitFor(async () => (await settingsFile(app))['network.nym.enabled'] === false)).toBe(true)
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
