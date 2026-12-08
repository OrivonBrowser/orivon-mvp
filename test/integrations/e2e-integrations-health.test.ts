// The Health view of orivon://settings/integrations in the running shell: a card for each integration that is not working, with
// its name, its type, how it is doing and the buttons that fit it; the amber dot of the sidebar; the IPFS node turned Off
// in the Loading view, which makes a card with Details and lights no dot; an installed integration that cannot answer, with 'Use the
// built-in instead' on a second press; one Orivon turned off, with the reason and Remove and no way to switch it on; and
// the words when nothing is wrong; and, on the card of an installed integration that failed, a Report this problem
// button that opens the report page at that failure; and a site that a record this version of Orivon cannot read is kept for, listed with
// what the record holds and a button that sets it aside after two presses, keeping a copy of grants.json or installed.json, whichever held it. The rows are described through the dev hook, under a code the browser ships no
// provider of, so the specs' rows stand alone in their group.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integrations-health.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, expect, it } from 'vitest'
import type { Integration } from '../../src/contracts/index.js'
import { serializeRevocations } from '../../src/integrations/revocations.js'
import { hostPartition } from '../../src/main/integration-host/host-partition.js'
import { blockedItem, blockedWords } from '../../src/main/integrations/blocked-lists.js'
import { ARM_MIN_MS } from '../../src/main/integrations/new-list-desk.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { ALL_BUILT_INS, CODE, MINE, SITE, describeBuiltIns, installedRow, namesUnder, openIntegrations, openPlace, redraw, seedInstalled, sidebarDots, turnOff } from '../support/integrations-page-support.js'
import { loadRowMode, setLoadRowMode } from '../support/load-order-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { answerQuestion, questionGone, readQuestion, waitQuestion } from '../support/question-support.js'
import { reportedLog } from '../support/report-log-support.js'
import { findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { launchNode, seam } from './channel-support.js'
import { launchSites, reaches } from './lifetime-support.js'
import { leaveBitcoinUnprovided } from './use-support.js'
import { PRICES_DECLARATION } from '../../src/packages/nodes/integration/declaration.js'
import { NODE_ID, NODE_ROW_ID } from '../../src/packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/** An installed node that calls a code nothing answers, so it cannot answer until the person acts. */
const NEEDY: Integration = { type: 'network-node', id: 'mine', name: 'My feed', codes: [CODE], uses: [{ code: 'XMR_0_1', why: 'Pays in Monero' }] }
const NEEDY_ID = `${SITE}#mine`
/** The same node asking for a code a module of this browser describes, so the sheet that finds a provider has a title to read. */
const DESCRIBED_CODE = 'BTC_NET_0_1_READONLY'
const NEEDS_DESCRIBED: Integration = { ...NEEDY, uses: [{ code: DESCRIBED_CODE, why: 'Reads balances' }] }
/** The IPFS node, which the package brings: its card is named by the node's own row, and it stands Off while the node row of the load order is. */
const IPFS_NODE = NODE_ID
/** The site every row of the IPFS package is added from: a row id starts with it. */
const IPFS_PACKAGE_SITE = `${NODE_ID.slice(0, NODE_ID.indexOf('#'))}#`

type Launch = Parameters<typeof launchShell>[0]

async function launch (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const shell = await launchShell(options)
  await describeBuiltIns(shell.app, ALL_BUILT_INS)
  return shell
}

const request = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

const card = (page: Page, id: string) => page.locator(`.health-card[data-id="${id}"]`)
const buttons = async (page: Page, id: string): Promise<string[]> => (await card(page, id).locator('.card-actions .btn').allTextContents()).map((text) => text.trim())
const cardIds = async (page: Page): Promise<string[]> => await page.locator('.health-card').evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset['id'] ?? ''))

/** Opens the Health view by its row of the index, as a person does. */
async function openHealth (page: Page): Promise<void> {
  await openPlace(page, 'Health')
  await page.waitForSelector('h2.type-title:has-text("Health")')
}

/** Moves a row to the top of its group, above the built-ins, so the browser's own can be put back above it. */
async function moveToTop (page: Page, id: string): Promise<void> {
  expect(await request(page, { type: 'move', id, key: CODE, toIndex: 0 })).toEqual({ ok: true })
}

/**
 * Puts every installed row of CODE's group below the group's built-ins, which is how the group stands in a profile whose built-ins were described before any packet was added: the price node of the
 * browser's own packet is a row of this group, and these specs describe their built-ins once the browser is up, so the packet's row would otherwise stand among them.
 */
async function installedBelowBuiltIns (page: Page): Promise<void> {
  const rowsOf = async (): Promise<Array<{ id: string, builtIn: boolean }>> => await page.evaluate(async (code) => {
    const list = await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'list' }) as { rows: Array<{ id: string, key: string, builtIn: boolean, order: number }> }
    return list.rows.filter((row) => row.key === code).sort((a, b) => a.order - b.order).map(({ id, builtIn }) => ({ id, builtIn }))
  }, CODE)
  const group = await rowsOf()
  for (const row of group.filter((each) => !each.builtIn)) expect(await request(page, { type: 'move', id: row.id, key: CODE, toIndex: group.length - 1 })).toEqual({ ok: true })
  expect((await rowsOf()).map((row) => row.builtIn)).toEqual([...group.map((row) => row.builtIn)].sort((a, b) => Number(b) - Number(a)))
}

it('makes a card for the IPFS node when its row is Off in Loading, with Details and no amber dot, and takes it away when the row is On again', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    await setLoadRowMode(page, NODE_ROW_ID, 'off')
    expect(await waitFor(async () => (await loadRowMode(page, NODE_ROW_ID)) === 'off')).toBe(true)

    await openHealth(page)
    expect(await waitFor(async () => (await cardIds(page)).includes(IPFS_NODE))).toBe(true)
    // The run's own default leaves other rows needing setup (no Ethereum node answers), and they light the dot. Switching those off leaves the cards of the IPFS package alone: a node and a row it follows
    // that stand Off for the person's own row of Load sites from. That row is the person's choice, so each card says where to turn it on and nothing there needs them: no amber dot is lit.
    expect(await sidebarDots(page), 'the other rows that need setup light the dot').toBe(1)
    expect(await waitFor(async () => {
      const others = (await cardIds(page)).filter((id) => !id.startsWith(IPFS_PACKAGE_SITE))
      for (const id of others) {
        const list = await request(page, { type: 'list' }) as { rows: Array<{ id: string, key: string }> }
        for (const row of list.rows.filter((each) => each.id === id)) await request(page, { type: 'setState', id, key: row.key, state: 'off' })
      }
      return others.length === 0
    }, 30_000)).toBe(true)
    expect(await cardIds(page)).toContain(IPFS_NODE)
    expect(await waitFor(async () => await sidebarDots(page) === 0)).toBe(true)
    const ipfs = card(page, IPFS_NODE)
    expect(await ipfs.locator('.card-name').textContent()).toBe("Orivon's IPFS node")
    expect(await ipfs.locator('.card-type').textContent()).toBe('Network node · ipfs.orivon.eth')
    expect(await ipfs.locator('.card-words').textContent()).toBe('Needs setup: Turned off in Integrations, under Loading')
    expect(await buttons(page, IPFS_NODE)).toEqual(['Details'])

    await ipfs.getByRole('button', { name: /^Details/ }).click()
    expect(await waitFor(() => new URL(page.url()).pathname === `/integrations/entry/${encodeURIComponent(IPFS_NODE)}`)).toBe(true)
    expect(await page.locator('h2.type-title').textContent()).toBe("Orivon's IPFS node")

    await openPlace(page, 'Loading')
    await setLoadRowMode(page, NODE_ROW_ID, 'on')
    await openHealth(page)
    expect(await waitFor(async () => !(await cardIds(page)).includes(IPFS_NODE))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('offers an installed integration that cannot answer the built-in instead, on a second press, and nothing a built-in cannot do', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(NEEDY, CODE)]) } })
  try {
    const page = await openIntegrations(app, chrome, '/health')
    expect(await waitFor(async () => (await cardIds(page)).includes(NEEDY_ID))).toBe(true)
    await installedBelowBuiltIns(page)
    expect(await card(page, NEEDY_ID).locator('.card-name').textContent()).toBe('My feed')
    expect(await card(page, NEEDY_ID).locator('.card-type').textContent()).toBe('Network node · site.example')
    expect(await card(page, NEEDY_ID).locator('.card-words').textContent()).toBe('Needs setup: no provider of XMR_0_1')
    // It comes after the built-ins, so there is nothing to put back yet.
    expect(await buttons(page, NEEDY_ID)).toEqual(['Details', 'Find one'])

    await moveToTop(page, NEEDY_ID)
    expect(await waitFor(async () => (await buttons(page, NEEDY_ID)).join() === 'Details,Use the built-in instead,Find one')).toBe(true)
    await card(page, NEEDY_ID).getByRole('button', { name: /^Use the built-in instead/ }).click()
    expect(await card(page, NEEDY_ID).locator('.btn.armed').textContent()).toBe('Press again to use the built-in')
    await card(page, NEEDY_ID).locator('.btn.armed').click()
    // The built-ins are above it again, so the way back is gone and the card stays: it still cannot answer.
    expect(await waitFor(async () => (await buttons(page, NEEDY_ID)).join() === 'Details,Find one')).toBe(true)
    await openPlace(page, 'Nodes')
    await page.waitForSelector('section.group')
    const names = await namesUnder(page, CODE)
    // The price node of the browser's own packet is a row of the group too, which these built-ins stand above.
    expect(names).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed', 'My feed', PRICES_DECLARATION.name])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('opens the sheet that finds a provider for the code when Find one is pressed', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(NEEDS_DESCRIBED, CODE)]) } })
  try {
    // The built-in Bitcoin node answers this code unless it is switched off.
    await leaveBitcoinUnprovided(app)
    const page = await openIntegrations(app, chrome, '/health')
    expect(await waitFor(async () => (await buttons(page, NEEDY_ID)).includes('Find one'))).toBe(true)
    await card(page, NEEDY_ID).getByRole('button', { name: 'Find one' }).click()
    let seen = ''
    const opened = await waitFor(async () => {
      try {
        seen = (await readQuestion(await waitQuestion(app, 3_000))).title
        return seen.startsWith('Your browser has no provider for ') && seen.endsWith(`(${DESCRIBED_CODE}) yet.`)
      } catch {
        return false
      }
    }, 30_000)
    expect(opened, `the last question read was "${seen}"; main said: ${mainOutput(app).split('\n').filter((line) => line.includes('[integrations]') || line.includes('[consent]')).join(' | ')}`).toBe(true)
    await answerQuestion(app, 'Cancel')
    expect(await waitFor(async () => await questionGone(app))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('reads Turned off by Orivon for an installed integration the revocation list names, with Details and Remove and no switch', async () => {
  const seedProfile = (dir: string): void => {
    seedInstalled(dir, [installedRow(MINE, CODE)])
    mkdirSync(join(dir, 'integrations'), { recursive: true })
    writeFileSync(join(dir, 'integrations', 'revocations.json'), serializeRevocations({ issued: Date.now() - 3_600_000, entries: [{ kind: 'origin', value: SITE, reason: 'It sent addresses away.' }] }))
  }
  const { app, chrome } = await launch({ seedProfile })
  try {
    const page = await openIntegrations(app, chrome, '/health')
    expect(await waitFor(async () => (await cardIds(page)).includes(`${SITE}#mine`))).toBe(true)
    expect(await card(page, `${SITE}#mine`).locator('.card-words').textContent()).toBe('Turned off by Orivon: It sent addresses away.')
    expect(await buttons(page, `${SITE}#mine`)).toEqual(['Details', 'Remove'])
    expect(await card(page, `${SITE}#mine`).locator('.switch, input[type=checkbox]').count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('reads Turned off by Orivon with Remove on a second press and no switch, and offers a built-in Orivon turned off nothing but Details', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } })
  try {
    const page = await openIntegrations(app, chrome, '/health')
    await turnOff(app, { [`${SITE}#mine`]: 'It sent addresses away.', 'builtin:beta-feed': 'Its provider was compromised.' })
    await redraw(page)
    expect(await waitFor(async () => (await cardIds(page)).includes(`${SITE}#mine`))).toBe(true)
    const ids = await cardIds(page)
    expect(ids.slice(0, 2).sort()).toEqual(['builtin:beta-feed', `${SITE}#mine`].sort())

    const mine = card(page, `${SITE}#mine`)
    expect(await mine.locator('.card-words').textContent()).toBe('Turned off by Orivon: It sent addresses away.')
    expect(await buttons(page, `${SITE}#mine`)).toEqual(['Details', 'Remove'])
    expect(await mine.locator('.switch, input[type=checkbox]').count()).toBe(0)
    expect(await buttons(page, 'builtin:beta-feed')).toEqual(['Details'])
    expect(await card(page, 'builtin:beta-feed').locator('.card-words').textContent()).toBe('Turned off by Orivon: Its provider was compromised.')

    await mine.getByRole('button', { name: /^Remove/ }).click()
    expect(await mine.locator('.btn.armed').textContent()).toBe('Press again to remove')
    await mine.locator('.btn.armed').click()
    expect(await waitFor(async () => !(await cardIds(page)).includes(`${SITE}#mine`))).toBe(true)
    expect(await cardIds(page)).toContain('builtin:beta-feed')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('says everything is working once nothing is wrong, and a row the person switched off is not wrong', async () => {
  // The run's own default turns the IPFS node and the row that reads it Off, and a node that stands Off for its reading row's sake is a card Health keeps (the first spec above): this spec starts the profile as a person has it, the node and its row On.
  const { app, chrome } = await launch({ env: REAL_IPFS_NODE, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(NEEDY, CODE)]) } })
  try {
    const page = await openIntegrations(app, chrome, '/health')
    expect(await waitFor(async () => (await cardIds(page)).includes(NEEDY_ID))).toBe(true)
    // Switching off every row that has a card leaves nothing that is not working. A node that was still starting when the first card was drawn turns to needing setup a moment later, so
    // each look switches off the cards there are, until the list says everything is working.
    const switchOffEveryCard = async (): Promise<void> => {
      for (const id of await cardIds(page)) {
        const keys = await page.evaluate(async (wanted) => {
          const list = await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'list' }) as { rows: Array<{ id: string, key: string }> }
          return list.rows.filter((row) => row.id === wanted).map((row) => row.key)
        }, id)
        for (const key of keys) await request(page, { type: 'setState', id, key, state: 'off' })
      }
    }
    expect(await waitFor(async () => { await switchOffEveryCard(); return (await page.locator('.health-ok').count()) === 1 }, 30_000)).toBe(true)
    expect(await page.locator('.health-ok').textContent()).toBe('Everything is working.')
    expect(await page.locator('.health-card').count()).toBe(0)
    expect(await sidebarDots(page)).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('offers Report this problem on the card of an installed integration that failed, and opens the report page at that problem', async () => {
  const run = await launchSites({ nodeBackground: false })
  try {
    const { app } = run
    const id = `${run.nodeOrigin}#node`
    // Three missed deadlines, counted at once through the test build's seam, make the installed node fail.
    for (let miss = 0; miss < 3; miss++) await seam(app, 'strike', run.node, 'deadline')
    const page = await openIntegrations(app, findChrome(app), '/health')
    expect(await waitFor(async () => (await cardIds(page)).includes(id))).toBe(true)
    expect(await card(page, id).locator('.card-words').textContent()).toBe('Failing: did not answer 3 times')
    expect(await waitFor(async () => (await buttons(page, id)).includes('Report this problem'))).toBe(true)

    await card(page, id).getByRole('button', { name: /^Report this problem/ }).click()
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
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('[app:integration-says-how-it-stands] says what an installed node reports of how it stands, after the third report, on its card and on its row, clears it when the node does, and drops a report that breaks a rule with a line in the report', async () => {
  const run = await launchNode()
  try {
    const { app } = run
    const id = `${run.origin}#node`
    const report = async (matter: string, words?: string): Promise<unknown> => await seam(app, 'call', run.node, 'reportCondition', { id: matter, ...(words === undefined ? {} : { words }) })
    const page = await openIntegrations(app, findChrome(app), '/health')
    await report('vaults', 'the operators   disagree')
    await report('vaults', 'the operators disagree')
    // Two reports are no failure, and the row stays among the providers.
    expect(await cardIds(page)).not.toContain(id)
    await report('vaults', 'the operators disagree')
    expect(await waitFor(async () => (await cardIds(page)).includes(id), 15_000)).toBe(true)
    expect(await card(page, id).locator('.card-words').textContent()).toBe('Failing: Chain node says the operators disagree, 3 times')
    expect(await card(page, id).locator('.dot.danger').count()).toBe(1)
    const nodes = await openIntegrations(app, findChrome(app), '/type/network-node?code=ETH_NET_0_1_READONLY')
    expect(await waitFor(async () => ((await nodes.locator('.irow', { hasText: 'Chain node' }).locator('.row-health').first().textContent().catch(() => null)) ?? '').includes('Chain node says the operators disagree, 3 times'))).toBe(true)

    // Clearing the matter, as the node does when it recovers, takes the card away.
    await report('vaults')
    await openHealth(page)
    expect(await waitFor(async () => !(await cardIds(page)).includes(id))).toBe(true)

    // A report that breaks a rule counts for nothing and is a line in the log a bug report carries.
    for (const [matter, words] of [['Bad Id', 'words'], ['x'.repeat(33), 'words'], ['vaults', '']] as const) await report(matter, words)
    for (const matter of ['one', 'two', 'three', 'four', 'five']) await report(matter, 'held')
    const logged = await reportedLog(app, findChrome(app), (lines) => lines.filter((line) => line.includes('a condition was dropped')).length >= 4)
    const dropped = logged.filter((line) => line.includes('a condition was dropped'))
    expect(dropped.some((line) => line.includes('its id is a lower-case letter'))).toBe(true)
    expect(dropped.some((line) => line.includes('its words are plain text'))).toBe(true)
    expect(dropped.some((line) => line.includes('4 ids hold reports already'))).toBe(true)
    expect(dropped.every((line) => line.includes('[integration-host] integration:'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('starts the host of an installed node that asked for Background execution with the browser, and the row says nothing of the memory it takes', async () => {
  const run = await launchSites({ nodeBackground: true })
  try {
    // A host asking for Background execution starts with the browser, not with the install.
    await run.relaunch()
    const { app } = run
    expect(await reaches(app, run.node, ['running'])).toBeDefined()
    const id = `${run.nodeOrigin}#node`
    const page = await openIntegrations(app, findChrome(app), '/health')
    const noteOf = async (): Promise<string | undefined> => await page.evaluate(async (wanted) => {
      const list = await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'list' }) as { rows: Array<{ id: string, note?: string }> }
      return list.rows.find((row) => row.id === wanted)?.note
    }, id)
    expect(await noteOf()).toBeUndefined()
    // And the list of the code's providers draws no note after the row's name.
    const nodes = await openIntegrations(app, findChrome(app), '/type/network-node?code=ETH_NET_0_1_READONLY')
    expect(await nodes.locator('.row-note', { hasText: 'Runs in the background' }).count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('says which node answers in place of an installed node whose page lacks a function its code gained', async () => {
  // The node passed the tests when it was installed. The standard has since gained `getProof`, which the page now lacks at its next start: the browser refuses its whole code, and a call goes to the next node.
  const run = await launchNode()
  try {
    const { app } = run
    await seam(app, 'call', run.node, 'leaveOut', ['getProof'])
    // What the page wrote is on disk before its host leaves; the host is put to sleep, not ended, because ending clears what it stored.
    await app.evaluate(async ({ session }, partition) => { await session.fromPartition(partition).flushStorageData() }, hostPartition(run.origin, 'node') as string)
    await seam(app, 'sleep', run.node)
    expect(await seam<{ ok: boolean }>(app, 'start', run.node)).toMatchObject({ ok: true })
    const id = `${run.origin}#node`
    const page = await openIntegrations(app, findChrome(app), '/health')
    expect(await waitFor(async () => (await cardIds(page)).includes(id), 30_000), `the cards were ${(await cardIds(page)).join(', ')}`).toBe(true)
    const words = await card(page, id).locator('.card-words').textContent() ?? ''
    expect(words).toMatch(/^Needs setup: it lacks the function getProof of ETH_NET_0_1_READONLY, which Orivon added after it was built, so Orivon skips it for Ethereum node calls and (nothing else answers them|.+ answers them instead)$/)
    expect(await card(page, id).locator('.dot.warn').count()).toBe(1)
    expect(mainOutput(app)).toContain('its implementation of ETH_NET_0_1_READONLY lacks getProof')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS * 3)

/** A record a newer version of Orivon wrote: the site and the files it runs from are named, and a number this version cannot hold is in it. */
const KEPT_SITE = 'https://kept.example'
const KEPT_RECORD = `{ "principal": "integration:${KEPT_SITE}#future", "origin": "${KEPT_SITE}", "declarationId": "future", "type": "teleport", "bundleHash": "sha256:feed", "big": 12345678901234567890 }`

function seedKept (dir: string): void {
  mkdirSync(join(dir, 'integrations'), { recursive: true })
  writeFileSync(join(dir, 'integrations', 'grants.json'), `{"version":1,"grants":[${KEPT_RECORD}]}`)
}

it('lists the site a record this version cannot read is kept for, with what it holds, and sets it aside after two presses, keeping a copy of the file', async () => {
  const { app, chrome } = await launch({ seedProfile: seedKept })
  try {
    const dir = profileDirOf(app) as string
    const grants = join(dir, 'integrations', 'grants.json')
    const before = readFileSync(grants, 'utf8')
    const page = await openIntegrations(app, chrome, '/health')
    const kept = page.locator(`.kept-card[data-kept="${KEPT_SITE}"]`)
    await kept.waitFor()
    expect(await sidebarDots(page)).toBe(1)
    expect(await page.locator('.health-ok').count()).toBe(0)
    expect(await kept.locator('.card-name').textContent()).toBe(KEPT_SITE)
    const words = await kept.locator('.card-words').textContent() ?? ''
    expect(words).toContain('1 record that this version of Orivon cannot read is kept for this site')
    expect(words).toContain('the files the site runs from stay as they are')
    expect(words).toContain('a copy of grants.json is kept first')

    await kept.getByRole('button', { name: /^Set aside the records kept for/ }).click()
    expect(await kept.locator('.btn.armed').textContent()).toBe('Press again to set aside')
    const confirm = await kept.locator('.card-confirm').textContent() ?? ''
    expect(confirm).toContain('It ends what the integrations it held were given')
    expect(confirm).toContain('a newer version of Orivon will no longer find it in grants.json')
    expect(readFileSync(grants, 'utf8')).toBe(before)
    await kept.locator('.btn.armed').click()

    await page.locator('.health-done').waitFor()
    const said = await page.locator('.health-done').textContent() ?? ''
    expect(said).toMatch(/^Set aside 1 record kept for https:\/\/kept\.example, and took back what the integrations it held were given\. A copy of the file that held it is kept as grants\.set-aside-\d+\.json in the integrations folder of your profile\.$/)
    expect(await waitFor(async () => (await page.locator('.kept-card').count()) === 0)).toBe(true)
    // What else is not working is not the record's to say: the words of a clean page and the dot follow the cards that remain.
    const others = await page.locator('.health-card').count()
    expect(await page.locator('.health-ok').count()).toBe(others === 0 ? 1 : 0)
    expect(await sidebarDots(page)).toBe(others === 0 ? 0 : 1)

    const copy = readdirSync(join(dir, 'integrations')).find((name) => /^grants\.set-aside-\d+\.json$/.test(name))
    expect(copy).toBeDefined()
    expect(said).toContain(copy as string)
    // The copy is listed afterwards, so the person can find it later and delete it by hand.
    expect(await page.locator('.health-copies-list li').allTextContents()).toEqual([expect.stringContaining(copy as string)])
    expect(readFileSync(join(dir, 'integrations', copy as string), 'utf8')).toBe(before)
    expect(readFileSync(grants, 'utf8')).not.toContain('future')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

/** A row of installed.json a newer version of Orivon wrote: a type this version does not know. */
const KEPT_ROW = { id: `${KEPT_SITE}#future`, origin: KEPT_SITE, type: 'teleport' }
const seedKeptRows = (dir: string): void => {
  mkdirSync(join(dir, 'integrations'), { recursive: true })
  writeFileSync(join(dir, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: [KEPT_ROW] }))
}
const seedKeptBoth = (dir: string): void => {
  seedKeptRows(dir)
  writeFileSync(join(dir, 'integrations', 'grants.json'), `{"version":1,"grants":[${KEPT_RECORD}]}`)
}

it('lists a row of installed.json this version cannot read as kept for its site, and sets it aside after two presses, keeping a copy of the file', async () => {
  const { app, chrome } = await launch({ seedProfile: seedKeptRows })
  try {
    const dir = profileDirOf(app) as string
    const installed = join(dir, 'integrations', 'installed.json')
    const before = readFileSync(installed, 'utf8')
    const page = await openIntegrations(app, chrome, '/health')
    const kept = page.locator(`.kept-card[data-kept="${KEPT_SITE}"]`)
    await kept.waitFor()
    const words = await kept.locator('.card-words').textContent() ?? ''
    expect(words).toContain('1 record that this version of Orivon cannot read is kept for this site')
    expect(words).toContain('It is an installed integration, kept in installed.json.')
    expect(words).toContain('a copy of installed.json is kept first')

    await kept.getByRole('button', { name: /^Set aside the records kept for/ }).click()
    expect(await kept.locator('.card-confirm').textContent()).toContain('a newer version of Orivon will no longer find it in installed.json')
    expect(readFileSync(installed, 'utf8')).toBe(before)
    await kept.locator('.btn.armed').click()

    await page.locator('.health-done').waitFor()
    const said = await page.locator('.health-done').textContent() ?? ''
    expect(said).toMatch(/^Set aside 1 record kept for https:\/\/kept\.example, and took back what the integrations it held were given\. A copy of the file that held it is kept as installed\.set-aside-\d+\.json in the integrations folder of your profile\.$/)
    expect(await waitFor(async () => (await page.locator('.kept-card').count()) === 0)).toBe(true)

    const copy = readdirSync(join(dir, 'integrations')).find((name) => /^installed\.set-aside-\d+\.json$/.test(name))
    expect(copy).toBeDefined()
    expect(await page.locator('.health-copies-list li').allTextContents()).toEqual([expect.stringContaining(copy as string)])
    expect(await page.locator('.health-copies').textContent()).toContain('installed.json')
    expect(readFileSync(join(dir, 'integrations', copy as string), 'utf8')).toBe(before)
    expect(readFileSync(installed, 'utf8')).not.toContain('future')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('counts a row and a record kept for one site as one card, names both files, and keeps a copy of each when it is set aside', async () => {
  const { app, chrome } = await launch({ seedProfile: seedKeptBoth })
  try {
    const dir = profileDirOf(app) as string
    const files = { installed: readFileSync(join(dir, 'integrations', 'installed.json'), 'utf8'), grants: readFileSync(join(dir, 'integrations', 'grants.json'), 'utf8') }
    const page = await openIntegrations(app, chrome, '/health')
    const kept = page.locator(`.kept-card[data-kept="${KEPT_SITE}"]`)
    await kept.waitFor()
    expect(await page.locator('.kept-card').count()).toBe(1)
    const words = await kept.locator('.card-words').textContent() ?? ''
    expect(words).toContain('2 records that this version of Orivon cannot read are kept for this site')
    expect(words).toContain('1 of them is an installed integration, kept in installed.json.')
    expect(words).toContain('a copy of each of grants.json and installed.json is kept first')

    await kept.getByRole('button', { name: /^Set aside the records kept for/ }).click()
    expect(await kept.locator('.card-confirm').textContent()).toContain('no longer find them in grants.json or installed.json')
    await kept.locator('.btn.armed').click()
    await page.locator('.health-done').waitFor()
    expect(await page.locator('.health-done').textContent()).toMatch(/^Set aside 2 records kept for https:\/\/kept\.example, and took back what the integrations they held were given\. Copies of the files that held them are kept as /)
    expect(await waitFor(async () => (await page.locator('.kept-card').count()) === 0)).toBe(true)

    const names = readdirSync(join(dir, 'integrations'))
    const copyOf = (pattern: RegExp): string => names.find((name) => pattern.test(name)) ?? ''
    expect(readFileSync(join(dir, 'integrations', copyOf(/^installed\.set-aside-\d+\.json$/)), 'utf8')).toBe(files.installed)
    expect(readFileSync(join(dir, 'integrations', copyOf(/^grants\.set-aside-\d+\.json$/)), 'utf8')).toBe(files.grants)
    expect(await page.locator('.health-copies-list li').count()).toBe(2)
    expect(readFileSync(join(dir, 'integrations', 'installed.json'), 'utf8')).not.toContain('future')
    expect(readFileSync(join(dir, 'integrations', 'grants.json'), 'utf8')).not.toContain('future')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

const NO_SITE_RECORD = '{ "type": "teleport", "note": "names nobody" }'
const NO_SITE_ROW = { type: 'teleport', note: 'names nobody either' }
const seedNoSite = (dir: string): void => {
  mkdirSync(join(dir, 'integrations'), { recursive: true })
  writeFileSync(join(dir, 'integrations', 'installed.json'), JSON.stringify({ version: 1, entries: [NO_SITE_ROW] }))
  writeFileSync(join(dir, 'integrations', 'grants.json'), `{"version":1,"grants":[${KEPT_RECORD},${NO_SITE_RECORD}]}`)
}

it('shows a record and a row that name no site as one card with no site, first, and sets only those aside, keeping a copy of both files first', async () => {
  const { app, chrome } = await launch({ seedProfile: seedNoSite })
  try {
    const dir = profileDirOf(app) as string
    const files = { installed: readFileSync(join(dir, 'integrations', 'installed.json'), 'utf8'), grants: readFileSync(join(dir, 'integrations', 'grants.json'), 'utf8') }
    const page = await openIntegrations(app, chrome, '/health')
    const none = page.locator('.kept-card.kept-no-site')
    await none.waitFor()
    expect(await page.locator('.kept-card').count()).toBe(2)
    expect(await page.locator('.kept-card').first().getAttribute('data-kept')).toBe('no site')
    expect(await none.locator('.card-name').textContent()).toBe('Records that name no site')
    const words = await none.locator('.card-words').textContent() ?? ''
    expect(words).toContain('2 records that this version of Orivon cannot read are kept and name no site.')
    expect(words).toContain('so no integration a site offers runs for the site while they are kept.')
    expect(words).toContain('1 of them is a row of the list of integrations you installed, kept in installed.json.')
    expect(words).toContain('a copy of each of grants.json and installed.json is kept first')
    expect(words).not.toContain(KEPT_SITE)

    await none.getByRole('button', { name: 'Set aside the records and rows that name no site' }).click()
    expect(await none.locator('.card-confirm').textContent()).toContain('no longer find them in grants.json or installed.json')
    expect(readFileSync(join(dir, 'integrations', 'installed.json'), 'utf8')).toBe(files.installed)
    expect(readFileSync(join(dir, 'integrations', 'grants.json'), 'utf8')).toBe(files.grants)
    await none.locator('.btn.armed').click()

    await page.locator('.health-done').waitFor()
    expect(await page.locator('.health-done').textContent()).toMatch(/^Set aside 2 records that name no site, and took back what the integrations they held were given\. Copies of the files that held them are kept as /)
    expect(await waitFor(async () => (await page.locator('.kept-no-site').count()) === 0)).toBe(true)
    expect(await page.locator(`.kept-card[data-kept="${KEPT_SITE}"]`).count()).toBe(1)

    const names = readdirSync(join(dir, 'integrations'))
    const copyOf = (pattern: RegExp): string => names.find((name) => pattern.test(name)) ?? ''
    expect(readFileSync(join(dir, 'integrations', copyOf(/^installed\.set-aside-\d+\.json$/)), 'utf8')).toBe(files.installed)
    expect(readFileSync(join(dir, 'integrations', copyOf(/^grants\.set-aside-\d+\.json$/)), 'utf8')).toBe(files.grants)
    expect(await page.locator('.health-copies-list li').count()).toBe(2)
    expect(readFileSync(join(dir, 'integrations', 'installed.json'), 'utf8')).not.toContain('names nobody')
    const grants = readFileSync(join(dir, 'integrations', 'grants.json'), 'utf8')
    expect(grants).not.toContain('names nobody')
    expect(grants).toContain('"declarationId": "future"')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

/** What a newer Orivon wrote: a list of a version this build does not read, holding one entry. */
const NEWER_INSTALLED = JSON.stringify({ version: 2, entries: [{ id: `${SITE}#newer`, origin: SITE, future: true }] })
const seedNewerList = (dir: string): void => {
  mkdirSync(join(dir, 'integrations'), { recursive: true })
  writeFileSync(join(dir, 'integrations', 'installed.json'), NEWER_INSTALLED)
}

it('keeps a list another version wrote: says so over a view and in a card of Health, refuses a change with the way out, opens a report, and leaves the file as it was across a relaunch', async () => {
  const words = blockedWords(['installed.json'])
  const first = await launch({ seedProfile: seedNewerList })
  const profile = profileDirOf(first.app) ?? ''
  try {
    const page = await openIntegrations(first.app, first.chrome)
    const banner = page.locator('.banner.error.blocked')
    expect(await waitFor(async () => await banner.isVisible())).toBe(true)
    expect(await banner.textContent()).toBe(words)
    expect(words).toContain('Integrations, Health says how')
    expect(words).not.toContain('Try again')
    expect(await sidebarDots(page)).toBe(1)

    // Health says it in its first card, with the report button, and not twice.
    await openHealth(page)
    expect(await banner.isVisible()).toBe(false)
    // The card of the kept list leads; the browser's own integrations that cannot run in this profile have cards after it.
    expect((await cardIds(page))[0]).toBe('blocked')
    expect(await page.locator('.health-ok').count()).toBe(0)
    expect(await card(page, 'blocked').locator('.card-name').textContent()).toBe('Your integrations are kept as they are')
    expect(await card(page, 'blocked').locator('.card-words').textContent()).toBe(words)
    expect(await buttons(page, 'blocked')).toEqual(['Start with a new list…', 'Show the file', 'Report this problem'])

    // A change of the registry is refused with the words, and the row is what it was.
    const listed = await request(page, { type: 'list' }) as { blocked?: string, rows: Array<{ id: string, key: string, state: string }> }
    expect(listed.blocked).toBe(words)
    const alpha = listed.rows.find((row) => row.id === 'builtin:alpha-feed') as { id: string, key: string, state: string }
    expect(await request(page, { type: 'setState', id: alpha.id, key: alpha.key, state: 'off' })).toEqual({ ok: false, reason: 'list-unreadable', detail: words })
    const after = await request(page, { type: 'list' }) as { rows: Array<{ id: string, state: string }> }
    expect(after.rows.find((row) => row.id === alpha.id)?.state).toBe(alpha.state)

    await card(page, 'blocked').getByRole('button', { name: /^Report this problem/ }).click()
    expect(await waitFor(() => first.app.windows().some((w) => w.url().startsWith('orivon://report/problem/') && !w.isClosed()), 15_000)).toBe(true)
    const report = first.app.windows().find((w) => w.url().startsWith('orivon://report/problem/') && !w.isClosed()) as Page
    await report.waitForSelector('#report-what')
    const noted = /^orivon:\/\/report\/problem\/([0-9a-f]{16})\/?$/.exec(report.url())?.[1]
    expect(noted, report.url()).toBeDefined()
    expect(await waitFor(async () => (await report.inputValue('#report-crash')) === noted, 10_000)).toBe(true)
    const label = await report.locator('#report-crash option:checked').textContent() ?? ''
    expect(label).toContain('Orivon could not use a file of the integrations you installed, so it left the file as it is and changed no integration.')
    expect(label).not.toContain('installed.json')

    // The file is the one a newer version wrote, and the copy of it is beside it.
    const file = join(profile, 'integrations', 'installed.json')
    expect(readFileSync(file, 'utf8')).toBe(NEWER_INSTALLED)
    expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe(NEWER_INSTALLED)
    expect(mainOutput(first.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }

  const file = join(profile, 'integrations', 'installed.json')
  expect(readFileSync(file, 'utf8')).toBe(NEWER_INSTALLED)
  const second = await launch({ reuseProfile: profile })
  try {
    const page = await openIntegrations(second.app, second.chrome, '/health')
    expect(await waitFor(async () => (await cardIds(page)).includes('blocked'))).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe(NEWER_INSTALLED)
    expect(existsSync(`${file}.corrupt`)).toBe(true)
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('starts with a new list on a second press: the confirmation says what it costs, the old file is moved beside itself and kept, this run still changes nothing, and the next start uses a new list', async () => {
  const item = blockedItem('installed.json')
  const first = await launch({ seedProfile: seedNewerList })
  const profile = profileDirOf(first.app) ?? ''
  const file = join(profile, 'integrations', 'installed.json')
  let movedTo = ''
  try {
    const page = await openIntegrations(first.app, first.chrome, '/health')
    const line = page.locator('.blocked-file[data-file="installed.json"]')
    expect(await waitFor(async () => await line.isVisible())).toBe(true)
    expect(await line.locator('code').textContent()).toBe('integrations/installed.json')
    expect(await line.locator('.blocked-file-confirm').count()).toBe(0)

    // Main holds the two presses: a single request that no first press preceded moves nothing.
    expect(await request(page, { type: 'startNewList', file: 'installed.json' })).toMatchObject({ ok: false, reason: 'failed' })
    expect(readFileSync(file, 'utf8')).toBe(NEWER_INSTALLED)

    // The first press shows what it costs and moves nothing; Cancel takes it away, and the second press that follows is not one.
    await line.getByRole('button', { name: /^Start with a new list…/ }).click()
    expect(await waitFor(async () => (await line.locator('.blocked-file-confirm').textContent()) === item.confirm)).toBe(true)
    expect(item.confirm).toContain('Account key pins')
    expect(readFileSync(file, 'utf8')).toBe(NEWER_INSTALLED)
    await line.getByRole('button', { name: /^Cancel/ }).click()
    expect(await waitFor(async () => (await line.locator('.blocked-file-confirm').count()) === 0)).toBe(true)
    expect(await request(page, { type: 'startNewList', file: 'installed.json' })).toMatchObject({ ok: false })
    expect(readFileSync(file, 'utf8')).toBe(NEWER_INSTALLED)

    // A double press comes before a person could have read what a new list costs: main answers it with nothing moved, and the first press is used up.
    const twice = await page.evaluate(async () => {
      const ask = async (body: object): Promise<unknown> => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body)
      return [await ask({ type: 'armNewList', file: 'installed.json' }), await ask({ type: 'startNewList', file: 'installed.json' })]
    })
    expect(twice).toEqual([{ ok: true }, expect.objectContaining({ ok: false, reason: 'failed' })])
    expect(readFileSync(file, 'utf8')).toBe(NEWER_INSTALLED)

    // The second press moves the file, once a person has had time to read.
    await line.getByRole('button', { name: /^Start with a new list…/ }).click()
    const confirm = line.getByRole('button', { name: /^Start with a new list:/ })
    await confirm.waitFor()
    await page.waitForTimeout(ARM_MIN_MS + 100)
    await confirm.click()
    expect(await waitFor(async () => (await line.locator('.blocked-file-moved').count()) === 1)).toBe(true)
    const moved = await line.locator('.blocked-file-moved').textContent() ?? ''
    movedTo = /called (installed\.json\.set-aside-\S+)\. Quit/.exec(moved)?.[1] ?? ''
    expect(movedTo, moved).toMatch(/^installed\.json\.set-aside-\d{8}T\d{6}Z$/)
    expect(moved).toContain('Quit Orivon and start it again to use a new list. Until then nothing is changed.')
    expect(await line.getByRole('button', { name: /^Start with a new list/ }).count()).toBe(0)
    expect(existsSync(file)).toBe(false)
    expect(readFileSync(join(profile, 'integrations', movedTo), 'utf8')).toBe(NEWER_INSTALLED)
    expect(readFileSync(`${file}.corrupt`, 'utf8')).toBe(NEWER_INSTALLED)

    // This run still cannot record anything: the lists were read once.
    const alpha = ((await request(page, { type: 'list' })) as { rows: Array<{ id: string, key: string }> }).rows.find((row) => row.id === 'builtin:alpha-feed') as { id: string, key: string }
    expect(await request(page, { type: 'setState', id: alpha.id, key: alpha.key, state: 'off' })).toMatchObject({ ok: false, reason: 'list-unreadable' })
    expect(existsSync(file)).toBe(false)
    expect(mainOutput(first.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }

  const second = await launch({ reuseProfile: profile })
  try {
    const page = await openIntegrations(second.app, second.chrome, '/health')
    expect(await page.locator('.health-card .blocked-file').count()).toBe(0)
    expect(await page.locator('.banner.error.blocked').isVisible()).toBe(false)
    expect(((await request(page, { type: 'list' })) as { blocked?: string }).blocked).toBeUndefined()
    expect(readFileSync(join(profile, 'integrations', movedTo), 'utf8')).toBe(NEWER_INSTALLED)
    // The file set aside and its copy are listed, so they can be found and named back.
    const listed = page.locator(`.set-aside .blocked-file[data-set-aside="${movedTo}"]`)
    expect(await waitFor(async () => await listed.isVisible())).toBe(true)
    expect(await listed.locator('code').first().textContent()).toBe(`integrations/${movedTo}`)
    expect(await listed.textContent()).toContain('A copy of it stands beside it: installed.json.corrupt')
    expect(await page.locator('.set-aside > p').first().textContent()).not.toContain('with a copy beside it')
    expect(await listed.getByRole('button', { name: /^Show the file/ }).count()).toBe(1)
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 3)

it('offers no new list for a file Orivon cannot copy: it says to quit Orivon and move the file by hand, shows the file, and moves nothing', async () => {
  const seedLarge = (dir: string): void => {
    mkdirSync(join(dir, 'integrations'), { recursive: true })
    writeFileSync(join(dir, 'integrations', 'installed.json'), ' '.repeat(8 * 1024 * 1024 + 1))
  }
  const item = blockedItem('installed.json', undefined, 'too-large')
  const { app, chrome } = await launch({ seedProfile: seedLarge })
  const profile = profileDirOf(app) ?? ''
  try {
    const page = await openIntegrations(app, chrome, '/health')
    const line = page.locator('.blocked-file[data-file="installed.json"]')
    expect(await waitFor(async () => await line.isVisible())).toBe(true)
    expect(await line.locator('.blocked-file-by-hand').textContent()).toBe(item.byHand)
    expect(item.byHand).toContain('larger than 8 MB')
    expect(await line.getByRole('button').allTextContents()).toEqual(['Show the file'])
    expect(await request(page, { type: 'armNewList', file: 'installed.json' })).toMatchObject({ ok: false })
    expect(await request(page, { type: 'startNewList', file: 'installed.json' })).toMatchObject({ ok: false })
    expect(existsSync(join(profile, 'integrations', 'installed.json'))).toBe(true)
    expect(existsSync(join(profile, 'integrations', 'installed.json.corrupt'))).toBe(false)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)
