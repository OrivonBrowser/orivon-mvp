// A .eth name that is proved and whose content is slow still opens with no click: a Swarm node that gives nothing for a
// minute (its page reloads itself), and one whose chunks each come late but keep coming (the mount's deadline is for
// silence). Content nobody gives still ends on its error page after about the 45 s a mount has.
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor } from '../support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable } from '../support/e2e-helpers.js'
import { listSwarmNode, startSwarmNode } from '../support/swarm-fixture.js'

const URL_ASKED = 'https://slow.eth/'
const TITLE = 'slow content fixture'
const SITE = { 'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>here</body>` }
/** Longer than the 45 s one mount has. */
const SLOW_MS = 60_000
const OPEN_WITHIN_MS = 150_000
/** Under the 30 s one chunk may take, and enough chunks in a row to pass the 45 s in all. */
const CHUNK_DELAY_MS = 17_000
/** A key made for this suite; it signs fixture feed updates and nothing else. */
const FEED_KEY = `0x${'33'.repeat(32)}` as const
const FEED_TOPIC = 'ef'.repeat(32)
/** The mount's 45 s, and the room a loaded machine takes to show a page. */
const SILENT_FAILS_WITHIN_MS = 75_000

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS + DEFAULT_ACTION_TIMEOUT_MS * 2 + APP_CLOSE_RACE_MS + OPEN_WITHIN_MS + 30_000

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** What the tab shows once it has stopped loading. */
async function shownTitle (app: ElectronApplication): Promise<string | undefined> {
  return await app.evaluate(({ webContents }, url) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL() === url)
    return wc === undefined || wc.isLoading() ? undefined : wc.getTitle()
  }, URL_ASKED).catch(() => undefined)
}

/** Opens `slow.eth` and waits for `title`; `seen` is every title the tab settled on meanwhile. */
async function open (env: Record<string, string>, title: string, within: number, onAsked: () => void = () => {}): Promise<{ found: boolean, seen: string[] }> {
  // The fixture node listens where the Swarm package's reader reads, and the fixture packet takes the package's place.
  const listing = await listSwarmNode()
  let app: ElectronApplication | undefined
  try {
    app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: { ...env, ...listing.env } })
    const running = app
    await waitFor(() => running.windows().length === 2)
    const chrome = findChrome(running)
    await waitForAddressBarStable(chrome)
    onAsked()
    await clickAddressBarRetrying(chrome, URL_ASKED)
    const seen: string[] = []
    const found = await waitFor(async () => {
      const now = await shownTitle(running)
      if (now !== undefined && now !== '' && seen.at(-1) !== now) seen.push(now)
      return now === title
    }, within)
    return { found, seen }
  } finally {
    if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
    listing.dispose()
  }
}

it('[app:eth-slow-content-opens] a .eth site on a Swarm node that gives nothing for a minute opens with no click', async () => {
  await runPhase('eth-slow-swarm', async (check) => {
    const node = await startSwarmNode({ holdChunks: true })
    const root = node.addSite(SITE)
    let release: ReturnType<typeof setTimeout> | undefined
    try {
      const { found, seen } = await open(
        { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'slow.eth': `bzz://${root}` }) },
        TITLE, OPEN_WITHIN_MS,
        () => { release = setTimeout(() => { node.releaseChunks() }, SLOW_MS) })
      check('the site is served with no click', found, JSON.stringify(seen))
    } finally {
      clearTimeout(release)
      await node.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a .eth site whose chunks arrive slowly but keep arriving opens, with no error page on the way', async () => {
  await runPhase('eth-slow-chunks', async (check) => {
    const node = await startSwarmNode({ chunkDelayMs: CHUNK_DELAY_MS })
    // A feed, so that the mount reads one chunk after another: its manifest, its updates, then the site's.
    const feed = node.addFeed({ privateKey: FEED_KEY, topic: FEED_TOPIC })
    await feed.publish(node.addSite(SITE))
    try {
      const { found, seen } = await open(
        { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'slow.eth': `bzz://${feed.manifest}` }) },
        TITLE, OPEN_WITHIN_MS)
      check('the site is served', found, JSON.stringify(seen))
      check('and nothing else was shown first', seen.join() === TITLE, JSON.stringify(seen))
    } finally {
      await node.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a .eth site whose content nobody gives still ends on its error page in the time one mount has', async () => {
  await runPhase('eth-silent-content', async (check) => {
    const node = await startSwarmNode({ holdChunks: true })
    const root = node.addSite(SITE)
    try {
      const { found, seen } = await open(
        { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'slow.eth': `bzz://${root}` }) },
        'Cannot check this site right now', SILENT_FAILS_WITHIN_MS)
      check('the error page is shown', found, JSON.stringify(seen))
    } finally {
      await node.close()
    }
  })
}, TEST_TIMEOUT_MS)
