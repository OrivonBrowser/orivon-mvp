// The Available networks popup in the running shell: it lists a card for each network node that runs on this computer (each installed row that says so) and one for the installed Nym tunnel in use, each with
// its status and a switch; the tunnel's switch turns its row off, so it shows it moved; no node card stands while a file of the registry cannot be used and no package was added;
// the dot on the toolbar button says nothing runs while no node does; an installed integration that failed has a card with a Report this problem link that opens the report
// page at that failure. A node that runs on this computer is a card whoever made it, shown on a neutral fixture node (test/apps/integrations/node-pages/local-node-site.mjs): the card is drawn from
// its row (its name, the icon its install vetted, the one line of its package and its status), its switch moves the rows of "Load sites from" that read through the node and no row that reads the
// network alone, and a failing node is noted by its row and reported from its own card, with no integration card beside it. What a real package's node does with its switch is in the specs of that
// package. The popup's lifecycle (Escape, a click away, reopening after a crash) is in e2e-toolbar-popups.test.ts. Set ORIVON_UI_SHOTS_DIR to also write screenshots in both colour schemes.
// RUN THIS WITH:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/toolbar/e2e-networks-popup.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { shoot } from '../support/auth-support.js'
import { NODE_ID as IPFS_CARD } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { originOf } from '../../src/main/integrations/install-entry-points.js'
import { SWARM_NODE_ID } from '../../src/packages/swarm/integration/declaration.js'
import { SWARM_PACKET } from '../../src/packages/swarm/listing.js'
import { LOCAL_NODE_NAME, LOCAL_NODE_SUMMARY } from '../apps/integrations/node-pages/local-node-site.mjs'
import { launchLocalNode, loadOrderModes } from '../support/local-node-support.js'
import { cardDetailsOf, cardOf, cards, marksOf, openPopup, popupOf } from '../support/networks-popup-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { seam } from '../integrations/channel-support.js'
import { integrationCardsOf, launchSites } from '../integrations/lifetime-support.js'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The cards of the build's own nodes: the ids of the rows their packages declare. */
const SWARM_CARD = `${originOf(SWARM_PACKET)}#${SWARM_NODE_ID}`

/** Presses a card's Report this problem link, waits for the report page to open at the problem that was noted, and gives the words of the problem it has chosen. */
async function reportedAt (app: ElectronApplication, link: Locator): Promise<string> {
  await link.click()
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://report/problem/') && !w.isClosed()), 15_000)).toBe(true)
  const report = app.windows().find((w) => w.url().startsWith('orivon://report/problem/') && !w.isClosed()) as Page
  await report.waitForSelector('#report-what')
  const noted = /^orivon:\/\/report\/problem\/([0-9a-f]{16})\/?$/.exec(report.url())?.[1]
  expect(noted, report.url()).toBeDefined()
  expect(await waitFor(async () => (await report.inputValue('#report-crash')) === noted, 10_000)).toBe(true)
  return await report.locator('#report-crash option:checked').textContent() ?? ''
}

it('lists a card for each node that runs on this computer, then the Nym tunnel, each with a status word and a switch, under a heading and one plain line', async () => {
  // With Helios on, no package of the build waits for an Ethereum node, so no integration card shows and the dot is the nodes' alone.
  const { app, chrome } = await launchShell({ env: { ...REAL_IPFS_NODE, ORIVON_ETH_LIGHT_CLIENT: 'on' } })
  try {
    const popup = await openPopup(app, chrome)
    expect(await popup.locator('h1').textContent()).toBe('Available networks')
    expect(await popup.locator('.subtitle').textContent()).toContain('so pages load without a company\'s server in between')
    // The build's own nodes are added as the profile starts and start with the browser: a card is absent until its package is added, then reads Asleep and Starting until its host's page is up.
    // The cards are read once both stand and none of them is still on its way.
    const ownNodes = async (): Promise<Awaited<ReturnType<typeof cards>>> => (await cards(popup)).filter((card) => [IPFS_CARD, SWARM_CARD].includes(card.id))
    const settled = await waitFor(async () => {
      const own = await ownNodes()
      return own.length === 2 && own.every((card) => card.status !== 'Starting' && card.status !== 'Asleep') && (await cards(popup)).every((card) => card.status !== 'Starting')
    }, 90_000)
    expect(settled, `a node card is missing or still on its way: ${JSON.stringify(await cards(popup))}`).toBe(true)
    const read = await cards(popup)
    // A node's card is its row's: the id is the row's, `<origin>#<declarationId>`, and the Nym tunnel's card is last.
    expect(read.length).toBeGreaterThanOrEqual(2)
    expect(read.slice(0, -1).every((card) => card.id.includes('#') && card.name !== '')).toBe(true)
    expect(read.at(-1)?.id).toBe('nym')
    // The build's own nodes, by the rows their packages declare, have a card each.
    for (const id of [IPFS_CARD, SWARM_CARD]) expect(read.map((card) => card.id), `no card for the node ${id}`).toContain(id)
    for (const card of read) expect(['Running', 'Starting', 'Syncing', 'Asleep', 'Off', 'Not running', 'Needs setup', 'Needs your OK']).toContain(card.status)
    expect(await popup.locator('#cards .card .switch').count()).toBe(read.length)
    // Each node's card wears its mark, the icon its install vetted (the popup's CSP allows nothing else); a tunnel's card wears none.
    expect(await waitFor(async () => (await marksOf(popup)).every((mark) => mark.drawn === (mark.id !== 'nym')) && (await marksOf(popup)).length === read.length), JSON.stringify(await marksOf(popup))).toBe(true)
    expect((await marksOf(popup)).map((mark) => mark.id)).toEqual(read.map((card) => card.id))
    // No node failed, so no card offers a report: the link is only on a card that failed (e2e-eth-light-client-status.test.ts).
    expect(await popup.locator('.card-report:visible').count()).toBe(0)
    // The toolbar button's dot agrees with the cards that are switched on: red when one is not running, amber while one starts or waits for the person, green while one runs, none when none does.
    const dotOfCards = (list: Awaited<ReturnType<typeof cards>>): string => {
      const live = list.filter((card) => card.on).map((card) => card.status)
      if (live.includes('Not running')) return 'red'
      if (live.some((status) => ['Starting', 'Syncing', 'Needs setup', 'Needs your OK'].includes(status))) return 'amber'
      return live.includes('Running') ? 'green' : 'none'
    }
    const dotNow = async (): Promise<string | null> => await chrome.locator('#networks-btn .networks-dot').getAttribute('data-dot')
    const dotAgrees = async (): Promise<boolean> => await dotNow() === dotOfCards(await cards(popup))
    expect(await waitFor(dotAgrees), `the dot is ${String(await dotNow())}, the cards say ${JSON.stringify((await cards(popup)).map((card) => [card.id, card.status, card.on]))}`).toBe(true)
    // A fresh profile leaves no node stuck: none is at Needs setup or Not running, so the dot is green, not amber or red, and the message names the cards that say otherwise.
    const stuck = (await cards(popup)).filter((card) => card.id !== 'nym' && ['Needs setup', 'Not running'].includes(card.status))
    expect(stuck.map((card) => `${card.name} (${card.id}): ${card.status}, ${card.note}`), 'a node card that is not set up or not running on a fresh profile').toEqual([])
    expect(await dotNow(), `the cards say ${JSON.stringify((await cards(popup)).map((card) => [card.id, card.status, card.on]))}`).toBe('green')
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
    expect((await cards(popup)).map((card) => card.id).filter((id) => id !== 'nym')).toEqual([])
    // A press for a node that reaches main anyway is refused: the file is as it was written.
    for (const id of ['https://nodes.example#node', 'ipfs', 'swarm']) expect(await popup.evaluate(async (card) => await (window as unknown as { orivonNetworks: { setSwitch: (id: string, on: boolean) => Promise<boolean> } }).orivonNetworks.setSwitch(card, false), id)).toBe(false)
    const userData = await app.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
    expect(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')).toBe(JSON.stringify({ version: 2, entries: [] }))
    await shoot(app, chrome, popup, 'networks-popup-ipfs-held')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('switches the Nym tunnel off from its card, which shows it moved and that its sites stop', async () => {
  const { app, chrome } = await launchShell({ env: REAL_IPFS_NODE })
  try {
    const popup = await openPopup(app, chrome)
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.on === true, 60_000)).toBe(true)

    await popup.locator('.card[data-id="nym"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.on === false)).toBe(true)
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.status === 'Off'), JSON.stringify(await cardOf(popup, 'nym'))).toBe(true)
    expect(await cardOf(popup, 'nym')).toMatchObject({ on: false, note: expect.stringContaining('not sent directly') as string })
    await popup.locator('.card[data-id="nym"] .switch').click()
    expect(await waitFor(async () => (await cardOf(popup, 'nym'))?.status === 'Asleep')).toBe(true)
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

    // The chosen problem is the integration's, in words that name neither it nor its site.
    const label = await reportedAt(app, link)
    expect(label.startsWith('An integration you installed (network node): Failing.')).toBe(true)
    expect(label).toContain('(integration,')
    expect(label).not.toContain('Chain node')
    expect(label).not.toContain(new URL(run.nodeOrigin).host)
    expect(await waitFor(() => popupOf(app) === undefined, 10_000)).toBe(true)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:local-network-node-is-a-card-in-available-networks] draws a card for an installed node that says it runs on this computer from its row, and its switch moves the rows that read through it and no other', async () => {
  const run = await launchLocalNode()
  try {
    const { app } = run
    const chrome = findChrome(app)
    const popup = await openPopup(app, chrome)
    // The card is the row's: its id is the row's, its name is the one the node declares, its sentence the one line its package gives, its status the node's own (its host runs), its mark the icon its install vetted.
    expect(await waitFor(async () => (await cardOf(popup, run.nodeId))?.status === 'Running')).toBe(true)
    expect(await cardOf(popup, run.nodeId)).toMatchObject({ id: run.nodeId, name: LOCAL_NODE_NAME, status: 'Running', on: true, disabled: false })
    expect(await cardDetailsOf(popup, run.nodeId)).toMatchObject({ does: LOCAL_NODE_SUMMARY })
    // A node that runs well is only its own card, and the Nym tunnel's card still comes last.
    expect((await cards(popup)).at(-1)?.id).toBe('nym')
    expect(await popup.locator(`#integrations .integration-card[data-id^="${run.origin}#"]`).count()).toBe(0)

    // Its switch moves the row of the reader that asks the node's code, and the row that reads the network alone and every other row stay as they were.
    expect(await waitFor(async () => (await loadOrderModes(app)).get(run.throughRow) === 'on')).toBe(true)
    const before = await loadOrderModes(app)
    expect(before.get(run.networkRow)).toBe('ask')
    await popup.locator(`.card[data-id="${run.nodeId}"] .switch`).click()
    expect(await waitFor(async () => (await cardOf(popup, run.nodeId))?.on === false)).toBe(true)
    expect(await cardOf(popup, run.nodeId)).toMatchObject({ status: 'Off', note: expect.stringContaining('that read through it are Off') as string })
    expect(await waitFor(async () => (await loadOrderModes(app)).get(run.throughRow) === 'off')).toBe(true)
    const off = await loadOrderModes(app)
    expect([...off].filter(([id, mode]) => before.get(id) !== mode).map(([id]) => id)).toEqual([run.throughRow])
    expect(off.size).toBe(before.size)

    await popup.locator(`.card[data-id="${run.nodeId}"] .switch`).click()
    expect(await waitFor(async () => (await cardOf(popup, run.nodeId))?.on === true)).toBe(true)
    expect(await waitFor(async () => (await loadOrderModes(app)).get(run.throughRow) === 'on')).toBe(true)
    expect([...await loadOrderModes(app)]).toEqual([...before])
    // The mark is the icon its install vetted, read from the files pinned for its site, which can arrive after the card itself: it is drawn as an image the browser decoded.
    expect(await waitFor(async () => (await cardDetailsOf(popup, run.nodeId))?.mark.startsWith('data:image/png') === true), `the card wears ${JSON.stringify(await cardDetailsOf(popup, run.nodeId))}`).toBe(true)
    expect(await waitFor(async () => (await cardDetailsOf(popup, run.nodeId))?.drawn === true)).toBe(true)
    await shoot(app, chrome, popup, 'networks-popup-local-node')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:local-network-node-is-a-card-in-available-networks] notes a failing node that runs on this computer by its row and reports it from its own card, with no integration card beside it', async () => {
  const run = await launchLocalNode({ start: false })
  try {
    const { app } = run
    const chrome = findChrome(app)
    // Three missed deadlines, counted at once through the test build's seam, make the installed node fail.
    for (let miss = 0; miss < 3; miss++) await seam(app, 'strike', run.node, 'deadline')
    const popup = await openPopup(app, chrome)
    expect(await waitFor(async () => (await cardOf(popup, run.nodeId))?.status === 'Not running')).toBe(true)
    // The failure is the node's card alone: its link is the one report link, and no integration card is drawn for the same row.
    const link = popup.locator(`#cards .card[data-id="${run.nodeId}"] .card-report`)
    expect(await waitFor(async () => await link.isVisible())).toBe(true)
    expect(await popup.locator('.card-report:visible').count()).toBe(1)
    expect(await popup.locator(`#integrations .integration-card[data-id^="${run.origin}#"]`).count()).toBe(0)

    // The report page opens at the note made for the row, in words that name neither the node nor its site.
    const label = await reportedAt(app, link)
    expect(label.startsWith('An integration you installed (network node): Failing.')).toBe(true)
    expect(label).toContain('(integration,')
    expect(label).not.toContain(LOCAL_NODE_NAME)
    expect(label).not.toContain(new URL(run.origin).host)
    expect(await waitFor(() => popupOf(app) === undefined, 10_000)).toBe(true)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)
