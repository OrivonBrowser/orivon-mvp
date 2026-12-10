// The feeds a site publishes under, kept by the Swarm node's page under the id the site's calls carry, from real pages in the real shell against a stand-in for the Swarm node. A Clear of what the
// browser kept about the sites (cached files, cookies and site data) keeps every feed: the same label answers the same feed, the next update goes to the next index, and the page's vault holds the
// same records. A Delete of the site ends its id, which the page is told, and drops that site's feeds and nothing of another site's: the same site opened again is handed none, and a label it made before
// makes a new feed with a key of its own.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-feed-clear-delete.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { runCommand } from '../../../../test/support/auth-support.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { noNativeDialogs, stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { activeTabId, closeSiteTab, deleteButton } from '../../../../test/support/web3site-data-support.js'
import { devGrant, grantRequest, manifestOf, openSettings } from '../../../../test/support/web3sites-kept-support.js'
import { openWeb3site } from '../../../../test/support/web3sites-support.js'
import { grantCode, openSite, runCode, useAnswers, verifierListening } from '../../../../test/integrations/code-support.js'
import type { AppServer, StepOutcome } from '../../../../test/integrations/code-support.js'
import { registerBareSite } from '../../../../test/integrations/use-support.js'
import { GRANTS_NEW as GRANTS, startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { PublishNode, World } from '../../../../test/integrations/swarm-publish-support.js'
import { callGated, feedStorageOf, updateAtOn } from './swarm-feed.test-helpers.js'

const FEEDS = 'SWARM_0_2'
const UPLOADS = 'SWARM_0_4'
const FIRST = 'cd'.repeat(32)
const SECOND = 'ab'.repeat(32)
const THIRD = 'ef'.repeat(32)
const NAME_A = 'Feed site A'

interface Made { readonly owner: string, readonly topic: string, readonly manifest: string, readonly sealed: boolean }

let world: World
let node: PublishNode
let app: ElectronApplication
let chrome: Page
let siteA: AppServer
let siteB: AppServer
const servers: AppServer[] = []
/** The page of the tab showing a site, as the tab holds one site at a time. */
let shown: { readonly origin: string, readonly view: Page } | undefined
/** The feeds the sites made before anything was cleared or deleted. */
const made: Record<string, Made> = {}

beforeAll(async () => {
  world = await startPageWorld()
  node = world.node
  const launched = await launchShell({ env: world.env })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
  for (const id of ['swarm-feed-a', 'swarm-feed-b']) {
    const opened = await openSite(app, chrome, id, GRANTS)
    servers.push(opened.site)
    shown = { origin: opened.site.origin, view: opened.view }
    // The Swarm package's page starts with the browser: a code it answers is asked again until it does.
    expect(await useAnswers(opened.site, opened.view, UPLOADS, ['publish'], 60_000)).toBe(true)
    if (id === 'swarm-feed-a') siteA = opened.site
    else siteB = opened.site
  }
}, 240_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await world.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const storage = async (): ReturnType<typeof feedStorageOf> => await feedStorageOf(app, node)
const updateAt = async (feed: Made, index: bigint): ReturnType<typeof updateAtOn> => await updateAtOn(node, feed.owner, feed.topic, index)

/** The page of the tab showing `site`. The address is typed only when the tab shows another site: the same address typed again reloads the page under whoever holds it. */
async function show (site: AppServer): Promise<Page> {
  if (shown?.origin === site.origin && !shown.view.isClosed()) return shown.view
  shown = { origin: site.origin, view: await visit(app, chrome, `${site.origin}/`) }
  return shown.view
}

/** One call of the older code's handle from `site`. */
async function call (site: AppServer, fn: string, args: unknown[]): Promise<StepOutcome> {
  return (await runCode(site, await show(site), FEEDS, [{ fn, args }])).steps[0] as StepOutcome
}

/** An update of a feed, the gate's sheet answered with Allow whether it is drawn or its yes is remembered. */
async function update (site: AppServer, label: string, reference: string): Promise<StepOutcome> {
  return (await callGated(app, site, await show(site), FEEDS, 'feedUpdate', [label, reference], 'Allow')).outcome
}

const feedOf = (outcome: StepOutcome): Made => {
  expect(outcome).toMatchObject({ ok: true, value: { owner: expect.stringMatching(/^[0-9a-f]{40}$/) } })
  return (outcome as { value: Made }).value
}

/** Presses Clear in Settings > Privacy with `options` ticked and history not, and closes that tab, so the site's tab is in front again. */
async function clearOnly (options: readonly string[]): Promise<void> {
  await chrome.evaluate(() => { (window as unknown as { orivonShell: { runCommand: (id: string) => void } }).orivonShell.runCommand('siteSettings.open') })
  expect(await waitFor(() => app.windows().some((w) => w.url().startsWith('orivon://settings') && !w.isClosed()))).toBe(true)
  const settings = app.windows().find((w) => w.url().startsWith('orivon://settings') && !w.isClosed()) as Page
  const settingsTab = await activeTabId(chrome)
  await settings.click('a.nav-item:has-text("Privacy")')
  await settings.locator('.clear-history input').uncheck()
  for (const option of options) {
    await settings.locator('.clear-option', { hasText: option }).waitFor()
    await settings.locator('.clear-option', { hasText: option }).locator('input').check()
  }
  await settings.click('.clear-actions .btn.danger')
  await settings.click('.clear-actions .btn.danger.armed')
  await settings.waitForFunction(() => Array.from(document.querySelectorAll('.clear-actions p')).some((p) => p.textContent === 'Cleared.'))
  await closeSiteTab(app, chrome, settingsTab, 'orivon://settings')
}

it('[app:swarm-code-feed-signed-by-the-browser] keeps every feed of a site through a Clear of what the browser kept about the sites: the same label answers the same feed, the next update goes to the next index, and the page\'s vault holds the same records', async () => {
  // Site A makes two feeds and writes the first, site B makes one and writes it.
  made['a-main'] = feedOf(await call(siteA, 'feedCreate', ['main']))
  made['a-blog'] = feedOf(await call(siteA, 'feedCreate', ['blog']))
  made['b-main'] = feedOf(await call(siteB, 'feedCreate', ['main']))
  expect(await update(siteA, 'main', FIRST)).toEqual({ ok: true, value: { owner: made['a-main']?.owner, index: 0 } })
  expect(await update(siteB, 'main', FIRST)).toEqual({ ok: true, value: { owner: made['b-main']?.owner, index: 0 } })
  expect(new Set(Object.values(made).map((feed) => feed.owner)).size).toBe(3)
  const before = await storage()
  expect(before).toMatchObject({ feeds: 3, counts: 2, unsealed: 0, sentToNode: 0 })
  const manifests = node.posts('/feeds').length
  expect(manifests).toBe(3)

  await clearOnly(['Cached files', 'Cookies and site data'])

  // The page still holds what it held, and each site is handed its own feeds again: nothing is made anew, so no manifest is posted and no key changes.
  expect(await storage()).toEqual(before)
  expect(await call(siteA, 'feedCreate', ['main'])).toEqual({ ok: true, value: made['a-main'] })
  expect(await call(siteA, 'feedCreate', ['blog'])).toEqual({ ok: true, value: made['a-blog'] })
  expect(await call(siteB, 'feedCreate', ['main'])).toEqual({ ok: true, value: made['b-main'] })
  expect(node.posts('/feeds')).toHaveLength(manifests)
  // The next update of each goes to the index after the one written before the Clear, signed by the same key (the chunk verifies for the same owner), and nothing was asked of the network to find it.
  expect(await update(siteA, 'main', SECOND)).toEqual({ ok: true, value: { owner: made['a-main']?.owner, index: 1 } })
  expect(await update(siteB, 'main', SECOND)).toEqual({ ok: true, value: { owner: made['b-main']?.owner, index: 1 } })
  expect(await updateAt(made['a-main'] as Made, 1n)).toEqual({ reference: SECOND })
  expect(await updateAt(made['b-main'] as Made, 1n)).toEqual({ reference: SECOND })
  expect(node.seen.filter((each) => each.method === 'GET' && (each.path.startsWith('/chunks/') || each.path.startsWith('/feeds/')))).toEqual([])
  expect(await storage()).toMatchObject({ feeds: 3, counts: 2, unsealed: 0, sentToNode: 0 })
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)

it('[app:swarm-code-feed-signed-by-the-browser] drops the feeds of a site that is deleted, and only that site\'s: the page is told the id it ended, the vault holds the other site\'s feeds still, and the site opened again makes a new feed with a key of its own', async () => {
  // The tab shows site A, then a new tab replaces it, so no page holds the site while it is deleted.
  await show(siteA)
  const tab = await activeTabId(chrome)
  await runCommand(chrome, 'tab.new')
  await closeSiteTab(app, chrome, tab, siteA.origin)
  shown = undefined
  await devGrant(app, grantRequest(siteA.origin, manifestOf('app.orivon.swarm.feeds.a', NAME_A)))
  const settings = await openSettings(app, chrome, '/apps')
  const settingsTab = await activeTabId(chrome)
  const remove = deleteButton(await openWeb3site(settings, NAME_A))
  await remove.click()
  await remove.click()
  expect(await waitFor(async () => await settings.locator('li.w3s-site', { hasText: NAME_A }).count() === 0, 60_000)).toBe(true)
  await closeSiteTab(app, chrome, settingsTab, 'orivon://settings')

  // The page was told the id the Delete ended and dropped what it kept under it: site A's two feeds and its count of writes go, site B's feed and count stay.
  expect(await waitFor(async () => (await storage()).feeds === 1, 30_000), JSON.stringify(await storage())).toBe(true)
  expect(await storage()).toMatchObject({ feeds: 1, counts: 1, unsealed: 0, sentToNode: 0 })
  expect(await call(siteB, 'feedCreate', ['main'])).toEqual({ ok: true, value: made['b-main'] })
  expect(await update(siteB, 'main', THIRD)).toEqual({ ok: true, value: { owner: made['b-main']?.owner, index: 2 } })

  // The same site registered and granted again is another site to the page: it holds no feed of the label it made before, and a feed it makes now has a key of its own.
  await registerBareSite(app, siteA.origin, 'swarm-feed-a')
  for (const { code, groups } of GRANTS) await grantCode(app, siteA.origin, code, groups)
  expect(await useAnswers(siteA, await show(siteA), UPLOADS, ['publish'], 60_000)).toBe(true)
  const manifests = node.posts('/feeds').length
  const gone = await callGated(app, siteA, await show(siteA), FEEDS, 'feedUpdate', ['main', SECOND], 'Allow')
  expect(gone.outcome).toEqual({ ok: false, code: 'invalid' })
  const renewed = feedOf(await call(siteA, 'feedCreate', ['main']))
  expect(renewed.owner).not.toBe(made['a-main']?.owner)
  expect(renewed.topic).not.toBe(made['a-main']?.topic)
  expect(node.posts('/feeds')).toHaveLength(manifests + 1)
  expect(await storage()).toMatchObject({ feeds: 2, counts: 2, unsealed: 0, sentToNode: 0 })
  // The new feed starts at its own first index, and nothing more was written to the feed the Delete dropped.
  expect(await update(siteA, 'main', FIRST)).toEqual({ ok: true, value: { owner: renewed.owner, index: 0 } })
  expect(await updateAt(made['a-main'] as Made, 2n)).toBeUndefined()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
