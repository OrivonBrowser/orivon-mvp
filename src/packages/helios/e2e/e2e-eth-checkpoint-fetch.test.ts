// A release whose own checkpoint has aged out renews it at run time: opening a .eth name asks two beacon servers and a
// checkpoint server, uses the first block of the finalized epoch when two of them name it and none says otherwise, the
// first beacon server serving its bootstrap, and the Helios package's page says where the checkpoint came from. A server
// that refuses connections or limits how often a block root is asked does not stop it. When they disagree it is not used,
// the page says why, and the servers are not asked again for a while. With the servers' time an hour ahead of this
// computer's, the checkpoint is judged by theirs and a bug report says so. While no server answers, the page that could
// not open asks again with nothing done, and Try again ends the wait at once. When every server begins its bootstrap and
// stops part way, the page says the network cuts answers short. The servers are loopback fixtures the test build
// lends the page (`orivonIntegration.testValue`), with the age the release's checkpoint is taken to be (30 days); the spec
// reads what the page says of its checkpoint through the host seam's call of the page's `orivonHeliosCheckpoint`.
import { afterAll, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { assertNoElectronSurvivors, closeElectron, launchElectron, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, HERMETIC_RESOLVER, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase, waitForAddressBarStable, shellWindowCount } from '../../../../test/support/e2e-helpers.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { CheckpointReading } from '../integration/checkpoints.js'
import { READING_GLOBAL, TEST_VALUE_NAME } from '../integration/test-seam.js'
import { seamRaw } from '../../../../test/integrations/channel-support.js'
import { reportStatingTheClock } from './helios-page-support.js'
import type { ElectronApplication } from 'playwright'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const GENESIS_SECONDS = 1_606_824_023
const ROOT_A = `0x${'a'.repeat(64)}`
const ROOT_B = `0x${'b'.repeat(64)}`
const HEADER_PATH = '/eth/v1/beacon/headers/finalized'
const ROOT_HEAD = `0x${'e'.repeat(64)}`
const ROOT_EARLIER = `0x${'c'.repeat(64)}`

interface Beacon { readonly server: Server, readonly origin: string, readonly seen: string[] }

/** How far the beacon servers' time is ahead of this computer's in the last case: what a computer an hour behind sees. */
const HOUR_AHEAD_MS = 3_600_000

interface Behaviour {
  /** The server's clock is this far ahead of this computer's (its `Date` header says so). */
  readonly aheadMs?: number
  /** How old the finalized head is. */
  readonly behindSeconds?: number
  /** A checkpoint server: a block root without `0x`, and nothing else. */
  readonly rootOnly?: true
  /** Only the block of the epoch before the finalized one can be bootstrapped from. */
  readonly newestUnserved?: true
  /** One block-root request is answered, the rest refused with 429, as one public server does. */
  readonly limitsBlockRoots?: true
  /** While it answers true, every request is answered 503. */
  readonly down?: () => boolean
  /** Requests are read and none is answered for this long after the server started, as on a network that says it is online and reaches nobody. */
  readonly silentForMs?: number
  /** The bootstrap is begun and never ended, as on a network that lets a connection bring in only so much. */
  readonly cutsBootstrap?: true
}

/**
 * A beacon server whose finalized head is the last slot of an epoch about an hour before now, and whose block at that
 * epoch's first slot, and at the one before, is `root`, served as a bootstrap too. It records the paths asked; anything
 * else is a 404.
 */
async function startBeacon (root: string, behaviour: Behaviour = {}): Promise<Beacon> {
  const { aheadMs = 0, behindSeconds = 3600 } = behaviour
  const seen: string[] = []
  const head = Math.floor(((Date.now() + aheadMs) / 1000 - behindSeconds - GENESIS_SECONDS) / 12) | 31
  const first = head - 31
  const header = (at: string, slot: number): unknown => ({ execution_optimistic: false, finalized: true, data: { root: at, canonical: true, header: { message: { slot: String(slot) } } } })
  const answers = new Map<string, unknown>(behaviour.rootOnly === true ? [] : [[HEADER_PATH, header(ROOT_HEAD, head)]])
  const blocks: Array<{ slot: number, block: string, served: boolean }> = behaviour.newestUnserved === true
    ? [{ slot: first, block: root, served: false }, { slot: first - 32, block: ROOT_EARLIER, served: true }]
    : [{ slot: first, block: root, served: true }]
  for (const { slot, block, served } of blocks) {
    answers.set(`/eth/v1/beacon/blocks/${String(slot)}/root`, { data: { root: behaviour.rootOnly === true ? block.slice(2) : block } })
    if (behaviour.rootOnly === true) continue
    answers.set(`/eth/v1/beacon/headers/${String(slot)}`, header(block, slot))
    if (served) answers.set(`/eth/v1/beacon/light_client/bootstrap/${block}`, { version: 'fulu', data: { header: { beacon: { slot: String(slot) } } } })
  }
  let blockRoots = 0
  const started = Date.now()
  const server = createServer((request, response) => {
    const url = request.url ?? ''
    seen.push(url)
    response.setHeader('date', new Date(Date.now() + aheadMs).toUTCString())
    if (Date.now() - started < (behaviour.silentForMs ?? 0)) return
    if (behaviour.down?.() === true) {
      response.writeHead(503).end()
      return
    }
    if (behaviour.limitsBlockRoots === true && url.endsWith('/root') && ++blockRoots > 1) {
      response.writeHead(429, { 'content-type': 'application/json' }).end('{"message":"rate limited"}')
      return
    }
    const answer = answers.get(url)
    if (behaviour.cutsBootstrap === true && url.includes('/light_client/bootstrap/')) {
      response.writeHead(200, { 'content-type': 'application/json', 'content-length': '54000' }).write('{"version":"fulu","da')
      return
    }
    if (answer === undefined) response.writeHead(404, { 'content-type': 'application/json' }).end('{"message":"not found"}')
    else response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(answer))
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  return { server, origin: `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`, seen }
}

const HELIOS_PRINCIPAL = integrationPrincipal('https://helios.orivon.eth', 'helios') as string

async function launch (beacons: readonly Beacon[], checkpointServers: readonly Beacon[] = [], profile: { seedProfile?: (profile: string) => Promise<void>, reuseProfile?: string } = {}): Promise<ElectronApplication> {
  const lent = JSON.stringify({ beaconApis: beacons.map((b) => b.origin), checkpointRootApis: checkpointServers.map((b) => b.origin), shippedCheckpointAgeDays: 30 })
  return await launchElectron({
    appPath: '.',
    args: [HERMETIC_RESOLVER],
    ...profile,
    env: { ORIVON_ETH_LIGHT_CLIENT: 'on', ORIVON_TEST_INTEGRATION_VALUES: JSON.stringify({ [TEST_VALUE_NAME]: lent }) }
  })
}

/** Opens a .eth name in the tab: its load is what makes the package's first call, so its page starts. */
async function openEthAddress (app: ElectronApplication, name: string): Promise<void> {
  await clickAddressBarRetrying(findChrome(app), name)
}

/** What the package's page says of the checkpoint it would start from, or undefined while the page is not up. */
async function readingOf (app: ElectronApplication): Promise<CheckpointReading | undefined> {
  try {
    return await seamRaw<CheckpointReading>(app, 'call', HELIOS_PRINCIPAL, READING_GLOBAL)
  } catch {
    return undefined
  }
}

it('fetches a checkpoint from servers that agree, uses it, and says where it came from', async () => {
  await runPhase('checkpoint-fetch-agree', async (check) => {
    const a = await startBeacon(ROOT_A)
    const b = await startBeacon(ROOT_A)
    const c = await startBeacon(ROOT_A, { rootOnly: true })
    let app: ElectronApplication | undefined
    try {
      app = await launch([a, b], [c])
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      check('no beacon server is asked before a .eth name is needed', a.seen.length === 0 && b.seen.length === 0 && c.seen.length === 0)
      await openEthAddress(app, 'checkpoint-fetch.eth')
      const asked = await waitFor(() => a.seen.length === 3 && b.seen.length === 2 && c.seen.length === 1, 20_000)
      check(`both servers are asked for the finalized header and for the block at the epoch's first slot, the checkpoint server for the root alone, and only the first for its bootstrap (${a.seen.join(',')} ${b.seen.join(',')})`, asked && a.seen[0] === HEADER_PATH && b.seen[0] === HEADER_PATH && /^\/eth\/v1\/beacon\/headers\/\d+$/.test(a.seen[1] ?? '') && /^\/eth\/v1\/beacon\/blocks\/\d+\/root$/.test(c.seen[0] ?? '') && a.seen[1] === b.seen[1] && a.seen[2] === `/eth/v1/beacon/light_client/bootstrap/${ROOT_A}`)
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === true && reading.source === 'fetched' }, 20_000)
      check(`the page says the checkpoint was fetched, the hour old head's epoch, from the three servers that agreed (${JSON.stringify(reading)})`, said && reading?.ok === true && (reading.fetchedFrom?.length ?? 0) === 3 && reading.ageSeconds > 3_000 && reading.ageSeconds < 10_000)
      check('and lists the servers it asks for a fresh checkpoint', JSON.stringify(reading?.asked) === JSON.stringify([a.origin, b.origin, c.origin]))
      expect([asked, said]).toEqual([true, true])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      a.server.close()
      b.server.close()
      c.server.close()
    }
  })
}, 120_000)

/** Opens a .eth name with `servers` standing in for the real ones and waits for the page to say a checkpoint was fetched from `from` of them. */
async function fetchesWith (phase: string, start: () => Promise<{ beacons: Beacon[], checkpointServers: Beacon[] }>, from: number): Promise<void> {
  await runPhase(phase, async (check) => {
    const { beacons, checkpointServers } = await start()
    let app: ElectronApplication | undefined
    try {
      app = await launch(beacons, checkpointServers)
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await openEthAddress(app, 'checkpoint-fetch.eth')
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === true && reading.source === 'fetched' }, 30_000)
      check(`the checkpoint is fetched from ${String(from)} servers and used (${JSON.stringify(reading)})`, said && reading?.ok === true && reading.fetchedFrom?.length === from)
      expect([said, reading?.ok === true && reading.fetchedFrom?.length]).toEqual([true, from])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      for (const { server } of [...beacons, ...checkpointServers]) server.close()
    }
  })
}

it('uses a checkpoint two servers agree on when the third refuses connections', async () => {
  await fetchesWith('checkpoint-fetch-one-down', async () => {
    const down = await startBeacon(ROOT_A)
    await new Promise<void>((resolve) => { down.server.close(() => { resolve() }) })
    return { beacons: [await startBeacon(ROOT_A), down], checkpointServers: [await startBeacon(ROOT_A, { rootOnly: true })] }
  }, 2)
}, 120_000)

it('goes back an epoch without being stopped by a server that limits block-root requests', async () => {
  await fetchesWith('checkpoint-fetch-rate-limited', async () => ({
    beacons: [await startBeacon(ROOT_A, { newestUnserved: true }), await startBeacon(ROOT_A, { newestUnserved: true, limitsBlockRoots: true })],
    checkpointServers: []
  }), 2)
}, 120_000)

it('uses nothing when the servers disagree, says why, and does not ask them again at once', async () => {
  await runPhase('checkpoint-fetch-disagree', async (check) => {
    const a = await startBeacon(ROOT_A)
    const b = await startBeacon(ROOT_B)
    let app: ElectronApplication | undefined
    try {
      app = await launch([a, b])
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await openEthAddress(app, 'checkpoint-fetch.eth')
      await waitFor(() => a.seen.length === 2 && b.seen.length === 2, 20_000)
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === false && reading.fetchProblem === 'disagree' }, 20_000)
      const days = reading?.ok === false ? Math.round((reading.ageSeconds ?? 0) / 86_400) : undefined
      check(`the page says no checkpoint is usable, that the newest is the release's, 30 days old, and that the servers did not give the same answer (${JSON.stringify(reading)})`, said && reading?.ok === false && reading.problem === 'too-old' && days === 30)
      await openEthAddress(app, 'another-name.eth')
      await delay(ABSENCE_SETTLE_MS)
      check(`nothing asks again by itself (${String(a.seen.length)}, ${String(b.seen.length)})`, a.seen.length === 2 && b.seen.length === 2)
      expect(said).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      a.server.close()
      b.server.close()
    }
  })
}, 120_000)

it('says the network cuts answers short when a server stops part way through its bootstrap while short answers arrive', async () => {
  await runPhase('checkpoint-fetch-cut-short', async (check) => {
    const a = await startBeacon(ROOT_A, { cutsBootstrap: true })
    const b = await startBeacon(ROOT_A)
    let app: ElectronApplication | undefined
    try {
      app = await launch([a, b])
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await openEthAddress(app, 'checkpoint-cut.eth')
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === false && reading.fetchProblem !== undefined }, 30_000)
      check(`the attempt ends on the silence of a begun answer, and says so (${JSON.stringify(reading)})`, said && reading?.ok === false && reading.fetchProblem === 'cut-short')
      expect([said, reading?.ok === false && reading.fetchProblem]).toEqual([true, 'cut-short'])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      for (const { server } of [a, b]) { server.closeAllConnections(); server.close() }
    }
  })
}, 120_000)

/** Presses the error page's Try again in the tab that shows `url`; false when no such page is there. */
async function pressTryAgain (app: ElectronApplication, url: string): Promise<boolean> {
  return await app.evaluate(async ({ webContents }, shown) => {
    const wc = webContents.getAllWebContents().find((c) => c.getURL() === shown)
    if (wc === undefined || wc.isLoading()) return false
    return await wc.executeJavaScript("const link = document.querySelector('a.retry'); link?.click(); link !== null", true) as boolean
  }, url)
}

it('asks again by itself while no server answers, and at once when the person presses Try again', async () => {
  await runPhase('checkpoint-fetch-asks-again', async (check) => {
    let up = false
    const a = await startBeacon(ROOT_A, { down: () => !up })
    const b = await startBeacon(ROOT_A, { down: () => !up })
    const attempts = (): number => a.seen.filter((url) => url === HEADER_PATH).length
    let app: ElectronApplication | undefined
    try {
      app = await launch([a, b])
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await openEthAddress(app, 'checkpoint-retry.eth')
      const again = await waitFor(() => attempts() === 2, 60_000)
      check(`with nothing done, the servers are asked a second time (${String(attempts())})`, again)
      up = true
      // Past the ten seconds in which asking for a page does not end the wait, and well within the thirty of the wait itself.
      await delay(11_000)
      expect(attempts()).toBe(2)
      const pressed = await waitFor(async () => await pressTryAgain(app as ElectronApplication, 'https://checkpoint-retry.eth/'), 5_000)
      check('the error page has Try again', pressed)
      let reading: CheckpointReading | undefined
      const fetched = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === true && reading.source === 'fetched' }, 10_000)
      check(`Try again asks the servers at once, and the checkpoint is fetched (${JSON.stringify(reading)})`, fetched)
      expect([again, pressed, fetched]).toEqual([true, true, true])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      a.server.close()
      b.server.close()
    }
  })
}, 180_000)

/** How long the late servers answer nothing, counted from their start. */
const SILENT_MS = 40_000
/** Past the silence, the wait after the failures met during it, and the page's own reload. */
const FETCHED_WITHIN_MS = 150_000

/** Opens a .eth name before the beacon servers can be reached, or restores a tab of it in a second run, and expects the checkpoint with no click. */
async function fetchesOnceReachable (phase: string, restored: boolean): Promise<void> {
  await runPhase(phase, async (check) => {
    const beacons: Beacon[] = []
    const start = async (): Promise<Beacon[]> => {
      const made = [await startBeacon(ROOT_A, { silentForMs: SILENT_MS }), await startBeacon(ROOT_A, { silentForMs: SILENT_MS })]
      beacons.push(...made)
      return made
    }
    const continues = async (profile: string): Promise<void> => {
      await writeFile(join(profile, 'settings.json'), JSON.stringify({ version: 1, values: { 'startup.mode': 'continue' } }))
    }
    let app: ElectronApplication | undefined
    try {
      let profile: string | undefined
      app = await launch(await start(), [], restored ? { seedProfile: continues } : {})
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await openEthAddress(app, 'checkpoint-late.eth')
      if (restored) {
        // Only a tab whose page is there is kept for the next start.
        const shown = await waitFor(async () => await (app as ElectronApplication).evaluate(({ webContents }) => webContents.getAllWebContents().some((c) => c.getURL() === 'https://checkpoint-late.eth/' && !c.isLoading())), 90_000)
        check('the first run shows a page for the name', shown)
        profile = profileDirOf(app) ?? ''
        await closeElectron(app, { keepProfile: true })
        app = undefined
        // The servers fall silent again for the start that restores the tab.
        app = await launch(await start(), [], { reuseProfile: profile })
      }
      let reading: CheckpointReading | undefined
      const fetched = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === true && reading.source === 'fetched' }, FETCHED_WITHIN_MS)
      check(`the checkpoint is fetched with no click (${JSON.stringify(reading)})`, fetched)
      expect(fetched).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      for (const { server } of beacons) { server.closeAllConnections(); server.close() }
    }
  })
}

it('[app:eth-page-opens-by-itself] a .eth name opened before the checkpoint servers can be reached gets its checkpoint once they can', async () => {
  await fetchesOnceReachable('checkpoint-fetch-late', false)
}, 300_000)

it('[app:eth-page-opens-by-itself] a .eth tab restored before the checkpoint servers can be reached gets its checkpoint once they can', async () => {
  await fetchesOnceReachable('checkpoint-fetch-late-restored', true)
}, 300_000)

it('uses a checkpoint dated by the servers\' time when this computer\'s clock is an hour behind it, and a report says so', async () => {
  await runPhase('checkpoint-fetch-clock-behind', async (check) => {
    // The head is some thirteen minutes old by the servers' clock, so about 47 minutes in the future by this computer's.
    const a = await startBeacon(ROOT_A, { aheadMs: HOUR_AHEAD_MS, behindSeconds: 800 })
    const b = await startBeacon(ROOT_A, { aheadMs: HOUR_AHEAD_MS, behindSeconds: 800 })
    let app: ElectronApplication | undefined
    try {
      app = await launch([a, b])
      await waitFor(async () => app !== undefined && await shellWindowCount(app) === 2)
      await waitForAddressBarStable(findChrome(app))
      await openEthAddress(app, 'checkpoint-fetch.eth')
      await waitFor(() => a.seen.length === 3 && b.seen.length === 2, 20_000)
      let reading: CheckpointReading | undefined
      const said = await waitFor(async () => { reading = await readingOf(app as ElectronApplication); return reading?.ok === true && reading.source === 'fetched' }, 20_000)
      check(`the checkpoint is fetched and used (${JSON.stringify(reading)})`, said)
      const report = await reportStatingTheClock(app)
      const clock = /Clock: 3[56]\d\d s behind the servers/.test(report)
      check(`a report says the clock is an hour behind (${report.slice(-600)})`, clock)
      expect([said, clock]).toEqual([true, true])
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      a.server.close()
      b.server.close()
    }
  })
}, 120_000)
