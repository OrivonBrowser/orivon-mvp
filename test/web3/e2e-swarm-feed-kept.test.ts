// A `.eth` name on a Swarm feed, read through the Swarm package's reader from a fixture node at the port its declaration lists, so nothing leaves the machine: a visit follows the feed to its newest
// update, a newer update published while the page is open is used only from the next page load and the page being read never changes under its reader, and a feed is never read as older than the newest
// update this profile followed it to, so a node that holds only older updates gives the name no page at all.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { buildFeedManifest, ownerOf } from '../apps/swarm-gateway/encode.mjs'
import { listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 10 + APP_CLOSE_RACE_MS * 3 + 180_000

/** A key made for this suite; it signs fixture feed updates and nothing else. */
const FEED_KEY = `0x${'44'.repeat(32)}` as const
const FEED_TOPIC = 'ef'.repeat(32)

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`
const files = (version: string): Record<string, string> => ({ 'index.html': page(`feed update ${version}`), 'data.txt': `data ${version}` })

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:swarm-url-opens] follows a Swarm feed to its newest update, shows a newer one from the next page load only, and never reads the feed as older than it was followed to', async () => {
  await runPhase('swarm-feed-kept', async (check) => {
    const listing = await listSwarmNode()
    const env = (): Record<string, string> => ({ ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'kept.eth': `bzz://${feedManifest}` }), ...listing.env })
    // The feed's manifest names its owner and topic only, so it is the same reference whichever node serves it.
    const feedManifest = buildFeedManifest({ owner: ownerOf(FEED_KEY), topic: FEED_TOPIC }, new Map())

    /** A node that holds the feed's updates up to the one named, each a site of its own. */
    const nodeHolding = async (...versions: string[]) => {
      const node = await startSwarmNode()
      const feed = node.addFeed({ privateKey: FEED_KEY, topic: FEED_TOPIC })
      const add = async (version: string): Promise<void> => { await feed.publish(node.addSite(files(version))) }
      for (const version of versions) await add(version)
      return { node, add }
    }
    const open = async (running: Awaited<ReturnType<typeof launchElectron>>) => {
      await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      await waitFor(() => running.windows().length === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      return chrome
    }

    let profile = ''
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      // A first visit, to a node that holds the first update only.
      const first = await nodeHolding('one')
      try {
        app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env() })
        const running = app
        const chrome = await open(running)
        await clickAddressBarRetrying(chrome, 'kept.eth')
        const visited = await waitForTab(chrome, { address: 'bzz://kept.eth/', title: 'feed update one' }, 60_000)
        check(`a first visit follows the feed to its only update (${JSON.stringify(visited.info)})`, visited.ok)
        profile = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
        expect(visited.ok).toBe(true)
      } finally {
        if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
        await first.node.close()
      }

      // The same profile, a node that holds the first two updates: the visit shows the newest, and an update published while the page is open waits for the next page load.
      const second = await nodeHolding('one', 'two')
      try {
        app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env(), reuseProfile: profile })
        const running = app
        const chrome = await open(running)
        await clickAddressBarRetrying(chrome, 'kept.eth')
        const newest = await waitForTab(chrome, { address: 'bzz://kept.eth/', title: 'feed update two' }, 60_000)
        check(`a visit through a node that holds a newer update shows the newest one (${JSON.stringify(newest.info)})`, newest.ok)

        await second.add('three')
        // Published, and the node would give it, but the page being read keeps the version it opened with, and so do the files it asks for now.
        await new Promise((resolve) => setTimeout(resolve, 1_500))
        const view = findViewShowing(running, chrome, 'https://kept.eth/')
        if (view === undefined) throw new Error('no view shows the name\'s origin')
        const readData = async (): Promise<string> => await evaluateRetrying(view, async () => await (await fetch('/data.txt')).text())
        const dataBefore = await readData()
        const stillTwo = (await activeTabInfo(chrome)).title === 'feed update two' && dataBefore === 'data two'
        check(`the page being read still shows the update it opened with, and a file it asks for now comes from it (${dataBefore})`, stillTwo)

        await clickAddressBarRetrying(chrome, 'kept.eth')
        const next = await waitForTab(chrome, { address: 'bzz://kept.eth/', title: 'feed update three' }, 60_000)
        const reloaded = findViewShowing(running, chrome, 'https://kept.eth/')
        const dataAfter = reloaded === undefined ? undefined : await evaluateRetrying(reloaded, async () => await (await fetch('/data.txt')).text())
        check(`the next page load shows the newer update, files included (${JSON.stringify(next.info)}, ${String(dataAfter)})`, next.ok && dataAfter === 'data three')
        expect(dataAfter).toBe('data three')
        expect(newest.ok && stillTwo && next.ok).toBe(true)
      } finally {
        if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
        await second.node.close()
      }

      // The same profile once more, now a node that holds the first two updates only: the feed was followed to the third, so what this node can give is older than the feed has been.
      const stale = await nodeHolding('one', 'two')
      try {
        app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env(), reuseProfile: profile })
        const running = app
        const chrome = await open(running)
        await clickAddressBarRetrying(chrome, 'kept.eth')
        const older = await waitForTab(chrome, { title: 'feed update two' }, 20_000)
        const oldest = await waitForTab(chrome, { title: 'feed update one' }, 1_000)
        check(`a node that holds only older updates gives the name no page (${JSON.stringify((await activeTabInfo(chrome)))})`, !older.ok && !oldest.ok)
        check('the node was asked, so the page is missing because its answers were older, not because it was never read', stale.node.requests.some((path) => path.startsWith('/chunks/')))
        expect(older.ok || oldest.ok).toBe(false)
        expect(stale.node.requests.some((path) => path.startsWith('/chunks/'))).toBe(true)
      } finally {
        if (app !== undefined) await closeElectronApp(app)
        await stale.node.close()
      }
    } finally {
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)
