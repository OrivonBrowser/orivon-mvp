// The page of one integration in the running shell: who it is and who offered it, the badge the tests that ran at install earn,
// its health, its grants (a mandatory one labelled, an optional one a switch), what it uses from the browser and the provider
// the person gave it alone, the sites that use it, its update, and 'Allow in private windows', which is off for an installed
// integration, settable in a normal window only and kept across a relaunch. A built-in has the same page with a switch and no
// Remove, and a node Orivon runs has Restart. Two providers of the Ethereum code are added through the dev hook, one for each of the
// two nodes the spec seeds, so an override changes who answers the integration's calls and nobody else's.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integrations-detail.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import type { Integration } from '../../src/contracts/index.js'
import type { NewBuiltIn } from '../../src/integrations/registry-edit.js'
import { BITCOIN_DECLARATION_ID, NODES_ORIGIN } from '../../src/packages/nodes/integration/declaration.js'
import { THORNODE_ROW_ID } from '../../src/packages/thorchain/integration/declaration.js'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { ALL_BUILT_INS, CODE, SITE, builtIn, describeBuiltIns, entryPath, installedRow, openIntegrations, seedGrant, seedInstalled, turnOff } from '../support/integrations-page-support.js'
import { withoutPackets } from '../support/preinstalled-packets.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { grantCode } from './code-support.js'
import { leaveBitcoinUnprovided, registerBareSite } from './use-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

const READ = 'ETH_NET_0_1_READONLY'
const DESK: Integration = {
  type: 'network-node',
  id: 'desk',
  name: 'Price desk',
  codes: [CODE],
  background: true,
  uses: [{ code: READ, why: 'Reads balances to price things' }, { code: 'BTC_NET_0_1_READONLY', optional: true, why: 'Reads bitcoin balances' }]
}
const DESK_ID = `${SITE}#desk`
const DESK_PRINCIPAL = integrationPrincipal(SITE, 'desk') ?? ''
// Core ships no Ethereum node (the light client is the row of its own package, which the e2e build does not install), so the first node that works is the browser's default.
const FIRST: NewBuiltIn = { ...builtIn('First node', 'network-node', READ), provides: [READ] }
const SPARE: NewBuiltIn = { ...builtIn('Spare node', 'network-node', READ), provides: [READ] }
/** A built-in network node whose page these cases read: Gnosis Chain's light client, the one built-in node left that answers a chain. */
const BUILT_IN_NODE = 'builtin:gnosis-light-client'
const BUILT_INS: readonly NewBuiltIn[] = [...ALL_BUILT_INS, FIRST, SPARE]
const RAN = { passed: 12, answered: 7, ran: 12, skipped: 3, failed: [], at: Date.UTC(2026, 9, 3) }

const seedDesk = (dir: string, extra: Parameters<typeof seedGrant>[2] = {}, privateWindows: readonly string[] = []): void => {
  seedInstalled(dir, [installedRow(DESK, CODE)], privateWindows, BUILT_INS)
  seedGrant(dir, DESK, {
    grants: [{ id: 'network-node', risk: 5, optional: false, on: true }, { id: 'background', risk: 6, optional: true, on: true }],
    uses: [{ code: READ, groups: ['read'] }],
    conformance: RAN,
    ...extra
  })
}

type Launch = Parameters<typeof launchShell>[0]

/** The listing of a launch the build's packets are left out of: the rows the spec seeds and describes are the only rows of their groups, so a group's order and what its page offers are theirs alone. */
const noPackets = withoutPackets()
afterAll(() => { noPackets.dispose() })

async function launch (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const shell = await launchShell({ ...options, env: { ...options.env, ...noPackets.env } })
  await describeBuiltIns(shell.app, BUILT_INS)
  return shell
}

/** A launch that adds the build's packets, for a page about a row a packet adds. The Bitcoin node it adds is switched off, so no node answers the Bitcoin codes. */
async function launchWithPackets (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const shell = await launchShell(options)
  await describeBuiltIns(shell.app, BUILT_INS)
  await leaveBitcoinUnprovided(shell.app)
  return shell
}

/** The providers of the standards hold none of an Ethereum node's: one of the Ethereum codes is bound to the first node's row, and a second to the spare node's. */
async function addNodeProviders (app: ElectronApplication): Promise<void> {
  const added = await app.evaluate(() => {
    const routing = (globalThis as unknown as { __orivonDevIntegrations?: { routing?: { addProvider: (id: string, code: string) => void, bind: (row: string, provider: string) => void } } }).__orivonDevIntegrations?.routing
    if (routing === undefined) return false
    routing.addProvider('first-eth', 'ETH_NET_0_1')
    routing.bind('builtin:first-node', 'first-eth')
    routing.addProvider('spare-eth', 'ETH_NET_0_1')
    routing.bind('builtin:spare-node', 'spare-eth')
    return true
  })
  expect(added, 'the standards expose their providers to the e2e build').toBe(true)
}

const answering = async (app: ElectronApplication, caller?: string): Promise<string[]> =>
  await app.evaluate((_, who) => (globalThis as unknown as { __orivonDevIntegrations: { routing: { answering: (code: string, caller?: string) => string[] } } }).__orivonDevIntegrations.routing.answering('ETH_NET_0_1', who), caller)

async function openEntry (app: ElectronApplication, chrome: Page, id: string): Promise<Page> {
  const page = await openIntegrations(app, chrome, entryPath(id))
  await page.waitForSelector('#section-updates')
  return page
}

const texts = async (scope: Page | Locator, selector: string): Promise<string[]> => (await scope.locator(selector).allTextContents()).map((text) => text.trim())
// A use row is the words the site-info popup gives a site's row of it, then its code and who answers it.
const useLines = async (page: Page): Promise<string[]> => await page.locator('#section-uses .use-row').evaluateAll((rows) =>
  rows.map((row) => `${row.querySelector('.use-words')?.textContent ?? ''} | ${row.querySelector('.use-meta')?.textContent ?? ''}`))
const CHANGE = '#section-chosen .chosen-row .link-button'
const fileOf = (app: ElectronApplication, name: string): string => join(profileDirOf(app) ?? '', 'integrations', name)
const grantsOf = (app: ElectronApplication): { providerOverrides: Record<string, string>, grants: Array<{ id: string, on: boolean }> } =>
  (JSON.parse(readFileSync(fileOf(app, 'grants.json'), 'utf8')) as { grants: Array<{ principal: string, providerOverrides: Record<string, string>, grants: Array<{ id: string, on: boolean }> }> }).grants.find((each) => each.principal === DESK_PRINCIPAL) as never
const installedOf = (app: ElectronApplication): Array<{ id: string, privateWindows?: boolean }> =>
  (JSON.parse(readFileSync(fileOf(app, 'installed.json'), 'utf8')) as { entries: Array<{ id: string, privateWindows?: boolean }> }).entries
const request = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

it('shows who an installed integration is, what it earned at install, what it may do and what it uses, and lets the person give it a provider of its own', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedDesk(dir, { version: '0.1.0' }) } })
  try {
    await addNodeProviders(app)
    const page = await openEntry(app, chrome, DESK_ID)

    expect(await page.locator('h2.type-title').textContent()).toBe('Price desk')
    expect(await page.locator('.entry-origin').textContent()).toBe('From site.example')
    expect(await page.locator('.entry-origin a').getAttribute('href')).toBe(SITE)
    // Beside the name sits the mark the Web3 Score providers earned it: Web? while none has judged it, and its words say so.
    expect(await page.locator('.entry-name-line .web3-mark').getAttribute('data-mark')).toBe('Web?')
    expect(await page.locator('.entry-name-line .web3-mark').getAttribute('title')).toContain('No Web3 Score provider has judged this integration')
    expect(await texts(page, '.entry-chips .badge')).toEqual(['Network node', CODE, 'Verified implementation'])
    expect(await texts(page, '#section-about p')).toEqual(['Reaches a network for your sites.'])
    expect(await texts(page, '#section-provides .provided')).toEqual([`Codes${CODE}`])
    expect(await page.locator('#section-provides .verification').textContent()).toBe('Verified implementation · 12 tests passed at install')
    expect(await page.locator('#section-provides .connection').textContent()).toBe('Integration not rated')
    expect(await page.locator('.health-words').textContent()).toBe('Working')
    // The version the site's manifest wrote, with the day it was added, over the declaration the person accepted.
    expect(await texts(page, '#section-updates p')).toEqual([expect.stringMatching(/^Version 0\.1\.0 · added \d{1,2} \w{3} \d{4}$/), expect.stringMatching(/^Declaration [0-9a-f]{8}$/)])
    expect(await texts(page, '#section-used-by p')).toEqual(['No site uses it yet.'])

    // Its grants: the one it cannot do without is labelled, the other is a switch that reaches its record.
    const grants = page.locator('#section-grants .row')
    expect(await grants.first().textContent()).toBe('Connects to the network on its ownRequired')
    expect(await grants.first().locator('.switch').count()).toBe(0)
    await grants.nth(1).locator('.switch').click()
    expect(await waitFor(() => grantsOf(app).grants.find((item) => item.id === 'background')?.on === false)).toBe(true)
    expect(grantsOf(app).grants.find((item) => item.id === 'network-node')?.on).toBe(true)

    // What it uses: answered by the first provider the person ordered, a code nobody answers said so.
    expect(await useLines(page)).toEqual([`Ethereum network (read) | ${READ} · First node`, `Bitcoin network (read) | BTC_NET_0_1_READONLY · No provider yet`])
    // The one code with a choice to make is under 'Chosen for this integration', with Change; the one nobody answers is not.
    expect(await texts(page, '#section-chosen .chosen-row .row-message')).toEqual(['Ethereum network: Browser default (First node)'])
    expect(await page.locator(CHANGE).textContent()).toBe('Change')
    expect(await page.locator('#section-uses .link-button').count()).toBe(0)
    // The group it cannot do without is labelled Required, with no switch; the second code's group is a switch that is off and wears the Optional chip.
    expect(await texts(page, '#section-uses .grant-state')).toEqual(['Required'])
    expect(await texts(page, '#section-uses .use-optional')).toEqual(['Optional'])
    expect(await page.locator('#section-uses .switch').count()).toBe(1)

    const callerBefore = await answering(app, DESK_PRINCIPAL)
    expect(callerBefore).toHaveLength(2)
    expect(callerBefore[1]).toBe('spare-eth')

    // [Change] opens the list: the browser's choice first, then the others.
    await page.locator(CHANGE).click()
    expect(await texts(page, '#section-chosen .provider-choice')).toEqual(['Browser default (First node)', 'Spare node'])
    expect(await page.locator('#section-chosen .provider-choice input').first().isChecked()).toBe(true)
    await page.locator('#section-chosen .provider-choice', { hasText: 'Spare node' }).click()
    expect(await waitFor(async () => (await useLines(page))[0] === `Ethereum network (read) | ${READ} · Spare node`)).toBe(true)
    expect(await page.locator('#section-chosen .provider-choice').count()).toBe(0)
    expect(await texts(page, '#section-chosen .chosen-row .row-message')).toEqual(['Ethereum network: Spare node'])
    expect(grantsOf(app).providerOverrides).toEqual({ [READ]: 'builtin:spare-node' })

    // Its own calls go to the row it was given; everyone else's go on as the person ordered.
    expect(await answering(app, DESK_PRINCIPAL)).toEqual(['spare-eth'])
    expect(await answering(app, 'https://bisq.eth')).toEqual(callerBefore)

    // The browser's choice again.
    await page.locator(CHANGE).click()
    expect(await page.locator('#section-chosen .provider-choice input').nth(1).isChecked()).toBe(true)
    await page.locator('#section-chosen .provider-choice', { hasText: 'Browser default' }).click()
    expect(await waitFor(async () => (await useLines(page))[0] === `Ethereum network (read) | ${READ} · First node`)).toBe(true)
    expect(grantsOf(app).providerOverrides).toEqual({})
    expect(await answering(app, DESK_PRINCIPAL)).toEqual(callerBefore)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('says the declaration over the day it was added for an integration whose record kept no manifest version, and never an empty Version', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedDesk(dir) } })
  try {
    const page = await openEntry(app, chrome, DESK_ID)
    expect(await texts(page, '#section-updates p')).toEqual([expect.stringMatching(/^Declaration [0-9a-f]{8}$/), expect.stringMatching(/^Added \d{1,2} \w{3} \d{4}$/)])
    expect(await page.locator('#section-updates').textContent()).not.toContain('Version')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('says on the row in the list what the page of the integration says it uses: the code, the integration chosen for it alone, and a chosen one that stopped answering', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedDesk(dir, { providerOverrides: { [READ]: 'builtin:spare-node' } }) } })
  try {
    const list = await openIntegrations(app, chrome, `/type/network-node?code=${CODE}`)
    const desk = list.locator('.irow', { hasText: 'Price desk' }).first()
    const uses = async (): Promise<string[]> => await texts(desk, '.row-uses')
    const lost = async (): Promise<string[]> => await texts(desk, '.row-uses-warn')
    // A row says what it uses outside the note, whatever its type's list puts on the second line.
    expect(await uses()).toEqual(['Uses Spare node, BTC_NET_0_1_READONLY when there is one'])
    expect(await lost()).toEqual([])

    // The chosen row is turned off: the router asks the browser-wide order again, and the row says so.
    expect(await request(list, { type: 'setState', id: 'builtin:spare-node', key: READ, state: 'off' })).toEqual({ ok: true })
    expect(await waitFor(async () => (await uses())[0] === 'Uses ETH_NET_0_1_READONLY, BTC_NET_0_1_READONLY when there is one')).toBe(true)
    expect(await lost()).toEqual(['Spare node is chosen for ETH_NET_0_1_READONLY but is not answering'])

    // The page of the integration reads the same facts.
    const page = await openEntry(app, chrome, DESK_ID)
    expect(await useLines(page)).toEqual([`Ethereum network (read) | ${READ} · First node`, 'Bitcoin network (read) | BTC_NET_0_1_READONLY · No provider yet'])
    expect(await texts(page, '#section-chosen .uses-warn')).toEqual(["Spare node is chosen for ETH_NET_0_1_READONLY but is not answering. The browser's order answers it instead."])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('counts a node that is on as an answer only while it works: with every node of the code off, the row and the page of an integration have nothing that answers', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedDesk(dir) } })
  try {
    const list = await openIntegrations(app, chrome, `/type/network-node?code=${CODE}`)
    const desk = list.locator('.irow', { hasText: 'Price desk' }).first()
    const uses = async (): Promise<string[]> => await texts(desk, '.row-uses')
    const warned = async (): Promise<string[]> => await texts(desk, '.row-uses .uses-warn')
    expect(await request(list, { type: 'setState', id: 'builtin:first-node', key: READ, state: 'off' })).toEqual({ ok: true })
    expect(await request(list, { type: 'setState', id: 'builtin:spare-node', key: READ, state: 'off' })).toEqual({ ok: true })
    expect(await waitFor(async () => (await uses())[0] === 'Uses ETH_NET_0_1_READONLY: nothing answers it, BTC_NET_0_1_READONLY when there is one')).toBe(true)
    expect(await warned()).toEqual(['ETH_NET_0_1_READONLY: nothing answers it'])
    const page = await openEntry(app, chrome, DESK_ID)
    expect(await useLines(page)).toEqual([`Ethereum network (read) | ${READ} · No provider yet`, 'Bitcoin network (read) | BTC_NET_0_1_READONLY · No provider yet'])
    // A node that works answers again, and the line is grey.
    await openIntegrations(app, chrome, `/type/network-node?code=${CODE}`)
    expect(await request(list, { type: 'setState', id: 'builtin:first-node', key: READ, state: 'on' })).toEqual({ ok: true })
    expect(await waitFor(async () => (await uses())[0] === 'Uses ETH_NET_0_1_READONLY, BTC_NET_0_1_READONLY when there is one')).toBe(true)
    expect(await warned()).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('reads the badge from what ran at install: verified, passed only refusals, passed some, and not checked', async () => {
  const states: Array<{ run?: typeof RAN, verification: string | undefined, chip: boolean }> = [
    { run: RAN, verification: 'Verified implementation · 12 tests passed at install', chip: true },
    { run: { ...RAN, answered: 0 }, verification: '12 tests passed at install', chip: false },
    { run: { ...RAN, passed: 10, failed: [{ fn: 'call', reason: 'wrong' }] as never }, verification: '10 of 12 tests passed at install', chip: false },
    { verification: 'Not checked', chip: false }
  ]
  for (const state of states) {
    const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedDesk(dir, { conformance: state.run as never }) } })
    try {
      const page = await openEntry(app, chrome, DESK_ID)
      expect(await page.locator('#section-provides .verification').textContent()).toBe(state.verification)
      expect(await page.locator('.verified-chip').count()).toBe(state.chip ? 1 : 0)
    } finally {
      await closeElectron(app)
    }
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('keeps Allow in private windows off until the person turns it on in a normal window, and across a relaunch', async () => {
  const first = await launch({ seedProfile: (dir: string) => { seedDesk(dir) } })
  let profile = ''
  try {
    const page = await openEntry(first.app, first.chrome, DESK_ID)
    const box = page.locator('#section-private-windows .private-switch input')
    expect(await box.isChecked()).toBe(false)
    expect(await page.locator('#section-private-windows').textContent()).toContain('It runs there as a copy. What changes there is forgotten when the window closes, but it can see the sites that use it in that window. A private window that is already open is not changed.')
    await box.click()
    expect(await waitFor(() => installedOf(first.app).every((row) => row.id !== DESK_ID || row.privateWindows === true))).toBe(true)
    expect(await box.isChecked()).toBe(true)
    profile = profileDirOf(first.app) ?? ''
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const second = await launch({ reuseProfile: profile })
  try {
    const page = await openEntry(second.app, second.chrome, DESK_ID)
    expect(await page.locator('#section-private-windows .private-switch input').isChecked()).toBe(true)
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('takes a second press to remove an installed integration, and takes its record with it', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedDesk(dir) } })
  try {
    const page = await openEntry(app, chrome, DESK_ID)
    expect(await texts(page, '.entry-actions .btn')).toEqual(['Remove'])
    await page.getByRole('button', { name: 'Remove' }).click()
    expect(await page.locator('.entry-actions .btn.armed').textContent()).toBe('Press again to remove')
    expect(installedOf(app).some((row) => row.id === DESK_ID)).toBe(true)
    await page.locator('.entry-actions .btn.armed').click()
    expect(await waitFor(() => new URL(page.url()).pathname === '/integrations/type/network-node')).toBe(true)
    expect(await waitFor(() => !installedOf(app).some((row) => row.id === DESK_ID))).toBe(true)
    // The record of the removed integration is gone; the records of the rows the browser ships are not its to take.
    const records: Array<{ principal: string }> = existsSync(fileOf(app, 'grants.json')) ? JSON.parse(readFileSync(fileOf(app, 'grants.json'), 'utf8')).grants : []
    expect(records.filter((record) => record.principal === DESK_PRINCIPAL)).toEqual([])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('says why Orivon turned an integration off, and gives it no switch and no way to be allowed anywhere, while Remove stays', async () => {
  const { app, chrome } = await launch({ seedProfile: (dir: string) => { seedDesk(dir) } })
  try {
    await turnOff(app, { [DESK_ID]: 'It sent addresses away.' })
    const page = await openEntry(app, chrome, DESK_ID)
    expect(await page.locator('.entry-turned-off').textContent()).toBe('Turned off by Orivon: It sent addresses away.')
    expect(await page.locator('#section-health .entry-state').count()).toBe(0)
    expect(await page.locator('#section-grants .switch').count()).toBe(0)
    expect(await page.locator('#section-uses .switch').count()).toBe(0)
    expect(await page.locator('#section-private-windows').count()).toBe(0)
    expect(await page.locator('#section-chosen .link-button').count()).toBe(0)
    expect(await texts(page, '.entry-actions .btn')).toEqual(['Remove'])
    expect(await request(page, { type: 'setState', id: DESK_ID, key: CODE, state: 'on' })).toEqual({ ok: false, reason: 'turned-off' })
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('gives a built-in the same page with its switch and no Remove, the sites that use it, and Restart for a node Orivon runs', async () => {
  const { app, chrome } = await launch()
  try {
    await registerBareSite(app, 'https://used.example', 'used')
    expect(await app.evaluate(() => (globalThis as unknown as { __orivonDevGrantCode?: unknown }).__orivonDevGrantCode !== undefined)).toBe(true)
    expect(await grantCode(app, 'https://used.example', READ, ['read'])).toEqual(['read'])
    const page = await openEntry(app, chrome, BUILT_IN_NODE)
    expect(await page.locator('h2.type-title').textContent()).toBe('Gnosis Chain light client')
    expect(await page.locator('.entry-origin').textContent()).toBe('Built in')
    expect(await texts(page, '.entry-chips .badge')).toEqual(['Network node', 'GNOSIS_NET_0_1_READONLY', 'GNOSIS_NET_0_1'])
    expect(await page.locator('#section-provides .connection').textContent()).toMatch(/^Integration L\d · Orivon$/)
    expect(await page.locator('#section-provides .verification').count()).toBe(0)
    expect(await page.locator('#section-grants').count()).toBe(0)
    expect(await page.locator('#section-updates p').textContent()).toBe('Ships with Orivon')
    expect(await page.locator('.entry-actions').count()).toBe(0)
    expect(await page.locator('#section-health .entry-state input').getAttribute('aria-label')).toMatch(/ is (on|off)$/)

    // A built-in runs in a private window unless the person says otherwise.
    const box = page.locator('#section-private-windows .private-switch input')
    expect(await box.isChecked()).toBe(true)
    expect(await page.locator('#section-private-windows').textContent()).toContain('Orivon runs it there too.')

    // A node Orivon runs on this computer can be restarted from its page.
    const restart = page.locator('#section-health').getByRole('button', { name: 'Restart' })
    expect(await restart.count()).toBe(1)
    await restart.click()
    expect(await waitFor(async () => (await restart.count()) === 1)).toBe(true)

    // The sites that use a built-in are the ones holding a code grant it answers: the Gnosis light client answers no Ethereum code, the first node does.
    const first = await openEntry(app, chrome, 'builtin:first-node')
    expect(await first.locator('.entry-origin').textContent()).toBe('Built in')
    expect(await waitFor(async () => (await texts(first, '#section-used-by .entry-site-name')).join() === 'used.example')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('reads the page of the Bitcoin node the browser ships as an installed node\'s: its rating is the Web3 Score\'s, not rated until it judges it', async () => {
  const { app, chrome } = await launchWithPackets()
  try {
    const page = await openEntry(app, chrome, `${NODES_ORIGIN}#${BITCOIN_DECLARATION_ID}`)
    expect(await page.locator('h2.type-title').textContent()).toBe('mempool.space (Bitcoin)')
    expect(await page.locator('#section-provides .connection').textContent()).toBe('Integration not rated')
    // An added row like any other: the person may remove it.
    expect(await texts(page, '.entry-actions .btn')).toEqual(['Remove'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('reads the page of the THORChain node the browser comes with as an installed node\'s, rated as one is, and removable', async () => {
  const { app, chrome } = await launchWithPackets()
  try {
    const page = await openEntry(app, chrome, THORNODE_ROW_ID)
    expect(await page.locator('h2.type-title').textContent()).toBe('THORNode (Nine Realms, Liquify)')
    expect(await page.locator('#section-provides .connection').textContent()).toBe('Integration not rated')
    // An added row like any other: the person may remove it.
    expect(await texts(page, '.entry-actions .btn')).toEqual(['Remove'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('reads the answer to Allow in private windows in a private window and changes nothing there', async () => {
  const home: { dir: string } = { dir: '' }
  const { app, chrome } = await launch({ args: ['--orivon-private'], seedProfile: (dir: string) => { home.dir = dir; seedDesk(dir, {}, [DESK_ID]) } })
  try {
    const page = await openEntry(app, chrome, DESK_ID)
    expect(await page.locator('#section-private-windows .private-switch').count()).toBe(0)
    expect(await page.locator('#section-private-windows .private-state').textContent()).toBe('Allowed in private windows')
    expect(await page.locator('#section-private-windows .change-elsewhere').textContent()).toBe('Change this in a normal window.')
    expect(await page.locator('.entry-actions').count()).toBe(0)

    expect(await request(page, { type: 'setPrivateWindows', id: DESK_ID, allowed: false })).toEqual({ ok: false, reason: 'private-session' })
    expect(await request(page, { type: 'setPrivateWindows', id: BUILT_IN_NODE, allowed: false })).toEqual({ ok: false, reason: 'private-session' })
    expect(await request(page, { type: 'remove', id: DESK_ID })).toEqual({ ok: false, reason: 'private-session' })
    expect(JSON.parse(readFileSync(join(home.dir, 'integrations', 'installed.json'), 'utf8')).entries.find((row: { id: string }) => row.id === DESK_ID).privateWindows).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
