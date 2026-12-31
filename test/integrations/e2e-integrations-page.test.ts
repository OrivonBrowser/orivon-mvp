// orivon://settings/integrations in the running shell: the index of the section's places with their counts and Settings' one line for it
// (the flow from the line to the index, a place and back by the link and by Back, by the keyboard alone, and the dot), the built-ins listed under their key
// and in their order with no way to remove one, a drag by the grip that keeps the order across a relaunch, Escape in the
// middle of a drag, a change from elsewhere that waits for the drop, Alt+Up / Alt+Down on a grip, Make default, back to the
// built-in, the two presses a removal takes, and a private window, which lists what runs there and moves rows for itself
// alone. The rows are described through the dev hook, as the browser describes its built-ins at start, under a code the
// browser ships no provider of, so the specs' rows stand alone in their group.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integrations-page.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Locator, Page } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, closeElectron, mainOutput, profileDirOf } from '../support/launch-electron.mjs'
import { REAL_IPFS_NODE } from '../support/launch-env.mjs'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { NODES_ORIGIN } from '../../src/packages/nodes/integration/declaration.js'
import type { Integration } from '../../src/contracts/index.js'
import { codeGrantStorageFor } from '../../src/broker/grants/node-code-grant-storage.js'
import { REVOCATION_FORMAT } from '../../src/integrations/revocations.js'
import { ALL_BUILT_INS, backLink, builtIn, chooseCode, CODE, countHeld, describeBuiltIns, dragBefore, FEEDS, indexRow, installedRow, MINE, namesUnder, openFromIndex, openIntegrations, openPlace, pressArmed, pressRowMenu, redraw, seedInstalled, servedNamesUnder, sidebarDots, SITE, turnOff } from '../support/integrations-page-support.js'
import { withoutPackets } from '../support/preinstalled-packets.js'
import { launchShell, startServer, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { delay, waitFor } from '../support/smoke-helpers.mjs'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

type Launch = Parameters<typeof launchShell>[0]

async function launch (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> {
  const shell = await launchShell(options)
  await describeBuiltIns(shell.app, ALL_BUILT_INS)
  return shell
}

/** The listing of a launch the build's packets are left out of: the rows the spec describes and seeds are the only rows of their group, so the group's order and what a drag does to it are theirs alone. */
const noPackets = withoutPackets()
afterAll(() => { noPackets.dispose() })
const launchAlone = async (options: Launch = {}): Promise<{ app: ElectronApplication, chrome: Page }> => await launch({ ...options, env: { ...options.env, ...noPackets.env } })

const withMine = { seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(MINE, CODE)]) } }
const MINE_PRINCIPAL = integrationPrincipal(SITE, 'mine') ?? ''
const withMineGranted = {
  seedProfile: (dir: string) => {
    seedInstalled(dir, [installedRow(MINE, CODE)])
    codeGrantStorageFor(dir, false).write(MINE_PRINCIPAL, [{ code: 'BTC_NET_0_1', group: 'read', grantedAt: 1, askedAtInstall: true }])
  }
}

/** The place the specs list their built-ins under, which the bare address does not open: it is the index. The Nodes page draws one code's providers at a time: the address chooses the feeds' code. */
const NODES = `/type/network-node?code=${CODE}`
const indexLabels = async (page: Page): Promise<string[]> => await page.locator('a.index-row .index-label').allTextContents()
const feedsGroup = (page: Page) => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: FEEDS }) })
const positions = async (page: Page): Promise<string[]> => await feedsGroup(page).locator('.irow .row-pos').allTextContents()
const saidTo = async (page: Page): Promise<string> => (await page.locator('p[aria-live="polite"]').textContent()) ?? ''
const row = (page: Page, name: string) => page.locator('.irow', { hasText: name })
const orderIs = async (page: Page, ...names: string[]): Promise<boolean> => await waitFor(async () => (await namesUnder(page, FEEDS)).join() === names.join())

/** Opens the menu of a row and reads its items; the caller closes it. */
async function menuOf (page: Page, name: string): Promise<string[]> {
  await pressRowMenu(row(page, name))
  await page.locator('.row-menu .row-menu-item').first().waitFor()
  return await page.locator('.row-menu .row-menu-item').allTextContents()
}

const request = async (page: Page, command: object): Promise<unknown> =>
  await page.evaluate(async (body) => await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', body), command)

it('lists the types with their counts in the index, and the built-ins of one under their key, in their order, with no way to remove one', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openIntegrations(app, chrome)
    expect(await indexLabels(page)).toEqual(['Nodes', 'Name resolution', 'Loading', 'Scores', 'Tunnel', 'Catalogue', 'Search', 'Dashboard', 'Link schemes', 'Protocols', 'AI agent', 'Payments', 'Standards', 'Accounts', 'Crypto', 'Address lists', 'Extensions', 'Libraries', 'Unpacked', 'Health'])
    expect(await page.locator('.type-title').count()).toBe(0)
    expect(await indexRow(page, 'Nodes').locator('.index-count').textContent()).toBe(String(await countHeld(app, 'network-node')))
    expect(await indexRow(page, 'Dashboard').locator('.index-count').textContent()).toBe(String(await countHeld(app, 'dashboard')))
    expect(await indexRow(page, 'Loading').locator('.index-count').count()).toBe(0)
    expect(await page.locator('ul.index-list').count()).toBe(2)
    // Health's tile says it needs the person in words beside the dot, so the row is named by its label.
    expect(await page.locator('ul.index-list').nth(1).locator('a.index-row .index-label').allTextContents()).toEqual(['Health'])
    await openFromIndex(page, 'Nodes')
    expect(await page.locator('.nav-item.current .nav-label').textContent()).toBe('Integrations')
    expect(await page.locator('.nav-item').filter({ hasText: 'Nodes' }).count()).toBe(0)
    // A type's list is headed by its own frame, so the section's heading is left out above it; the way back names where the person is.
    expect(await page.locator('.integrations-head').isHidden()).toBe(true)
    expect(await page.locator('.integrations-body .crumb').textContent()).toBe('Integrations/Nodes')
    expect(await page.locator('.type-count').textContent()).toBe(String(await countHeld(app, 'network-node')))
    expect(await page.locator('.type-frame .add-from-site').isVisible()).toBe(true)
    expect(await page.locator('.type-title').textContent()).toBe('Nodes')
    expect(await page.locator('.type-blurb').textContent()).toBe('Nodes reach blockchains, storage networks and price feeds for your sites. They are listed by what they do. The first one that answers is used.')

    // The prices node the browser adds at a profile's first start holds a row of its own under each price code, an added row like any other and served by no other row. A launch is given its first
    // window once the packets are added, so the row is there before this spec describes its built-ins and stands above them: the rows are read by name, whichever place the group gives each.
    const PRICES = 'Chainlink prices'
    expect([...await namesUnder(page, FEEDS)].sort()).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed', PRICES].sort())
    expect(await positions(page)).toEqual(['1', '2', '3', '4'])
    const held = await feedsGroup(page).locator('.irow:not(.served-row)').evaluateAll((items) => items.map((item) => ({ name: item.querySelector('.row-name')?.textContent ?? '', origin: item.querySelector('.row-origin')?.textContent ?? '', health: item.querySelector('.row-health')?.textContent ?? '' })))
    expect(held.filter((each) => each.name !== PRICES).map((each) => each.name)).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed'])
    expect(held.filter((each) => each.name !== PRICES).map((each) => [each.origin, each.health])).toEqual([['Built in', 'Working'], ['Built in', 'Working'], ['Built in', 'Working']])
    const prices = held.filter((each) => each.name === PRICES)
    expect(prices.map((each) => each.origin)).toEqual([new URL(NODES_ORIGIN).host])
    expect(prices[0]?.health).not.toBe('Working')
    expect(await servedNamesUnder(page, FEEDS)).toEqual([])
    expect(await row(page, 'Alpha feed').locator('.switch input').getAttribute('aria-label')).toBe('Alpha feed is on')

    // A code the browser knows a module for is listed with the rows that serve it, whichever key they are stored under: the Bitcoin node of
    // BTC_NET_0_1 serves the read-only profile too. Switched off under its own code, it serves nothing, so the profile's code, drawn again, has
    // no provider; switched on, it is the one row there again.
    const profile = 'Bitcoin network \u00b7 BTC_NET_0_1_READONLY'
    const group = (heading: string | RegExp) => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })
    const served = group(profile)
    expect(await servedNamesUnder(page, profile)).toEqual(['mempool.space (Bitcoin)'])
    expect(await namesUnder(page, profile)).toEqual([])
    expect(await served.locator('.empty-key').count()).toBe(0)
    await chooseCode(page, 'BTC_NET_0_1')
    const nodeSwitch = group(/BTC_NET_0_1$/).locator('.irow', { hasText: 'mempool.space' }).locator('.switch')
    await nodeSwitch.click()
    expect(await waitFor(async () => (await group(/BTC_NET_0_1$/).locator('.irow', { hasText: 'mempool.space' }).locator('.row-health').textContent()) === 'Off')).toBe(true)
    expect(await waitFor(async () => (await servedNamesUnder(page, profile)).length === 0)).toBe(true)
    expect(await served.locator('.empty-key').count()).toBe(1)
    await chooseCode(page, 'BTC_NET_0_1')
    await nodeSwitch.click()
    expect(await waitFor(async () => (await servedNamesUnder(page, profile)).join() === 'mempool.space (Bitcoin)')).toBe(true)
    expect(await served.locator('.irow.served-row:not(.off)').count()).toBe(1)

    // A built-in's menu names where it can move, and has no Remove: a row has a way to the top unless it is the first of its group and a way to the bottom unless it is the last.
    await chooseCode(page, CODE)
    const places = await namesUnder(page, FEEDS)
    for (const name of ['Alpha feed', 'Beta feed']) {
      const at = places.indexOf(name)
      expect(await menuOf(page, name)).toEqual(['Details', ...at > 0 ? ['Move to top'] : [], ...at < places.length - 1 ? ['Move to bottom'] : []])
      await page.keyboard.press('Escape')
    }
    expect(await page.locator('.row-menu').count()).toBe(0)

    expect(await page.locator('.add-from-site').isVisible()).toBe(true)
    expect(await page.getByRole('button', { name: 'Add from a site…' }).isVisible()).toBe(true)
    expect(await page.locator('.banner.info').isVisible()).toBe(false)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps a copy that serves a group in it when its switch turns it off, drawn as off with the keyboard on that switch, until the page is opened again', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openIntegrations(app, chrome, NODES)
    const profile = 'Bitcoin network \u00b7 BTC_NET_0_1_READONLY'
    const group = (heading: string | RegExp) => page.locator('section.group', { has: page.locator('h3.group-head', { hasText: heading }) })
    const served = group(profile)
    const copy = served.locator('.irow.served-row', { hasText: 'mempool.space' })
    // The row is stored under BTC_NET_0_1, whose providers are not drawn while the profile's are: its state is read from the registry.
    const homeRow = async (): Promise<{ id: string, state: string }> => {
      const rows = ((await request(page, { type: 'list' })) as { rows: Array<{ id: string, key: string, name: string, state: string }> }).rows
      return rows.find((each) => each.key === 'BTC_NET_0_1' && each.name.startsWith('mempool.space')) as { id: string, state: string }
    }
    const onCopySwitch = async (): Promise<boolean> => await copy.locator('.switch input').evaluate((each) => each === document.activeElement)
    expect(await servedNamesUnder(page, profile)).toEqual(['mempool.space (Bitcoin)'])

    // Switched off by the keyboard in the group it serves: the row stays, drawn as off, and the keyboard is still on its switch.
    await copy.locator('.switch input').focus()
    await page.keyboard.press('Space')
    expect(await waitFor(async () => (await copy.locator('.row-health').textContent()) === 'Off')).toBe(true)
    expect(await waitFor(onCopySwitch)).toBe(true)
    expect(await copy.locator('.switch input').getAttribute('aria-label')).toBe('mempool.space (Bitcoin) is off')
    expect(await copy.evaluate((each) => each.classList.contains('off'))).toBe(true)
    expect(await copy.locator('.drag-grip').count()).toBe(0)
    expect(await served.locator('.empty-key').count()).toBe(0)
    // It is the one stored row: the registry holds it as off under its own key too.
    expect((await homeRow()).state).toBe('off')

    // Switched on again in place, it is the row it was, and the keyboard has not moved.
    await page.keyboard.press('Space')
    // The browser flips the copy's checkbox at once; only the redraw takes the row's off look away, reads it as on and switches the row under its own key on.
    const redrawnOn = async (): Promise<boolean> => (await copy.locator('.row-health').textContent()) !== 'Off' && !(await copy.evaluate((each) => each.classList.contains('off'))) && (await homeRow()).state === 'on'
    expect(await waitFor(redrawnOn)).toBe(true)
    expect(await copy.locator('.switch input').isChecked()).toBe(true)
    expect(await onCopySwitch()).toBe(true)
    expect(await servedNamesUnder(page, profile)).toEqual(['mempool.space (Bitcoin)'])
    expect((await homeRow()).state).toBe('on')

    // Off once more, it stays through a change to another row, and is gone when the page is opened again.
    await page.keyboard.press('Space')
    expect(await waitFor(async () => (await copy.locator('.row-health').textContent()) === 'Off')).toBe(true)
    await request(page, { type: 'setState', id: 'builtin:alpha-feed', key: CODE, state: 'off' })
    // Alpha feed's code is not the one drawn, so the change is read from the registry.
    const alphaState = async (): Promise<string | undefined> => (((await request(page, { type: 'list' })) as { rows: Array<{ id: string, key: string, state: string }> }).rows.find((each) => each.id === 'builtin:alpha-feed' && each.key === CODE))?.state
    expect(await waitFor(async () => (await alphaState()) === 'off')).toBe(true)
    expect(await servedNamesUnder(page, profile)).toEqual(['mempool.space (Bitcoin)'])
    await redraw(page)
    expect(await waitFor(async () => (await served.locator('.empty-key span').textContent()) === 'Nobody provides this yet')).toBe(true)
    expect(await servedNamesUnder(page, profile)).toEqual([])
    expect(await served.getByRole('button', { name: /^Find one/ }).count()).toBe(1)
    expect((await homeRow()).state).toBe('off')

    // Switched on under its own key, it serves the profile again and is listed; off again, it stays in the profile's group until that place is left.
    const { id } = await homeRow()
    await request(page, { type: 'setState', id, key: 'BTC_NET_0_1', state: 'on' })
    expect(await waitFor(async () => (await servedNamesUnder(page, profile)).join() === 'mempool.space (Bitcoin)')).toBe(true)
    await request(page, { type: 'setState', id, key: 'BTC_NET_0_1', state: 'off' })
    expect(await waitFor(async () => (await copy.locator('.row-health').textContent()) === 'Off')).toBe(true)
    await openPlace(page, 'Nodes')
    expect(await waitFor(async () => (await servedNamesUnder(page, profile)).length === 0)).toBe(true)
    expect(await served.locator('.empty-key').count()).toBe(1)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row by a pointer drag of its grip, and the order is the same after a relaunch', async () => {
  const first = await launchAlone()
  let profile = ''
  try {
    const page = await openIntegrations(first.app, first.chrome, NODES)
    await dragBefore(page, 'Gamma feed', 'Alpha feed')
    expect(await row(page, 'Gamma feed').evaluate((each) => each.classList.contains('drag-lifted'))).toBe(true)
    expect(await feedsGroup(page).locator('.drop-line:not([hidden])').count()).toBe(1)
    await page.mouse.up()
    expect(await orderIs(page, 'Gamma feed', 'Alpha feed', 'Beta feed')).toBe(true)
    expect(await positions(page)).toEqual(['1', '2', '3'])
    expect(await page.locator('.drag-lifted').count()).toBe(0)
    profile = profileDirOf(first.app) ?? ''
    const file = join(profile, 'integrations', 'builtins.json')
    expect(await waitFor(() => existsSync(file) && JSON.parse(readFileSync(file, 'utf8')).entries.some((entry: { id: string, order: number }) => entry.id === 'builtin:gamma-feed' && entry.order === 0))).toBe(true)
  } finally {
    await closeElectron(first.app, { keepProfile: true })
  }
  const second = await launchAlone({ reuseProfile: profile })
  try {
    const page = await openIntegrations(second.app, second.chrome, NODES)
    expect(await namesUnder(page, FEEDS)).toEqual(['Gamma feed', 'Alpha feed', 'Beta feed'])
    expect(mainOutput(second.app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(second.app)
  }
}, QA_TEST_TIMEOUT_MS * 2)

it('puts everything back on Escape in the middle of a drag, and holds a change from elsewhere until the drop', async () => {
  const { app, chrome } = await launchAlone()
  try {
    const page = await openIntegrations(app, chrome, NODES)
    await dragBefore(page, 'Beta feed', 'Alpha feed')
    await page.keyboard.press('Escape')
    await page.mouse.up()
    expect(await page.locator('.drag-lifted').count()).toBe(0)
    expect(await namesUnder(page, FEEDS)).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed'])

    // A node of the page is marked and a built-in is described meanwhile: the page does not draw again under the pointer.
    await dragBefore(page, 'Gamma feed', 'Alpha feed')
    await row(page, 'Gamma feed').evaluate((each) => { each.setAttribute('data-marked', 'yes') })
    await describeBuiltIns(app, [...ALL_BUILT_INS, builtIn('Late feed', 'network-node', CODE)])
    await delay(800)
    expect(await row(page, 'Gamma feed').evaluate((each) => each.getAttribute('data-marked') === 'yes' && each.classList.contains('drag-lifted'))).toBe(true)
    expect(await row(page, 'Late feed').count()).toBe(0)
    await page.mouse.up()
    expect(await orderIs(page, 'Gamma feed', 'Alpha feed', 'Beta feed', 'Late feed')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws again for a change none of its rows shows, and the rows it already has stay the same elements', async () => {
  const { app, chrome } = await launchAlone()
  try {
    const page = await openIntegrations(app, chrome, NODES)
    const names = ['Alpha feed', 'Beta feed', 'Gamma feed']
    expect(await namesUnder(page, FEEDS)).toEqual(names)
    // Tag each row and the list's frame: a draw makes the frame again, and a row that keeps its element keeps its tag.
    await page.evaluate((wanted) => {
      for (const element of document.querySelectorAll<HTMLElement>('.irow')) {
        if (wanted.some((name) => element.textContent?.includes(name) === true)) element.dataset['kept'] = 'yes'
      }
      document.querySelector('.nodes')?.setAttribute('data-drawn', 'before')
    }, names)
    // The Scores switch is on the Scores list: no network node shows it, but main announces its change to the whole section.
    const mixed = ((await request(page, { type: 'list' })) as { scoreMix?: boolean }).scoreMix === true
    expect(await request(page, { type: 'setScoreMix', on: !mixed })).toEqual({ ok: true })
    expect(await waitFor(async () => await page.locator('.nodes').getAttribute('data-drawn') === null)).toBe(true)
    for (const name of names) expect(await row(page, name).getAttribute('data-kept')).toBe('yes')
    expect(await namesUnder(page, FEEDS)).toEqual(names)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('holds a change from elsewhere from the press on a grip, before the pointer has moved far enough to drag', async () => {
  const { app, chrome } = await launchAlone()
  try {
    const page = await openIntegrations(app, chrome, NODES)
    const grip = row(page, 'Gamma feed').locator('.drag-grip')
    await row(page, 'Gamma feed').evaluate((each) => { each.scrollIntoView({ block: 'nearest' }) })
    const box = await grip.boundingBox()
    if (box === null) throw new Error('the list is not drawn')
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.down()
    await row(page, 'Gamma feed').evaluate((each) => { each.setAttribute('data-marked', 'yes') })
    await describeBuiltIns(app, [...ALL_BUILT_INS, builtIn('Late feed', 'network-node', CODE)])
    await delay(800)
    expect(await row(page, 'Gamma feed').getAttribute('data-marked')).toBe('yes')
    expect(await row(page, 'Late feed').count()).toBe(0)
    await page.mouse.up()
    expect(await orderIs(page, 'Alpha feed', 'Beta feed', 'Gamma feed', 'Late feed')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('moves a row with Alt+Up and Alt+Down on its grip, keeps the keyboard there and says where the row went', async () => {
  const { app, chrome } = await launchAlone()
  try {
    const page = await openIntegrations(app, chrome, NODES)
    await row(page, 'Gamma feed').locator('.drag-grip').focus()
    await page.keyboard.press('Alt+ArrowUp')
    expect(await orderIs(page, 'Alpha feed', 'Gamma feed', 'Beta feed')).toBe(true)
    expect(await waitFor(async () => (await saidTo(page)) === 'Gamma feed moved to 2 of 3')).toBe(true)
    expect(await waitFor(async () => await page.evaluate(() => (document.activeElement as HTMLElement | null)?.dataset['focus'] ?? '') === 'builtin:gamma-feed\nBTC_PRICE_0_1:grip')).toBe(true)
    await page.keyboard.press('Alt+ArrowUp')
    expect(await orderIs(page, 'Gamma feed', 'Alpha feed', 'Beta feed')).toBe(true)
    await page.keyboard.press('Alt+ArrowUp')
    expect(await waitFor(async () => (await saidTo(page)) === 'Gamma feed is already first')).toBe(true)
    await page.keyboard.press('Alt+ArrowDown')
    expect(await orderIs(page, 'Alpha feed', 'Gamma feed', 'Beta feed')).toBe(true)
    expect(await positions(page)).toEqual(['1', '2', '3'])

    // The menu moves a row too.
    await pressRowMenu(row(page, 'Alpha feed'))
    await page.getByRole('menuitem', { name: 'Move to bottom' }).click()
    expect(await orderIs(page, 'Gamma feed', 'Beta feed', 'Alpha feed')).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('switches a row off and on, goes back to the built-in on a second press, and makes another dashboard the default', async () => {
  const { app, chrome } = await launchAlone(withMine)
  try {
    const page = await openIntegrations(app, chrome, NODES)
    expect(await namesUnder(page, FEEDS)).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed', 'My feed'])
    expect(await row(page, 'My feed').locator('.row-origin').textContent()).toBe('site.example')
    // Nothing to go back to while every built-in is on and first.
    expect(await feedsGroup(page).locator('.back-to').count()).toBe(0)

    await row(page, 'Alpha feed').locator('.switch').click()
    expect(await waitFor(async () => (await row(page, 'Alpha feed').locator('.row-health').textContent()) === 'Off')).toBe(true)
    expect(await row(page, 'Alpha feed').evaluate((each) => each.classList.contains('off'))).toBe(true)
    // The PATH strip over the group reads the same change: Alpha is skipped and Beta answers.
    const strip = page.locator('.nodes > .path-strip')
    expect(await waitFor(async () => ((await strip.getAttribute('aria-label')) ?? '').endsWith('answered by Beta feed.'))).toBe(true)
    expect(await strip.locator('.path-chip.skipped').getAttribute('title')).toBe('Alpha feed is off')
    const back = feedsGroup(page).locator('.back-to')
    expect(await back.textContent()).toBe('Back to built-in')
    await back.click()
    expect(await back.textContent()).toBe('Press again to go back to the built-in')
    expect(await row(page, 'Alpha feed').locator('.row-health').textContent()).toBe('Off')
    await back.click()
    expect(await waitFor(async () => (await row(page, 'Alpha feed').locator('.row-health').textContent()) === 'Working')).toBe(true)
    expect(await feedsGroup(page).locator('.back-to').count()).toBe(0)
    expect(await waitFor(async () => ((await strip.getAttribute('aria-label')) ?? '').endsWith('answered by Alpha feed.'))).toBe(true)
    expect(await strip.locator('.path-chip.skipped').count()).toBe(0)

    await openPlace(page, 'Dashboard')
    expect(await page.locator('.type-title').textContent()).toBe('Dashboard')
    expect(new URL(page.url()).pathname).toBe('/integrations/type/dashboard')
    expect(await row(page, 'Calm tab').getByRole('button', { name: 'Make Calm tab the default' }).count()).toBe(1)
    await row(page, 'Calm tab').getByRole('button', { name: 'Make Calm tab the default' }).click()
    expect(await waitFor(async () => (await row(page, 'Calm tab').locator('.default-badge').count()) === 1)).toBe(true)
    expect(await row(page, 'Quiet tab').getByRole('button', { name: 'Make Quiet tab the default' }).count()).toBe(1)
    expect(await page.locator('.default-badge').count()).toBe(1)
    expect(await row(page, 'Calm tab').locator('.row-pos').count()).toBe(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('removes an installed integration on a second press and its record with it, and never removes a built-in', async () => {
  const { app, chrome } = await launchAlone(withMineGranted)
  try {
    const page = await openIntegrations(app, chrome, NODES)
    const userData = await app.evaluate(({ app: electron }) => electron.getPath('userData'))
    const principal = MINE_PRINCIPAL
    // The integration holds a code grant of its own; removing it takes the grant with it.
    expect((codeGrantStorageFor(userData, false).read(principal) ?? []).length).toBe(1)
    expect(await menuOf(page, 'My feed')).toEqual(['Details', 'Move to top', 'Remove'])
    await page.getByRole('menuitem', { name: 'Remove' }).click()
    const confirm = page.getByRole('button', { name: 'Confirm removing My feed' })
    expect(await confirm.textContent()).toBe('Press again to remove')

    // The armed button waits through a redraw from elsewhere.
    await describeBuiltIns(app, [...ALL_BUILT_INS, builtIn('Late feed', 'network-node', CODE)])
    expect(await waitFor(async () => (await namesUnder(page, FEEDS)).includes('Late feed'))).toBe(true)
    expect(await confirm.count()).toBe(1)
    await pressArmed(confirm)
    expect(await waitFor(async () => !(await namesUnder(page, FEEDS)).includes('My feed'))).toBe(true)
    expect(JSON.parse(readFileSync(join(userData, 'integrations', 'installed.json'), 'utf8')).entries).toEqual([])
    expect(codeGrantStorageFor(userData, false).read(principal) ?? []).toEqual([])
    expect((await namesUnder(page, FEEDS)).slice(0, 3)).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed'])

    // A built-in has no Remove to press, and the command refuses it all the same.
    expect((await menuOf(page, 'Alpha feed')).includes('Remove')).toBe(false)
    await page.keyboard.press('Escape')
    expect(await request(page, { type: 'remove', id: 'builtin:alpha-feed' })).toEqual({ ok: false, reason: 'built-in' })
    expect(await namesUnder(page, FEEDS)).toContain('Alpha feed')
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

const BETA_REASON = 'Its provider was compromised and sent every address it was asked about to a server nobody had named.'

it('reads a row Orivon turned off with the reason, offers it no switch, and removes an installed one on a second press', async () => {
  const MINE_ID = 'https://site.example#mine'
  const { app, chrome } = await launchAlone(withMine)
  try {
    const page = await openIntegrations(app, chrome, NODES)
    await turnOff(app, { [MINE_ID]: 'It sent addresses away.', 'builtin:beta-feed': BETA_REASON })
    await redraw(page)

    expect(await row(page, 'My feed').locator('.row-health').textContent()).toBe('Turned off by Orivon: It sent addresses away.')
    expect(await row(page, 'My feed').locator('.switch').count()).toBe(0)
    expect(await row(page, 'My feed').getByRole('button', { name: 'Remove My feed' }).count()).toBe(1)
    expect(await menuOf(page, 'My feed')).toEqual(['Details', 'Move to top'])
    await page.keyboard.press('Escape')

    // A built-in Orivon turned off stays: it has the words and no switch, and nothing to remove it with.
    expect(await row(page, 'Beta feed').locator('.row-health').textContent()).toBe(`Turned off by Orivon: ${BETA_REASON}`)
    // A reason over sixty characters takes a line of its own under the name, inside the row.
    const beta = await row(page, 'Beta feed').evaluate((el) => {
      const box = el.getBoundingClientRect()
      const at = (selector: string): DOMRect => (el.querySelector(selector) as HTMLElement).getBoundingClientRect()
      const health = el.querySelector('.row-health') as HTMLElement
      const control = el.querySelector('.row-control, .btn.icon') as HTMLElement | null
      const controlBox = control?.getBoundingClientRect()
      return {
        long: health.classList.contains('long'),
        belowName: at('.row-health').top >= at('.row-main').bottom,
        controlInside: controlBox === undefined || (controlBox.left >= box.left && controlBox.right <= box.right && controlBox.bottom <= box.bottom),
        padding: getComputedStyle(health).paddingLeft
      }
    })
    expect(beta).toEqual({ long: true, belowName: true, controlInside: true, padding: '4px' })
    expect(await row(page, 'Beta feed').locator('.switch').count()).toBe(0)
    expect(await row(page, 'Beta feed').getByRole('button', { name: /^Remove/ }).count()).toBe(0)
    expect(await menuOf(page, 'Beta feed')).toEqual(['Details', 'Move to top', 'Move to bottom'])
    await page.keyboard.press('Escape')
    expect(await row(page, 'Alpha feed').locator('.switch').count()).toBe(1)

    // Main refuses what the page does not offer.
    expect(await request(page, { type: 'setState', id: MINE_ID, key: CODE, state: 'on' })).toEqual({ ok: false, reason: 'turned-off' })
    expect(await request(page, { type: 'setState', id: 'builtin:beta-feed', key: CODE, state: 'on' })).toEqual({ ok: false, reason: 'turned-off' })

    await row(page, 'My feed').getByRole('button', { name: 'Remove My feed' }).click()
    const confirm = row(page, 'My feed').getByRole('button', { name: 'Confirm removing My feed' })
    expect(await confirm.textContent()).toBe('Press again to remove')
    expect(await row(page, 'My feed').locator('.btn.icon').count()).toBe(1)
    await pressArmed(confirm)
    expect(await waitFor(async () => !(await namesUnder(page, FEEDS)).includes('My feed'))).toBe(true)
    expect(await namesUnder(page, FEEDS)).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('reads a row the real revocation list turned off as turned off by Orivon, with Remove and no switch', async () => {
  const reason = 'It sent addresses away.'
  const body = JSON.stringify({ format: REVOCATION_FORMAT, issued: new Date(Math.floor(Date.now() / 1000) * 1000).toISOString(), entries: [{ kind: 'origin', value: SITE, reason }] })
  const server = await startServer((req, res) => {
    if (req.url !== '/revocations.json') { res.writeHead(404).end(); return }
    res.writeHead(200, { 'content-type': 'application/json' }).end(body)
  })
  const { app, chrome } = await launchAlone({ ...withMine, env: { ORIVON_TEST_REVOCATIONS_URL: `${server.origin}/revocations.json` } })
  try {
    const page = await openIntegrations(app, chrome, NODES)
    expect(await waitFor(async () => (await row(page, 'My feed').locator('.row-health').textContent()) === `Turned off by Orivon: ${reason}`, 30_000)).toBe(true)
    expect(await row(page, 'My feed').locator('.switch').count()).toBe(0)
    expect(await row(page, 'My feed').getByRole('button', { name: 'Remove My feed' }).count()).toBe(1)
  } finally {
    await closeElectron(app)
    await server.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('lists what runs in a private window under the words that say why nothing is added or removed there, and moves rows for that window only', async () => {
  const files = ['builtins.json', 'installed.json']
  const readHome = (home: string): Array<string | undefined> => files.map((name) => existsSync(join(home, 'integrations', name)) ? readFileSync(join(home, 'integrations', name), 'utf8') : undefined)
  let home = ''
  const { app, chrome } = await launch({ args: ['--orivon-private'], seedProfile: (dir: string) => { home = dir; seedInstalled(dir, [installedRow(MINE, CODE)], ['https://site.example#mine']) } })
  try {
    const before = readHome(home)
    const page = await openIntegrations(app, chrome, NODES)
    expect(await page.locator('.banner.info').textContent()).toBe('Integrations are added, removed and allowed in a normal window.')
    expect(await namesUnder(page, FEEDS)).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed', 'My feed'])
    expect(await page.locator('.add-from-site').isVisible()).toBe(false)
    expect(await menuOf(page, 'My feed')).toEqual(['Details', 'Move to top'])
    await page.keyboard.press('Escape')

    await row(page, 'My feed').locator('.drag-grip').focus()
    await page.keyboard.press('Alt+ArrowUp')
    expect(await orderIs(page, 'Alpha feed', 'Beta feed', 'My feed', 'Gamma feed')).toBe(true)
    await row(page, 'Beta feed').locator('.switch').click()
    expect(await waitFor(async () => (await row(page, 'Beta feed').locator('.row-health').textContent()) === 'Off')).toBe(true)

    expect(await request(page, { type: 'remove', id: 'https://site.example#mine' })).toEqual({ ok: false, reason: 'private-session' })
    expect(await request(page, { type: 'remove', id: 'builtin:alpha-feed' })).toEqual({ ok: false, reason: 'private-session' })

    // A row Orivon turned off is told in words there too, and there is nothing to remove it with.
    await turnOff(app, { 'https://site.example#mine': 'It sent addresses away.' })
    await redraw(page)
    expect(await row(page, 'My feed').locator('.row-health').textContent()).toBe('Turned off by Orivon: It sent addresses away.')
    expect(await row(page, 'My feed').locator('.switch').count()).toBe(0)
    expect(await row(page, 'My feed').getByRole('button', { name: /^Remove/ }).count()).toBe(0)
    await delay(1000)
    expect(readHome(home)).toEqual(before)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

/** Whether the browser decoded the image: a file the page may not load, or one that is not there, has no width. */
const drawn = async (image: Locator): Promise<boolean> =>
  await waitFor(async () => await image.evaluate((element) => (element as HTMLImageElement).complete && (element as HTMLImageElement).naturalWidth > 0))

it('draws the mark a built-in names beside its name, on its row and on its own page, and the letter tile when this build bundles no such mark', async () => {
  const { app, chrome } = await launchAlone()
  try {
    // One mark is a small PNG the build inlines, one an id nothing bundles, and one a small SVG, inlined as a data URL of its own type.
    await describeBuiltIns(app, [
      { ...builtIn('Alpha feed', 'network-node', CODE), icon: 'orivon' },
      { ...builtIn('Beta feed', 'network-node', CODE), icon: 'not-bundled' },
      { ...builtIn('Gamma feed', 'network-node', CODE), icon: 'ethereum' }
    ])
    const page = await openIntegrations(app, chrome, NODES)
    expect(await namesUnder(page, FEEDS)).toEqual(['Alpha feed', 'Beta feed', 'Gamma feed'])
    expect(await drawn(row(page, 'Alpha feed').locator('img.row-tile.service-mark'))).toBe(true)
    expect(await drawn(row(page, 'Gamma feed').locator('img.row-tile.service-mark'))).toBe(true)
    expect(await row(page, 'Beta feed').locator('img').count()).toBe(0)
    expect(await row(page, 'Beta feed').locator('.row-tile.letter-tile').textContent()).toBe('B')
    expect(await row(page, 'Alpha feed').locator('.row-tile').getAttribute('aria-hidden')).toBe('true')

    await row(page, 'Alpha feed').locator('a.row-name').click()
    await page.waitForSelector('.entry-title')
    expect(await drawn(page.locator('.entry-title img.row-tile.service-mark'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('draws the uses line on the name resolver and on the Crypto rows as it does under Nodes', async () => {
  const { app, chrome } = await launch()
  try {
    // The e2e build starts the Ethereum package's row off, so nothing answers the code, and the line says so as the status of the row does. The resolver reads only, so it uses the read code and nothing of the person's keys or network code.
    const names = await openIntegrations(app, chrome, '/type/name-resolution')
    expect(await row(names, "Orivon's ENS resolver").locator('.row-uses').allTextContents()).toEqual(['Uses ETH_NET_0_1_READONLY: nothing answers it'])
    expect(await row(names, "Orivon's ENS resolver").locator('.row-uses .uses-warn').count()).toBe(1)
    await names.close()
    const crypto = await openIntegrations(app, chrome, '/type/crypto')
    await crypto.waitForSelector('.irow')
    // The Ethereum Crypto is also listed, as a row it serves, under the code of the plan group: the row of its own code is the one read.
    expect(await crypto.locator('.irow:not(.served-row)', { hasText: 'Orivon Ethereum' }).locator('.row-uses').allTextContents()).toEqual(['Uses ETH_NET_0_1_READONLY: nothing answers it, SEPOLIA_NET_0_1_READONLY when there is one, HOODI_NET_0_1_READONLY when there is one, ETH_PRICE_0_1 when there is one'])
    expect(await row(crypto, 'Orivon Bitcoin').locator('.row-uses').allTextContents()).toEqual(['Uses BTC_NET_0_1_READONLY when there is one, BTC_PRICE_0_1 when there is one'])
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

const SECTION = 'orivon://settings/integrations'
/** An installed node that calls a code nothing answers, so it cannot answer until the person acts: Health holds a card for it. */
const NEEDY: Integration = { ...MINE, uses: [{ code: 'XMR_0_1', why: 'Pays in Monero' }] }
/** The page's history moves one entry, as the browser's back button moves it. */
const back = async (page: Page): Promise<void> => { await page.evaluate(() => { history.go(-1) }) }
const onIndex = async (page: Page): Promise<boolean> => await page.locator('.integrations-body .index-list').first().isVisible() && await backLink(page).count() === 0
const focusedLabel = async (page: Page): Promise<string> =>
  await page.evaluate(() => document.activeElement?.querySelector('.index-label')?.textContent ?? document.activeElement?.getAttribute('aria-label') ?? '')

it('goes from Settings\' one line for Integrations to the index, from a row to its section, and back by the link over the title and by Back', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openIntegrations(app, chrome, '/loading')
    // The section is one line of the sidebar, with nothing under it, on a place as on the index.
    expect(await page.locator('.nav-item[data-nav^="integrations"]').count()).toBe(1)
    expect(await page.locator('.nav-item.current .nav-label').textContent()).toBe('Integrations')
    expect(await page.locator('.nav-item', { hasText: 'Loading' }).count()).toBe(0)
    // The link over the place's title is the way to the index.
    expect(await backLink(page).textContent()).toBe('Integrations')
    expect(await backLink(page).getAttribute('aria-label')).toBe('Back to Integrations')
    await backLink(page).click()
    expect(await waitFor(async () => await onIndex(page))).toBe(true)
    expect(page.url()).toBe(SECTION)
    expect(await page.locator('.nav-item.current .nav-label').textContent()).toBe('Integrations')

    // Away to another section of Settings and back by the sidebar's line: the index.
    await page.locator('a.nav-item[data-nav="appearance"]').click()
    await page.locator('.integrations-body').waitFor({ state: 'detached' })
    await page.locator('a.nav-item[data-nav="integrations"]').click()
    expect(await waitFor(async () => await onIndex(page))).toBe(true)
    expect(page.url()).toBe(SECTION)
    expect(await page.locator('.type-title').count()).toBe(0)

    // A row opens its section, and Back returns to the index.
    await openFromIndex(page, 'Scores')
    expect(page.url()).toBe(`${SECTION}/type/web3-score`)
    expect(await page.locator('.type-title').textContent()).toBe('Scores')
    expect(await page.locator('.nav-item.current .nav-label').textContent()).toBe('Integrations')
    await back(page)
    expect(await waitFor(async () => await onIndex(page))).toBe(true)
    expect(page.url()).toBe(SECTION)

    // The link adds an entry of its own: Back from the index it led to returns to the section.
    await openFromIndex(page, 'Health')
    await backLink(page).click()
    expect(await waitFor(async () => await onIndex(page))).toBe(true)
    await back(page)
    expect(await waitFor(() => page.url() === `${SECTION}/health`)).toBe(true)
    expect(await backLink(page).isVisible()).toBe(true)
    expect(app.windows().filter((window) => window.url().startsWith('orivon://settings'))).toHaveLength(1)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('shows the index for the bare address and for an address that names no place or a type the page hides, and every other place under the link back', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openIntegrations(app, chrome)
    expect(await page.locator('a.index-row').count()).toBe(20)
    expect(await page.locator('.integrations-body .view .group').count()).toBe(0)
    await page.close()
    const hidden = await openIntegrations(app, chrome, '/type/data-gathering')
    expect(await onIndex(hidden)).toBe(true)
    await hidden.close()
    const unknown = await openIntegrations(app, chrome, '/type/nothing')
    expect(await waitFor(() => unknown.url() === SECTION)).toBe(true)
    expect(await onIndex(unknown)).toBe(true)
    await unknown.close()
    for (const path of ['/type/network-node', '/loading', '/health', '/type/extension', '/type/extension/shortcuts']) {
      const place = await openIntegrations(app, chrome, path)
      expect(await backLink(place).isVisible(), path).toBe(true)
      expect(await onIndex(place), path).toBe(false)
      await place.close()
    }
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('goes from the index to a section and back with the keyboard alone, and the keyboard follows the person', async () => {
  const { app, chrome } = await launch()
  try {
    const page = await openIntegrations(app, chrome)
    await indexRow(page, 'Nodes').focus()
    await page.keyboard.press('Tab')
    expect(await focusedLabel(page)).toBe('Name resolution')
    await page.keyboard.press('Tab')
    expect(await focusedLabel(page)).toBe('Loading')
    expect(await page.evaluate(() => document.activeElement?.matches(':focus-visible'))).toBe(true)
    // Enter opens the row; the row is gone, so the keyboard is on the link back, which is drawn with a focus ring.
    await page.keyboard.press('Enter')
    await backLink(page).waitFor()
    expect(page.url()).toBe(`${SECTION}/loading`)
    expect(await focusedLabel(page)).toBe('Back to Integrations')
    expect(await page.evaluate(() => document.activeElement?.matches(':focus-visible'))).toBe(true)
    // Enter on the link returns to the index with the keyboard on the row it left.
    await page.keyboard.press('Enter')
    expect(await waitFor(async () => await onIndex(page))).toBe(true)
    expect(page.url()).toBe(SECTION)
    expect(await focusedLabel(page)).toBe('Loading')
    // Shift+Tab walks the rows up, and Enter opens the one it stands on.
    await page.keyboard.press('Shift+Tab')
    expect(await focusedLabel(page)).toBe('Name resolution')
    await page.keyboard.press('Enter')
    await backLink(page).waitFor()
    expect(page.url()).toBe(`${SECTION}/type/name-resolution`)
    expect(await page.locator('.type-title').textContent()).toBe('Name resolution')
    // An integration's own page is under the row of its type: the link back returns the keyboard to that row.
    await page.locator('.irow', { hasText: 'Second resolver' }).locator('.row-name').focus()
    await page.keyboard.press('Enter')
    expect(await waitFor(() => page.url().startsWith(`${SECTION}/entry/`))).toBe(true)
    await backLink(page).focus()
    await page.keyboard.press('Enter')
    expect(await waitFor(async () => await onIndex(page))).toBe(true)
    expect(await waitFor(async () => await focusedLabel(page) === 'Name resolution')).toBe(true)
    expect(await page.evaluate(() => document.activeElement?.matches(':focus-visible'))).toBe(true)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)

it('carries the amber dot on the one line of Settings and on the Health row while something needs the person, on the index and on every section, and puts it out when nothing does', async () => {
  // The run's own default turns the IPFS node and the row that reads it Off, and a node that stands Off for its reading row's sake is a card Health keeps: this spec starts the profile as a person has it, the node and its row On.
  const { app, chrome } = await launch({ env: REAL_IPFS_NODE, seedProfile: (dir: string) => { seedInstalled(dir, [installedRow(NEEDY, CODE)]) } })
  try {
    const page = await openIntegrations(app, chrome, '/health')
    expect(await waitFor(async () => (await page.locator(`.health-card[data-id="${SITE}#mine"]`).count()) === 1)).toBe(true)
    // Switching off every row that has a card leaves nothing that is not working. A node that was still starting when the first card was drawn turns to needing setup a moment later, so
    // each look switches off the cards there are, until the list has said for five seconds that everything is working: a node that is only
    // now coming up asks for the person once it finds the row that reads it off, and would light the dot again.
    const switchOffEveryCard = async (): Promise<void> => {
      for (const id of await page.locator('.health-card').evaluateAll((all) => all.map((each) => (each as HTMLElement).dataset['id'] ?? ''))) {
        const keys = await page.evaluate(async (wanted) => {
          const list = await (window as unknown as { orivonInternal: { request: (domain: string, command: unknown) => Promise<unknown> } }).orivonInternal.request('integrations', { type: 'list' }) as { rows: Array<{ id: string, key: string }> }
          return list.rows.filter((each) => each.id === wanted).map((each) => each.key)
        }, id)
        for (const key of keys) await request(page, { type: 'setState', id, key, state: 'off' })
      }
    }
    let quietSince = Number.POSITIVE_INFINITY
    expect(await waitFor(async () => {
      await switchOffEveryCard()
      const quiet = (await page.locator('.health-ok').count()) === 1
      quietSince = quiet ? Math.min(quietSince, Date.now()) : Number.POSITIVE_INFINITY
      return Date.now() - quietSince >= 5_000
    }, 45_000)).toBe(true)
    expect(await sidebarDots(page)).toBe(0)
    await backLink(page).click()
    expect(await waitFor(async () => await onIndex(page))).toBe(true)
    expect(await page.locator('a.index-row .dot').count()).toBe(0)
    expect(await page.locator('.nav-item.current').getAttribute('aria-label')).toBeNull()

    // From another section of Settings the line is lit by what the registry holds, with no page of Integrations open, and follows it live.
    await page.locator('a.nav-item[data-nav="appearance"]').click()
    await page.locator('.integrations-body').waitFor({ state: 'detached' })
    const line = page.locator('a.nav-item[data-nav="integrations"]')
    expect(await line.locator('.dot.warn').count()).toBe(0)
    await request(page, { type: 'setState', id: `${SITE}#mine`, key: CODE, state: 'on' })
    expect(await waitFor(async () => (await line.locator('.dot.warn').count()) === 1)).toBe(true)
    expect(await line.getAttribute('aria-label')).toBe('Integrations, something needs your attention')
    expect(await line.locator('.dot.warn').getAttribute('title')).toBe('Something needs your attention')
    await request(page, { type: 'setState', id: `${SITE}#mine`, key: CODE, state: 'off' })
    expect(await waitFor(async () => (await line.locator('.dot.warn').count()) === 0)).toBe(true)
    expect(await line.getAttribute('aria-label')).toBeNull()
    await line.click()
    expect(await waitFor(async () => await onIndex(page))).toBe(true)

    // An integration Orivon turned off needs the person: the line of Settings and the Health row both say so.
    await turnOff(app, { [`${SITE}#mine`]: 'It sent addresses away.' })
    await redraw(page)
    expect(await waitFor(async () => await sidebarDots(page) === 1)).toBe(true)
    expect(await page.locator('a.index-row .dot.warn').count()).toBe(1)
    expect(await indexRow(page, 'Health').locator('.dot.warn').count()).toBe(1)
    expect(await indexRow(page, 'Health').getAttribute('aria-label')).toBe('Health, something needs your attention')
    expect(await page.locator('.nav-item.current').getAttribute('aria-label')).toBe('Integrations, something needs your attention')
    expect(await page.locator('.nav-item.current .dot.warn').getAttribute('title')).toBe('Something needs your attention')

    // The line keeps the dot on every section, and the index's Health row is where it leads.
    await openFromIndex(page, 'Scores')
    expect(await sidebarDots(page)).toBe(1)
    await openPlace(page, 'Health')
    expect(await sidebarDots(page)).toBe(1)
    expect(await page.locator('.health-card').count()).toBeGreaterThan(0)
    expect(mainOutput(app)).not.toContain('uncaught exception')
  } finally {
    await closeElectron(app)
  }
}, QA_TEST_TIMEOUT_MS)
