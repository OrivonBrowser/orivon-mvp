// An app installed at a `.eth` name that records a Swarm feed follows the feed: the pin marks the address as followed content and keeps the update the reader named, and once the feed moves
// to another update the person is asked whether to switch, as they are when a name's record moves. The feed's identity never changes, so only the update the pin holds against the one the feed gives now can tell.
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, launchElectron, DEFAULT_ACTION_TIMEOUT_MS } from '../../../../test/support/launch-electron.mjs'
import { findChrome, HERMETIC_RESOLVER, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { answerAccepting, noNativeDialogs, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { buildFeedManifest, ownerOf } from '../../../../test/apps/swarm-gateway/encode.mjs'
import { listSwarmNode, startSwarmNode } from '../../../../test/support/swarm-fixture.js'
import { updateApp } from '../../../../test/apps/app-update/site.mjs'
import { eventually, pinOf, profileOf } from '../../../../test/web3/app-update-support.js'

const ORIGIN = 'https://app.eth'
const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 3 + DEFAULT_ACTION_TIMEOUT_MS * 12 + APP_CLOSE_RACE_MS * 3 + 180_000

/** A key made for this suite; it signs fixture feed updates and nothing else. */
const FEED_KEY = `0x${'45'.repeat(32)}` as const
const FEED_TOPIC = 'ab'.repeat(32)

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:installed-app-moves-only-when-accepted] offers an installed app at a Swarm feed the update the feed moved to, which the feed\'s own unchanging identity could never show', async () => {
  await runPhase('swarm-feed-app-update', async (record) => {
    const check = (name: string, pass: boolean): void => { console.log(`${pass ? 'ok  ' : 'FAIL'} ${name}`); record(name, pass) }
    const listing = await listSwarmNode()
    // The feed's manifest names its owner and topic only, so it is the same reference whichever node serves it.
    const feedManifest = buildFeedManifest({ owner: ownerOf(FEED_KEY), topic: FEED_TOPIC }, new Map())
    const env = (): Record<string, string> => ({ ORIVON_TEST_ETH_FIXTURES: JSON.stringify({ 'app.eth': `bzz://${feedManifest}` }), ...listing.env })
    const nodeHolding = async (...builds: readonly ['1.0.0' | '1.0.1', 'A' | 'B'][]) => {
      const node = await startSwarmNode({})
      const feed = node.addFeed({ privateKey: FEED_KEY, topic: FEED_TOPIC })
      for (const [version, build] of builds) await feed.publish(node.addSite(updateApp({ version, build })))
      return node
    }
    const open = async (running: Awaited<ReturnType<typeof launchElectron>>) => {
      await waitFor(async () => await running.evaluate(() => { const seam = (globalThis as { __orivonDevEthFixtures?: { listening: boolean, start?: () => void } }).__orivonDevEthFixtures; seam?.start?.(); return seam?.listening === true }), 20_000)
      await waitFor(async () => await shellWindowCount(running) === 2)
      const chrome = findChrome(running)
      await waitForAddressBarStable(chrome)
      return chrome
    }
    const followed = (app: Awaited<ReturnType<typeof launchElectron>>): { followed?: boolean, version?: string } | undefined => pinOf(app, ORIGIN)?.content as { followed?: boolean, version?: string } | undefined

    let profile = ''
    let installedAt: string | undefined
    let app: Awaited<ReturnType<typeof launchElectron>> | undefined
    // Phase 1: the feed holds one update, so the first visit installs it.
    const first = await nodeHolding(['1.0.0', 'A'])
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env() })
      const running = app
      await stubNativeDialogs(running)
      const chrome = await open(running)
      await clickAddressBarRetrying(chrome, 'app.eth')
      await answerAccepting(running)
      check('build A loads', (await waitForTab(chrome, { title: 'update fixture A' }, 60_000)).ok)
      check('the first visit pinned the address as followed content', await eventually(() => followed(running)?.followed === true, 40_000))
      installedAt = followed(running)?.version
      check(`the pin keeps the update the reader named (${String(installedAt)})`, typeof installedAt === 'string' && installedAt.length > 0)
      profile = profileOf(running)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS, { keepProfile: true })
      await first.close()
    }

    // Phase 2: the feed has moved to a second update. The name's check finds it, and the person is asked, naming both versions.
    const second = await nodeHolding(['1.0.0', 'A'], ['1.0.1', 'B'])
    try {
      app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER], env: env(), reuseProfile: profile })
      const running = app
      await stubNativeDialogs(running)
      const chrome = await open(running)
      await clickAddressBarRetrying(chrome, 'app.eth')
      const panel = await waitQuestion(running, 60_000)
      const question = await readQuestion(panel)
      const said = `${question.message} ${question.detail}`
      check(`the person is asked about the moved feed (${said})`, said.includes('1.0.0') && said.includes('1.0.1'))
      check('the pin still holds the update that was installed until the person says yes', followed(running)?.version === installedAt)
      expect(await noNativeDialogs(running)).toEqual([])
    } finally {
      if (app !== undefined) await closeElectronApp(app)
      await second.close()
    }
  })
}, TEST_TIMEOUT_MS)
