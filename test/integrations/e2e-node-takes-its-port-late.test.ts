// A page opened while the node its content is read through is still starting, in the real shell: the node is an integration's page that has not taken the loopback port its declaration lists yet, and the protocol
// that serves the address, of the same package, reads through that port. The page waits and loads by itself once the node listens, and nothing shows a failure meanwhile. A node that takes too long ends in a plain
// page, and that page loads again by itself the moment the node is up, with nobody pressing anything. The node is the port fixture (`hold: 'when-told'`), so the spec says when it listens, and the protocol is the
// fixture protocol with that port as its source.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-node-takes-its-port-late.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { FIXTURE_SCHEME, fixtureProtocolBeside } from '../apps/integrations/fixture-protocol/site.mjs'
import { startPointerSource } from '../apps/integrations/fixture-protocol/pointer-source.mjs'
import { connectCapabilities } from '../apps/integrations/site-files.mjs'
import { NODE_START_WAIT_MS } from '../../src/main/integration-host/node-starts.js'
import { ADDRESS_BAR_STABLE_TIMEOUT_MS, APP_CLOSE_RACE_MS, clickAddressBarRetrying, closeElectronApp, runPhase } from '../support/e2e-helpers.js'
import { assertNoElectronSurvivors, DEFAULT_ACTION_TIMEOUT_MS, mainOutput } from '../support/launch-electron.mjs'
import { launchShell } from '../support/qa-helpers.js'
import { activeTabInfo, evaluateRetrying, findViewShowing, waitFor, waitForTab } from '../support/smoke-helpers.mjs'
import { connectionWaits, freeLoopbackPort, listFixtureNode, restartFixtureNode, takeFixturePort } from './node-port-listing.js'
import { answersOf, recordAnswers } from './page-answers-support.js'

const TEST_TIMEOUT_MS = ADDRESS_BAR_STABLE_TIMEOUT_MS * 2 + DEFAULT_ACTION_TIMEOUT_MS * 10 + APP_CLOSE_RACE_MS + NODE_START_WAIT_MS + 240_000
const addressOf = (name: string): string => `${FIXTURE_SCHEME}://${name}/`
const hostOf = (name: string): string => `https://${name}.${FIXTURE_SCHEME}.orivon/`
const page = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

it('[app:page-waits-for-a-node-that-is-starting] a page opened while its node has not taken its port waits and loads by itself, and one whose node took too long loads again by itself once the node is up', async () => {
  await runPhase('node-takes-its-port-late', async (check) => {
    const source = await startPointerSource()
    source.setUpdates('waits', [page('read through a late node')])
    source.setUpdates('returns', [page('read once the node came')])
    const port = await freeLoopbackPort()
    const node = `http://127.0.0.1:${String(port)}`
    const listing = await listFixtureNode(port, { hold: 'when-told', standIn: Number(new URL(source.url).port), companion: fixtureProtocolBeside({ protocolId: 'reader', protocolName: 'Pebble reader', pointer: { source: node }, capabilities: connectCapabilities(node) }) })
    let app: ElectronApplication | undefined
    try {
      const launched = await launchShell({ env: listing.env })
      app = launched.app
      const { chrome } = launched
      await recordAnswers(app)

      // ---- 1. the node listens a while after the page was opened ----
      const opened = launched.app
      const from = mainOutput(opened).length
      await restartFixtureNode(opened)
      await clickAddressBarRetrying(chrome, addressOf('waits'))
      const held = await waitFor(async () => connectionWaits(opened, port, from) || (await answersOf(opened, hostOf('waits'))).length > 0, 30_000)
      const waiting = await answersOf(opened, hostOf('waits'))
      check(`the page waits, with no answer shown, while the node has not taken its port (${JSON.stringify(waiting)})`, held && waiting.length === 0 && source.requests.length === 0)
      const taken = await takeFixturePort(app)
      check(`the node takes its port (${JSON.stringify(taken)})`, taken.ok)
      const loaded = await waitForTab(chrome, { address: addressOf('waits'), title: 'read through a late node' }, 60_000)
      const answers = await answersOf(app, hostOf('waits'))
      check(`the page loads by itself, read through the node, and showed no failure on the way (${JSON.stringify([loaded.info, answers])})`, loaded.ok && answers.join() === '200')

      // ---- 2. the node takes longer than a start is given ----
      await restartFixtureNode(app)
      await clickAddressBarRetrying(chrome, addressOf('returns'))
      const began = Date.now()
      const failed = await waitForTab(chrome, { title: 'Cannot check this site right now' }, NODE_START_WAIT_MS + 30_000)
      const tookMs = Date.now() - began
      const view = findViewShowing(app, chrome, hostOf('returns'))
      const words = view === undefined ? '' : await evaluateRetrying(view, () => document.body.innerText)
      check(`a node that does not come up ends in a plain page, after its time and not long after (${String(tookMs)} ms; ${JSON.stringify([failed.info, words])})`, failed.ok && tookMs < NODE_START_WAIT_MS + 10_000 && words.includes('Try again'))
      const late = await takeFixturePort(app)
      check(`the node takes its port in the end (${JSON.stringify(late)})`, late.ok)
      const returned = await waitForTab(chrome, { address: addressOf('returns'), title: 'read once the node came' }, 60_000)
      check(`the page loads again by itself, with nothing pressed (${JSON.stringify([returned.info, await answersOf(app, hostOf('returns'))])})`, returned.ok)

      // ---- 3. with the node up, a page loads as it always did ----
      await clickAddressBarRetrying(chrome, addressOf('waits'))
      const again = await waitForTab(chrome, { address: addressOf('waits'), title: 'read through a late node' }, 30_000)
      check(`with the node up a page loads at once (${JSON.stringify(again.ok ? again.info : await activeTabInfo(chrome))})`, again.ok)

      expect(held).toBe(true)
      expect(waiting).toEqual([])
      expect(loaded.ok).toBe(true)
      expect(answers).toEqual([200])
      expect(failed.ok).toBe(true)
      expect(tookMs).toBeLessThan(NODE_START_WAIT_MS + 10_000)
      expect(returned.ok).toBe(true)
      expect(again.ok).toBe(true)
    } finally {
      if (app !== undefined) await closeElectronApp(app, APP_CLOSE_RACE_MS)
      listing.dispose()
      await source.close()
    }
  })
}, TEST_TIMEOUT_MS)
