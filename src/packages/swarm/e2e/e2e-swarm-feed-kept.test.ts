// A `.eth` name on a Swarm feed, visited before, opens in the real shell from the update it was last followed to, with the chunks the Swarm package's reader kept in its page's storage, while the fixture node
// at the port the package's declaration lists answers nothing; a newer update the background look then finds is used only from the next page load, the page being read never changes under its reader, and a
// feed is never read as older than the newest update this profile followed it to, so a node that holds only older updates gives the name the page it was followed to and never an older one.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { activeTabInfo, evaluateRetrying, findChrome, findViewShowing, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { buildFeedManifest, ownerOf } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { listSwarmNode, startSwarmNode } from '../../../../test/support/swarm-fixture.js'
import { findSiteInfo, openLoadedFrom } from '../../../../test/support/site-info-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 10 + APP_CLOSE_RACE_MS * 3 + 180_000

/** A key made for this suite; it signs fixture feed updates and nothing else. */
const FEED_KEY = `0x${'44'.repeat(32)}` as const
const FEED_TOPIC = 'ef'.repeat(32)

const page = (title: string): string => `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>`
const files = (version: string): Record<string, string> => ({ 'index.html': page(`feed update ${version}`), 'data.txt': `data ${version}` })

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:swarm-url-opens] opens a visited Swarm feed site with a node that answers nothing, shows a newer update from the next page load only, and never reads the feed as older than it was followed to', async () => {
  await runPhase('swarm-feed-kept', async (check) => {
    const listing = await listSwarmNode()
    const env = (): Record<string, string> => ({ ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'kept.eth': `bzz://${feedManifest}` }), ...listing.env })
    // The feed's manifest names its owner and topic only, so it is the same reference whichever node serves it.
    const feedManifest = buildFeedManifest({ owner: ownerOf(FEED_KEY), topic: FEED_TOPIC }, new Map())

    /** A node that holds the feed's updates up to the ones named, each a site of its own; `holdChunks` keeps every chunk answer back until released. */
    const nodeHolding = async (options: { holdChunks?: boolean }, ...versions: string[]) => {
      const node = await startSwarmNode(options)
      const feed = node.addFeed({ privateKey: FEED_KEY, topic: FEED_TOPIC })
      for (const version of versions) await feed.publish(node.addSite(files(version)))
      return { node }
    }
    const open = async (running: Awaited<ReturnType<typeof launchElectron>>) => {
      await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      return chrome
    }
    const dataOf = async (running: Awaited<ReturnType<typeof launchElectron>>, chrome: ReturnType<typeof findChrome>): Promise<string | undefined> => {
      const view = findViewShowing(running, chrome, 'https://kept.eth/')
      return view === undefined ? undefined : await evaluateRetrying(view, async () => await (await fetch('/data.txt')).text())
    }
    // The reader's page writes what it verified to its storage a moment after the load, and a quit before that would lose it.
    const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 2_000)) }

    let profile = ''
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    try {
      // A first visit, to a node that holds the first update only.
      const first = await nodeHolding({}, 'one')
      try {
        app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env() })
        const running = app
        const chrome = await open(running)
        await clickAddressBarRetrying(chrome, 'kept.eth')
        const visited = await waitForTab(chrome, { address: 'bzz://kept.eth/', title: 'feed update one' }, 60_000)
        check(`a first visit follows the feed to its only update (${JSON.stringify(visited.info)})`, visited.ok)
        profile = await running.evaluate(({ app: electronApp }) => electronApp.getPath('userData'))
        expect(visited.ok).toBe(true)
        await settle()

        // The same feed typed as the address it is, with no name between: Site info says the address names content its reader followed to the latest version it found, and never that it is the content's own hash.
        await clickAddressBarRetrying(chrome, `bzz://${feedManifest}/`)
        const typed = await waitForTab(chrome, { address: `bzz://${feedManifest}/`, title: 'feed update one' }, 60_000)
        check(`the feed typed as an address opens at its update (${JSON.stringify(typed.info)})`, typed.ok)
        const info = await openLoadedFrom(running, chrome)
        const nameLine = (await info.locator('#main-page .name-line').textContent()) ?? ''
        check(`Site info says the typed address names content its reader followed to the latest version it found, never the content's own hash (${JSON.stringify(nameLine)})`, nameLine.includes('names content its reader followed to the latest version it found') && !nameLine.includes('own hash'))
        expect(typed.ok).toBe(true)
        expect(nameLine).toContain('names content its reader followed to the latest version it found')
        expect(nameLine).not.toContain('own hash')
        await chrome.click('#web3-score-btn')
        await waitFor(() => findSiteInfo(running) === undefined, 5_000)
        await settle()
      } finally {
        if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
        await first.node.close()
      }

      // The same profile, a node that holds both updates but answers no chunk until released: the visited feed opens from what was kept, and the newer update waits for the next page load.
      const second = await nodeHolding({ holdChunks: true }, 'one', 'two')
      try {
        app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env(), reuseProfile: profile })
        const running = app
        const chrome = await open(running)
        await clickAddressBarRetrying(chrome, 'kept.eth')
        const reopened = await waitForTab(chrome, { address: 'bzz://kept.eth/', title: 'feed update one' }, 60_000)
        check(`a visited feed site opens from its kept update while the node has answered no chunk (${String(second.node.answeredChunks())} answered; ${JSON.stringify(reopened.info)})`, reopened.ok && second.node.answeredChunks() === 0)

        // The look for a newer update is held with the rest of the node's answers: it asks, and waits.
        const asked = await waitFor(() => second.node.requests.some((path) => path.startsWith('/chunks/')))
        check('the look for a newer update asks the node in the background', asked)
        second.node.releaseChunks()
        await waitFor(() => second.node.answeredChunks() > 0, 30_000)
        await settle()

        // Found, but not shown: the page being read keeps the version it opened with, and so do the files it asks for now.
        const dataBefore = await dataOf(running, chrome)
        const stillOne = (await activeTabInfo(chrome)).title === 'feed update one' && dataBefore === 'data one'
        check(`the page being read still shows the update it opened with, and a file it asks for now comes from it (${String(dataBefore)})`, stillOne)

        await clickAddressBarRetrying(chrome, 'kept.eth')
        const next = await waitForTab(chrome, { address: 'bzz://kept.eth/', title: 'feed update two' }, 60_000)
        const dataAfter = await dataOf(running, chrome)
        check(`the next page load shows the newer update, files included (${JSON.stringify(next.info)}, ${String(dataAfter)})`, next.ok && dataAfter === 'data two')
        expect(dataAfter).toBe('data two')
        expect(reopened.ok && second.node.answeredChunks() > 0 && asked && stillOne && next.ok).toBe(true)
        await settle()
      } finally {
        if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
        await second.node.close()
      }

      // The same profile once more, now a node that holds the first update only: the feed was followed to the second, so what this node can give is older than the feed has been, and the name keeps the page it was followed to.
      const stale = await nodeHolding({}, 'one')
      try {
        app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env(), reuseProfile: profile })
        const running = app
        const chrome = await open(running)
        await clickAddressBarRetrying(chrome, 'kept.eth')
        const kept = await waitForTab(chrome, { address: 'bzz://kept.eth/', title: 'feed update two' }, 60_000)
        const asked = await waitFor(() => stale.node.requests.some((path) => path.startsWith('/chunks/')), 20_000)
        await new Promise((resolve) => setTimeout(resolve, 2_000))
        const older = await waitForTab(chrome, { title: 'feed update one' }, 1_000)
        const dataKept = await dataOf(running, chrome)
        check(`a node that holds only older updates leaves the name on the update it was followed to (${JSON.stringify(await activeTabInfo(chrome))}, ${String(dataKept)})`, kept.ok && !older.ok && dataKept === 'data two')
        check('the node was asked for the newest update, so the older answers were refused, not never looked for', asked)
        expect(kept.ok && !older.ok && asked).toBe(true)
        expect(dataKept).toBe('data two')
      } finally {
        if (app !== undefined) await closeElectronApp(app)
        await stale.node.close()
      }
    } finally {
      listing.dispose()
    }
  })
}, TEST_TIMEOUT_MS)
