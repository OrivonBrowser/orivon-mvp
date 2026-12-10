// A Swarm node the person names by a public name is judged by where the name leads, at every dial, by the browser's own check of a connection: the Swarm node's page resolves nothing itself
// and dials only the addresses that check hands back, so a name that leads to this computer is refused whatever the person typed while nothing the page holds names that address (its wildcard covers only a public address, and a name is never asked about), and nothing reaches the
// listener there. Here a name is mapped to this computer by the run's resolver and a stand-in Bee node listens there. The person names the node by that name: nothing is kept and the stand-in
// hears nothing. The page, asked to open a connection to the name itself, is refused by the browser, and the same page's connection to the stand-in's address, which the person allows when the
// browser asks, is let through: the refusal of the name is the browser's judgment of where it leads, not the network's. The report counts the check by kind and never by name or address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-own-node-name.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { SwarmPublishingReading } from '../publisher/stats.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, readQuestion, stubNativeDialogs, waitQuestion } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { HERMETIC_RESOLVER } from '../../../../test/support/smoke-helpers.mjs'
import { verifierListening } from '../../../../test/integrations/code-support.js'
import { nameNode, openOwnNodeRow, OWN_TOKEN, startOwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import type { OwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import { startPageWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { World } from '../../../../test/integrations/swarm-publish-support.js'
import { inNodePage } from './swarm-node-page.test-helpers.js'

/** A name that looks public to every check made before the connection and that the run's resolver maps to this computer. */
const HOST_REBIND = 'swarm-node-rebind.test'

let app: ElectronApplication
let world: World
let bee: OwnBee
let chrome: Page

beforeAll(async () => {
  world = await startPageWorld()
  bee = await startOwnBee({ token: OWN_TOKEN })
  const rules = `--host-resolver-rules=MAP ${HOST_REBIND} 127.0.0.1, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
  const launched = await launchShell({ env: world.env, args: [rules] })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([world.close(), bee.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function reading (): Promise<SwarmPublishingReading> {
  // Nothing exposes this seam now (the browser installs no publisher), so this reads nothing until the node's counts reach the report.
  return await app.evaluate(() => (globalThis as { __orivonDevSwarmPublisher?: { stats: { reading: () => unknown } } }).__orivonDevSwarmPublisher?.stats.reading()) as SwarmPublishingReading
}

/** A connection the Swarm node's page opens with its own sockets, to `host`:`port`: how it ended, as the code the browser gave it. */
async function pageConnects (host: string, port: number): Promise<string | undefined> {
  return await inNodePage<string>(app, `(async () => {
    try {
      const socket = await orivonIntegration.net.connect({ host: ${JSON.stringify(host)}, port: ${String(port)} })
      await socket.close().catch(() => {})
      return 'connected'
    } catch (error) {
      return String(error?.code ?? error)
    }
  })()`)
}

const hostsAsked = (): string[] => bee.seen.map((each) => String(each.headers.host).replace(/:\d+$/, ''))

it('[app:swarm-own-node-name-judged-where-it-leads] keeps no node named by a public name that leads to this computer, never lets the Swarm node\'s page dial it, and counts the check by kind and never by name or address', async () => {
  const settings = await openOwnNodeRow(app, chrome)

  // The person names the node by the name: it is a public name over https, which the address rule accepts, and nothing is kept and nothing reaches the listener the name leads to.
  expect(await nameNode(settings, `https://${HOST_REBIND}:${String(bee.port)}`, OWN_TOKEN)).not.toMatch(/answered as a Swarm node/)
  expect((await settings.locator('#own-node-state').first().textContent()) ?? '').toMatch(/No node of yours is named/)
  expect(bee.seen).toEqual([])
  expect(await questionGone(app)).toBe(true)

  // The page, asked to open a connection to the name, is refused by the browser's check of where the name leads, and is not asked about: the page's wildcard covers only a public address, and a name never
  // authorises a private one. The listener the name is mapped to hears nothing.
  expect(await pageConnects(HOST_REBIND, bee.port)).toBe('denied')
  expect(await questionGone(app)).toBe(true)
  expect(bee.seen).toEqual([])

  // The same page's connection to the listener's own address is asked about at its first dial, and let through once the person says yes: the listener answers when the browser lets a connection to it
  // through, so the refusal of the name was the browser's judgment and not the network's.
  const connecting = pageConnects('127.0.0.1', bee.port)
  const said = await readQuestion(await waitQuestion(app))
  // The sheet names the listener's own address, never the name that was mapped to it.
  expect(said.message).toBe('⚠ Connect to 127.0.0.1')
  expect(JSON.stringify(said)).not.toContain(HOST_REBIND)
  await answerQuestion(app, 'Allow')
  expect(await connecting).toBe('connected')

  // The report counts the check by how it ended, and holds no name, address or token.
  const counts = await reading()
  expect(counts.ownNode.checks).toMatchObject({ ok: 0, unreachable: 1 })
  expect(counts.ownNode.lastCheck).toBe('unreachable')
  expect(JSON.stringify(counts)).not.toMatch(/127\.0\.0\.1|swarm-node|tok-9f2c/)
  expect(hostsAsked()).not.toContain(HOST_REBIND)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS)
