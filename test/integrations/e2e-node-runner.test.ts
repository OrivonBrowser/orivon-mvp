// The node runner of a network node that is a page: the detail page offers Open node runner, a sheet the browser draws opens over the
// tab, and the integration's own runner page is laid over its body as a view in the session of the node's host. That page and the host
// document speak on a BroadcastChannel and nothing else, so the status they draw proves the two share one session; the panel is one of
// the integration's views and no page of the site, it cannot be navigated away, and it ends with the sheet.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-node-runner.test.ts
import type { ElectronApplication } from 'playwright'
import { afterAll, expect, it } from 'vitest'
import { clickAddressBarRetrying } from '../support/e2e-helpers.js'
import { isPacketPrincipal } from '../support/preinstalled-packets.js'
import { assertNoElectronSurvivors, mainOutput } from '../support/launch-electron.mjs'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { NODE_STATUS } from '../apps/integrations/runner-node/site.mjs'
import { seam } from './channel-support.js'
import { askDomain, drawn, entryIdOf, hostsOf, launchRunnerSite, openRunner, pageAt, panelPlace, sheetOf } from './runner-support.js'

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

interface NodeState { readonly heard: readonly string[], readonly paused: boolean, readonly sent: number }

/** The hosts running now that are the spec's own: the hosts of the integrations the build adds at a profile's first start are none of them. */
const liveHosts = async (run: { readonly app: ElectronApplication }): Promise<readonly string[]> => (await seam<readonly string[]>(run.app, 'live')).filter((principal) => !isPacketPrincipal(principal))

const nodeState = async (run: { readonly app: ElectronApplication, readonly node: string }): Promise<NodeState> => await seam<NodeState>(run.app, 'call', run.node, 'nodeState')

it('opens the runner of a node in a view of the host\'s own session, which hears the host on a BroadcastChannel and draws what it says', async () => {
  const run = await launchRunnerSite()
  try {
    const entry = await run.openEntry()
    expect(await entry.locator('#section-runner h3').textContent()).toBe('Node runner')
    expect(await askDomain(entry, { type: 'runner', id: entryIdOf(entry) })).toEqual({ ok: true, runner: true })
    expect(await liveHosts(run)).toEqual([])

    const panel = await openRunner(run, entry)
    const sheet = sheetOf(run.app)
    expect(sheet).toBeDefined()
    expect(await sheet!.locator('.runner-title').textContent()).toBe('Chain node · Node runner')
    expect(await sheet!.getByRole('button', { name: 'Close' }).isVisible()).toBe(true)

    // The host came up for it, and what it said on the channel is what the page draws.
    expect(await liveHosts(run)).toEqual([run.node])
    expect(await waitFor(async () => (await drawn(panel)).percent === String(NODE_STATUS.percent))).toBe(true)
    expect(await drawn(panel)).toEqual({ state: 'Syncing', percent: String(NODE_STATUS.percent), blocks: NODE_STATUS.blocks, peers: NODE_STATUS.peers, disk: NODE_STATUS.disk, limit: NODE_STATUS.limit, toggle: 'Pause syncing' })
    expect(await panel.evaluate(() => (window as unknown as { runnerState: () => { statuses: number } }).runnerState().statuses)).toBeGreaterThan(0)
    expect((await nodeState(run)).heard).toContain('hello')

    // The reverse way: a press in the panel reaches the host document, and its answer comes back.
    await panel.locator('#toggle').click()
    expect(await waitFor(async () => (await nodeState(run)).paused)).toBe(true)
    expect(await waitFor(async () => (await drawn(panel)).state === 'Paused')).toBe(true)
    expect((await drawn(panel)).toggle).toBe('Resume syncing')

    // The panel is the integration's, so it is held with the hosts and counts as no page of the site.
    const hosts = await hostsOf(run.app)
    const hostView = hosts.find((each) => each.url === `${run.origin}/index.html` || each.url === `${run.origin}/`)
    const panelView = hosts.find((each) => each.url === run.url)
    expect(hostView).toBeDefined()
    expect(panelView).toBeDefined()
    expect(panelView?.storagePath).toBe(hostView?.storagePath)
    expect(panelView?.storagePath).not.toBeNull()
    expect(await seam<number>(run.app, 'pagesAt', run.origin)).toBe(0)
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('keeps the panel where it is put: it cannot be navigated away, and it ends with the sheet while the host goes on', async () => {
  const run = await launchRunnerSite()
  try {
    const entry = await run.openEntry()
    const panel = await openRunner(run, entry)
    expect(await waitFor(async () => (await drawn(panel)).percent === String(NODE_STATUS.percent))).toBe(true)

    await panel.evaluate(() => { window.location.href = `${location.origin}/index.html` }).catch(() => undefined)
    await panel.evaluate(() => { window.open('https://example.org/', '_blank') }).catch(() => undefined)
    expect(await waitFor(async () => pageAt(run.app, 'https://example.org') !== undefined, 1_500)).toBe(false)
    expect(panel.url()).toBe(run.url)
    expect((await hostsOf(run.app)).filter((each) => each.url === run.url)).toHaveLength(1)

    await sheetOf(run.app)!.getByRole('button', { name: 'Close' }).click()
    expect(await waitFor(async () => !(await hostsOf(run.app)).some((each) => each.url === run.url))).toBe(true)
    expect(await waitFor(() => pageAt(run.app, run.url) === undefined && sheetOf(run.app) === undefined)).toBe(true)
    expect(await liveHosts(run)).toEqual([run.node])

    // Opened again, it begins afresh and hears the host again.
    const again = await openRunner(run, entry)
    expect(await waitFor(async () => (await drawn(again)).percent === String(NODE_STATUS.percent))).toBe(true)
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('offers no runner for a node whose declaration names none, and refuses to open one', async () => {
  const run = await launchRunnerSite({ runner: null })
  try {
    const entry = await run.openEntry()
    const id = entryIdOf(entry)
    expect(await askDomain(entry, { type: 'runner', id })).toEqual({ ok: true, runner: false })
    expect(await askDomain(entry, { type: 'openRunner', id })).toEqual({ ok: false, reason: 'unavailable' })
    expect(await entry.locator('#section-runner').count()).toBe(0)
    expect(sheetOf(run.app)).toBeUndefined()
    expect(await liveHosts(run)).toEqual([])
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('shrinks the sheet in a short window so the page stays whole inside it, and grows it back with the window', async () => {
  const run = await launchRunnerSite()
  try {
    const entry = await run.openEntry()
    await run.app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.setContentSize(700, 500) })
    const panel = await openRunner(run, entry)
    expect(await waitFor(async () => (await drawn(panel)).percent === String(NODE_STATUS.percent))).toBe(true)
    const fits = async (): Promise<boolean> => {
      const place = await panelPlace(run.app, run.url)
      return place !== null && place.visible && place.y >= 0 && place.x >= 0 && place.x + place.width <= place.contentWidth && place.y + place.height <= place.contentHeight
    }
    expect(await waitFor(fits)).toBe(true)
    const small = await panelPlace(run.app, run.url)

    await run.app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.setContentSize(1280, 800) })
    expect(await waitFor(async () => (await fits()) && ((await panelPlace(run.app, run.url))?.height ?? 0) > (small?.height ?? 0))).toBe(true)
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('closes the sheet and its panel when the tab goes to another address', async () => {
  const run = await launchRunnerSite()
  try {
    const entry = await run.openEntry()
    await openRunner(run, entry)
    expect(sheetOf(run.app)).toBeDefined()
    // An internal page stays on its own page, so the person leaves it the way they do, by the address bar.
    await clickAddressBarRetrying(run.chrome, 'orivon://settings/')
    expect(await waitFor(async () => sheetOf(run.app) === undefined && (await panelPlace(run.app, run.url)) === null && pageAt(run.app, run.url) === undefined)).toBe(true)
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)

it('offers a component node that runs in the background a sheet with its status and no page', async () => {
  const run = await launchRunnerSite({ component: true })
  try {
    const entry = await run.openEntry()
    expect(await askDomain(entry, { type: 'runner', id: entryIdOf(entry) })).toEqual({ ok: true, runner: true })
    await entry.locator('#section-runner').getByRole('button', { name: 'Open node runner' }).click()
    expect(await waitFor(() => sheetOf(run.app) !== undefined, 20_000)).toBe(true)
    const sheet = sheetOf(run.app)!
    // The sheet is drawn empty and filled when main sends what it shows: the title, status and message come together.
    expect(await waitFor(async () => (await sheet.locator('.runner-title').textContent()) === 'Echo node · Node runner')).toBe(true)
    expect(await sheet.locator('.runner-message').textContent()).toBe('This node runs as a component and has no page of its own')
    expect(((await sheet.locator('.runner-status').textContent()) ?? '').length).toBeGreaterThan(0)
    expect((await hostsOf(run.app)).filter((each) => each.url.includes('runner'))).toEqual([])
    await sheet.getByRole('button', { name: 'Close' }).click()
    expect(await waitFor(() => sheetOf(run.app) === undefined)).toBe(true)
    expect(mainOutput(run.app)).not.toContain('uncaught exception')
  } finally {
    await run.close()
  }
}, QA_TEST_TIMEOUT_MS)
