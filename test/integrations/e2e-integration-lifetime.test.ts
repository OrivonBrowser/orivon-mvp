// How long an integration's host lives. Closing the last window quits the browser while two offscreen hosts are live and every host's
// renderer is gone with it; a node that asked for Background execution runs with no tab of its site open and is there from the browser's
// start; a node that did not sleeps after its idle time and comes back on the next call; a host that crashes is started again on the
// supervisor's backoff; and a node that does not answer three times is failing, skipped by the router and shown on the Available
// networks card.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-integration-lifetime.test.ts
import { afterAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors, mainOutput, waitForPidExit } from '../support/launch-electron.mjs'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, runPhase } from '../support/e2e-helpers.js'
import type { ElectronApplication, Page } from 'playwright'
import { delay, findChrome, waitFor } from '../support/smoke-helpers.mjs'
import { NODE_ADDRESSES } from '../apps/integrations/node-pages/eth-site.mjs'
import { IPFS_DECLARATION_ID } from '../../src/packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../src/packages/ipfs/listing.js'
import { withOnlyPackets } from '../support/preinstalled-packets.js'
import { seam } from './channel-support.js'
import type { Routed } from '../../src/main/dev/dev-integration-calls.js'
import { ETH, PROBE, PROBE_ORIGIN, hostPids, integrationCardsOf, launchSites, lifetimeOf, liveHostPid, liveHosts, openNetworks, reaches, startHost } from './lifetime-support.js'
import type { LifetimeRun } from './lifetime-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 4 + APP_CLOSE_RACE_MS * 3 + 600_000
/** Every host's renderer is gone within this of the last window closing. */
const QUIT_WITHIN_MS = 5_000
/** How long an on-demand host may go unused in these runs; the ordinary time is ten minutes. */
const IDLE_MS = 3_000
/** A deadline long enough to count against a node that misses it, and short enough to wait for. */
const DEADLINE_MS = 1_500
/** The router lets one call through to a failing integration this long after its last strike. */
const RETRY_AFTER_MS = 60_000
const pagesAt = async (app: ElectronApplication, origin: string): Promise<number> => await seam<number>(app, 'pagesAt', origin)
const call = async (run: LifetimeRun, request: { fn: string, args: unknown[], timeoutMs?: number }): Promise<Routed> => await seam<Routed>(run.app, 'routed', { code: ETH, provider: run.node, ...request })

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('closing the last window quits while two offscreen hosts are live, and no host renderer outlives the browser', async () => {
  await runPhase('lifetime-quit', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[lifetime-quit] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchSites({ nodeBackground: true, probe: true })
    try {
      const { app } = run
      for (const principal of [run.node, PROBE]) {
        const started = await startHost(app, principal)
        if (!started.ok) throw new Error(`the host of ${principal} did not start: ${JSON.stringify(started)}`)
      }
      const live = await liveHosts(app)
      const pids = await hostPids(app)
      check(`two hosts are live, each in a renderer of its own (${JSON.stringify([live, pids])})`, live.length === 2 && pids.length === 2 && new Set(pids).size === 2)

      const appPid = app.process().pid
      const exit = new Promise<number | null>((resolve) => { app.process().once('exit', (code) => { resolve(code) }) })
      const closedAt = Date.now()
      // Not awaited: the window closing takes this call's own target with it.
      void app.evaluate(({ BaseWindow }) => { BaseWindow.getAllWindows()[0]?.close() }).catch(() => {})
      // macOS keeps the app resident when its last window closes (src/main/index.ts, window-all-closed); the process ends only on an explicit quit.
      if (process.platform === 'darwin') {
        check('on macOS the process stays resident with its last window closed', await waitFor(async () => (await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().length)) === 0) && app.process().exitCode === null)
        void app.evaluate(({ app: electronApp }) => { electronApp.quit() }).catch(() => {})
      }
      const outcome = await Promise.race([exit, delay(QUIT_WITHIN_MS * 3).then(() => 'still running' as const)])
      const quitIn = Date.now() - closedAt
      check(`the browser quit with exit code 0 (${String(outcome)}, ${String(quitIn)} ms)`, outcome === 0)
      check(`and it quit within ${String(QUIT_WITHIN_MS)} ms of the last window closing, on every platform that quits with it`, process.platform === 'darwin' || quitIn <= QUIT_WITHIN_MS, `${String(quitIn)} ms`)
      const gone = await Promise.all([appPid, ...pids].map(async (pid) => pid === undefined || await waitForPidExit(pid, QUIT_WITHIN_MS)))
      check(`neither the browser nor a host's renderer is left running (${JSON.stringify(gone)})`, gone.every(Boolean))
      check('the main process printed no uncaught exception', !mainOutput(app).includes('uncaught exception'))
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a node that asked for Background execution is up from the browser start with no tab of its site open, and an on-demand one sleeps after its idle time and starts again on the next call', async () => {
  await runPhase('lifetime-background', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[lifetime-background] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    const run = await launchSites({ nodeBackground: false, probe: true, env: { ORIVON_TEST_INTEGRATION_IDLE_MS: String(IDLE_MS) } })
    try {
      check('nothing runs before the browser is started again: a host is not started by the install', (await liveHosts(run.app)).length === 0)
      await run.relaunch()
      const { app } = run
      const probe = await reaches(app, PROBE, ['running'])
      check(`the background integration is running without anyone asking (${JSON.stringify(probe)})`, probe !== undefined)
      check('and no tab of its site is open', await pagesAt(app, PROBE_ORIGIN) === 0)
      const node = await lifetimeOf(app, run.node)
      check(`the on-demand one is not started with the browser (${JSON.stringify(node)})`, node.state === 'idle' && !(await liveHosts(app)).includes(run.node))

      // The idle time counts from the call that asked (the manager notes the use before the host is made), so the clock starts here, not when the host is up.
      const startedAt = Date.now()
      const started = await startHost(app, run.node)
      check('a call starts the on-demand host', started.ok && (await reaches(app, run.node, ['running'])) !== undefined)
      check('and nothing about it is a page of its site', await pagesAt(app, run.nodeOrigin) === 0)
      const asleep = await reaches(app, run.node, ['sleeping', 'idle'], IDLE_MS + 15_000)
      const sleptAfter = Date.now() - startedAt
      check(`it sleeps once it has gone unused for its idle time (${JSON.stringify(asleep)}, ${String(sleptAfter)} ms)`, asleep !== undefined && sleptAfter >= IDLE_MS)
      check('and its host is gone, while the background one is still there', await waitFor(async () => !(await liveHosts(app)).includes(run.node)) && (await liveHosts(app)).includes(PROBE) && (await hostPids(app)).length === 1)
      check('the background integration was not put to sleep with it', (await reaches(app, PROBE, ['running'], 1_000)) !== undefined)

      const again = await call(run, { fn: 'chainId', args: [], timeoutMs: 15_000 })
      check(`the next call starts it again and is answered (${JSON.stringify(again)})`, again.ok && again.value !== undefined && (await liveHosts(app)).includes(run.node))
      check('a call keeps it awake: the idle time counts from the last one', await (async () => {
        await delay(IDLE_MS * 0.6)
        const kept = await call(run, { fn: 'chainId', args: [], timeoutMs: 15_000 })
        await delay(IDLE_MS * 0.6)
        return kept.ok && (await lifetimeOf(app, run.node)).state === 'running'
      })())
    } finally {
      await run.close()
    }
  })
}, TEST_TIMEOUT_MS)

it('a host that crashes is started again on the supervisor\'s backoff, and one that crashes three times is failing, left stopped, and said so on the Available networks card', async () => {
  await runPhase('lifetime-crash', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[lifetime-crash] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    // Only the IPFS package's reader is added, which reads the address each site is served from: any other packet row that needs a node shows its own card (the package's node does, standing Off for its reading row), and the toolbar dot is amber while a card waits for the person, so this spec's card and dot would not be told from it.
    const packets = withOnlyPackets({ [IPFS_PACKET.name]: [IPFS_DECLARATION_ID] })
    const run = await launchSites({ nodeBackground: false, env: packets.env })
    try {
      const { app } = run
      const first = await startHost(app, run.node)
      if (!first.ok) throw new Error(`the host did not start: ${JSON.stringify(first)}`)
      const restarts: number[] = []
      for (let crash = 1; crash <= 2; crash++) {
        const pid = await liveHostPid(app)
        if (pid === undefined) throw new Error('no host to crash')
        const killedAt = Date.now()
        process.kill(pid, 'SIGKILL')
        // A host the supervisor started again has a renderer of its own: the dying one answers the old pid or 0, never a new live one.
        const back = await waitFor(async () => {
          const started = (await hostPids(app)).some((next) => next > 0 && next !== pid)
          return started && (await lifetimeOf(app, run.node)).state === 'running'
        }, 30_000)
        restarts.push(Date.now() - killedAt)
        check(`crash ${String(crash)}: the host is started again with a renderer of its own (${String(restarts[crash - 1])} ms)`, back)
      }
      check(`and each wait is the supervisor's backoff: a second at first, then longer (${JSON.stringify(restarts)})`, (restarts[0] ?? 0) >= 900 && (restarts[1] ?? 0) >= 1_900 && (restarts[1] ?? 0) > (restarts[0] ?? 0))
      check('two crashes do not make it failing', (await lifetimeOf(app, run.node)).failing === undefined)

      const last = await liveHostPid(app)
      if (last === undefined) throw new Error('no host to crash')
      process.kill(last, 'SIGKILL')
      const failed = await reaches(app, run.node, ['failed'], 30_000)
      check(`the third crash makes it failing (${JSON.stringify(failed)})`, failed?.failing?.strikes === 3 && failed.failing.kind === 'crash')
      await delay(4_000)
      check('and the supervisor does not start it again meanwhile', (await liveHosts(app)).length === 0 && (await hostPids(app)).length === 0)

      const popup = await openNetworks(app)
      const cardsShown = await (async () => {
        await waitFor(async () => (await integrationCardsOf(popup)).length > 0)
        return await integrationCardsOf(popup)
      })()
      check(`the card says which one and why (${JSON.stringify(cardsShown)})`, cardsShown.length === 1 && cardsShown[0]?.name === 'Chain node' && cardsShown[0].type === 'network node' && cardsShown[0].state === 'Failing: stopped 3 times' && cardsShown[0].button === 'Open in Integrations')
      const dot = await waitFor(async () => (await findChrome(app).locator('#networks-btn .networks-dot').getAttribute('data-dot')) === 'red', 10_000)
      check('and the toolbar dot is red while it shows', dot)
    } finally {
      await run.close()
      packets.dispose()
    }
  })
}, TEST_TIMEOUT_MS)

it('a node that does not answer three times is failing, skipped by the router, shown on the Available networks card with a button into the Integrations page, and used again once a call it is let through answers', async () => {
  await runPhase('lifetime-timeouts', async (record) => {
    const check = (name: string, pass: boolean, detail?: string): void => {
      console.log(`[lifetime-timeouts] ${pass ? 'ok' : 'FAILED'}: ${name}${detail === undefined ? '' : ` -- ${detail}`}`)
      record(name, pass, detail)
    }
    // Only the IPFS package's reader is added, as in the test above: the toolbar dot is red while a card says Failing.
    const packets = withOnlyPackets({ [IPFS_PACKET.name]: [IPFS_DECLARATION_ID] })
    const run = await launchSites({ nodeBackground: false, secondNode: true, env: packets.env })
    try {
      const { app } = run
      const started = await startHost(app, run.node)
      if (!started.ok) throw new Error(`the host did not start: ${JSON.stringify(started)}`)
      const chrome = findChrome(app)
      const dotOf = async (): Promise<string | null> => await chrome.locator('#networks-btn .networks-dot').getAttribute('data-dot')
      const answered = await call(run, { fn: 'chainId', args: [], timeoutMs: 15_000 })
      check(`a node that answers has no card and no strike (${JSON.stringify(answered)})`, answered.ok && (await lifetimeOf(app, run.node)).failing === undefined)

      for (let miss = 1; miss <= 2; miss++) {
        const slow = await call(run, { fn: 'getBalance', args: [NODE_ADDRESSES.slow], timeoutMs: DEADLINE_MS })
        check(`miss ${String(miss)}: the call ends at its deadline (${JSON.stringify(slow)})`, !slow.ok && slow.code === 'timeout')
      }
      const before = await lifetimeOf(app, run.node)
      check(`two misses are not enough (${JSON.stringify(before)})`, before.failing === undefined && before.state === 'running')
      const third = await call(run, { fn: 'getBalance', args: [NODE_ADDRESSES.slow], timeoutMs: DEADLINE_MS })
      check(`miss 3 ends the same way (${JSON.stringify(third)})`, !third.ok && third.code === 'timeout')
      const failing = await reaches(app, run.node, ['failed'], 10_000)
      check(`the third miss makes it failing and the router skips it (${JSON.stringify(failing)})`, failing?.failing?.strikes === 3 && failing.failing.kind === 'deadline' && failing.skipped)
      const skipped = await call(run, { fn: 'chainId', args: [], timeoutMs: 15_000 })
      check(`a call that names it finds no provider, since it is skipped (${JSON.stringify(skipped)})`, !skipped.ok && skipped.code === 'unavailable' && skipped.ms < DEADLINE_MS)

      const fallback = await seam<Routed>(app, 'routed', { code: ETH, fn: 'chainId', args: [], timeoutMs: 15_000 })
      check(`a call that names no provider goes to the next row while the first is skipped (${JSON.stringify(fallback)})`, fallback.ok && fallback.ms < DEADLINE_MS && (await liveHosts(app)).includes(run.second))
      check('and the second node is well', (await lifetimeOf(app, run.second)).failing === undefined)

      const popup = await openNetworks(app)
      await waitFor(async () => (await integrationCardsOf(popup)).length > 0)
      const shown = await integrationCardsOf(popup)
      check(`the Available networks popup has a card for it (${JSON.stringify(shown)})`, shown.length === 1 && shown[0]?.name === 'Chain node' && shown[0].type === 'network node' && shown[0].state === 'Failing: did not answer 3 times' && shown[0].button === 'Open in Integrations')
      check('the toolbar dot is red', await waitFor(async () => await dotOf() === 'red', 10_000))
      await popup.locator('#integrations .open-integrations').click()
      check('the button gives the popup way', await waitFor(() => app.windows().every((window) => window.isClosed() || !window.url().endsWith('/renderer/networks/index.html'))))
      const healthPage = (): Page | undefined => app.windows().find((window) => !window.isClosed() && window.url().startsWith('orivon://settings/integrations') && window.url().endsWith('/health'))
      check('and opens the Integrations page at its Health view', await waitFor(() => healthPage() !== undefined, 10_000))
      const health = healthPage()
      check('where the node that fails is listed', health !== undefined && await waitFor(async () => (await health.locator('body').innerText()).includes('Chain node'), 10_000))

      await delay(RETRY_AFTER_MS + 1_000)
      const trial = await call(run, { fn: 'chainId', args: [], timeoutMs: 15_000 })
      check(`once the wait is over a call is let through, and a clean answer recovers it (${JSON.stringify(trial)})`, trial.ok)
      const recovered = await lifetimeOf(app, run.node)
      check(`it is no longer failing or skipped (${JSON.stringify(recovered)})`, recovered.failing === undefined && !recovered.skipped && recovered.state === 'running')
      check('the card is gone and the dot with it', await waitFor(async () => { const now = await dotOf(); return now !== 'amber' && now !== 'red' }, 10_000))
    } finally {
      await run.close()
      packets.dispose()
    }
  })
}, TEST_TIMEOUT_MS + RETRY_AFTER_MS * 2)
