// A Swarm node the person names by a name is judged by where its answers connected, as well as by what the name resolved to. The lookup runs once
// before the request and the network stack looks the name up again for the request, so a name whose answer changes between the two would connect
// to this computer while the lookup said it was public. Two names are mapped to this computer here: one the address check is told is a website of
// the run's own (its connection is let through, which shows the browser reports the address of an answer to a request of the node's, and a tunnel-free
// node by name works end to end), and one it is told is public whose connection is judged as any (a name that was re-pointed after it was judged). The
// second is refused in words with its answer cancelled unread, nothing is kept, and the report counts it by kind and never by address.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/swarm/e2e/e2e-swarm-own-node-name.test.ts
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import type { SwarmPublishingReading } from '../../../main/diagnostics/publishing-stated.js'
import { CHECK_WORDS } from '../publisher/own-node/words.js'
import { assertNoElectronSurvivors } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { HERMETIC_RESOLVER } from '../../../../test/support/smoke-helpers.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'
import { verifierListening } from '../../../../test/integrations/code-support.js'
import { nameNode, OWN_TOKEN, startOwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import type { OwnBee } from '../../../../test/integrations/swarm-own-node-support.js'
import { startWorld } from '../../../../test/integrations/swarm-publish-support.js'
import type { World } from '../../../../test/integrations/swarm-publish-support.js'

/** A name the run treats as a website of its own, and a name it is told is public that the browser nevertheless maps to this computer. */
const HOST_FIXTURE = 'swarm-node-a.test'
const HOST_REBIND = 'swarm-node-rebind.test'

let app: ElectronApplication
let world: World
let bee: OwnBee
let chrome: Page
let dir: string

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-test-swarm-own-node-name-'))
  const tls = selfSigned(dir, [HOST_FIXTURE, HOST_REBIND])
  world = await startWorld()
  bee = await startOwnBee({ token: OWN_TOKEN, tls, cacheable: true })
  const rules = `--host-resolver-rules=MAP ${HOST_FIXTURE} 127.0.0.1, MAP ${HOST_REBIND} 127.0.0.1, ${HERMETIC_RESOLVER.replace('--host-resolver-rules=', '')}`
  const launched = await launchShell({ env: world.env, args: [rules, `--ignore-certificate-errors-spki-list=${tls.spki}`] })
  app = launched.app
  chrome = launched.chrome
  expect(await verifierListening(app)).toBe(true)
  await app.evaluate((_electron, [fixture, port, rebinding]) => {
    const hook = (globalThis as unknown as { __orivonDevWebFetch?: { fixtures: (names: string[], ports: string[], rebinding: string[]) => void } }).__orivonDevWebFetch
    if (hook === undefined) throw new Error('the fixture seam is not in this build (npm run test:e2e builds with ORIVON_ENABLE_DEV_GRANT=1)')
    hook.fixtures([fixture as string], [port as string], [rebinding as string])
  }, [HOST_FIXTURE, String(bee.port), HOST_REBIND] as const)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([world.close(), bee.close()])
  rmSync(dir, { recursive: true, force: true })
  expect(await assertNoElectronSurvivors()).toEqual([])
})

async function reading (): Promise<SwarmPublishingReading> {
  return await app.evaluate(() => globalThis.__orivonDevSwarmPublisher?.stats.reading()) as SwarmPublishingReading
}

const nameOf = (host: string): string => `https://${host}:${String(bee.port)}`
const hostsAsked = (): string[] => bee.seen.map((each) => String(each.headers.host).replace(/:\d+$/, ''))

it('[app:swarm-own-node-name-judged-by-connection] keeps a node named by a name when its answers connect where the name was judged to lead, and keeps nothing and says so in words when an answer connected to this computer, counting it by kind and never by address', async () => {
  const settings = await openPackagePage(app, chrome, 'orivon.swarm')
  await settings.waitForSelector('#own-node-state')

  // The browser reports where each answer to a request of the node's connected, so a node by a name that is let through is asked and kept.
  const kept = await nameNode(settings, nameOf(HOST_FIXTURE), OWN_TOKEN)
  expect(kept).toMatch(/answered as a Swarm node/)
  expect(hostsAsked()).toContain(HOST_FIXTURE)
  expect(bee.seen.at(-1)?.headers.authorization).toBe(`Bearer ${OWN_TOKEN}`)
  const afterKept = await reading()
  expect(afterKept.ownNode.cancelled).toMatchObject({ 'connected-inside': 0, unobserved: 0, proxy: 0 })

  // The node says its answers may be cached for an hour; a cached answer carries no report of where it came from, so none is taken from a cache.
  const healthAsked = bee.gets('/health').length
  expect(await nameNode(settings, nameOf(HOST_FIXTURE))).toMatch(/answered as a Swarm node/)
  expect(bee.gets('/health')).toHaveLength(healthAsked + 1)

  // A name the lookup called public that connects to this computer is refused. The request itself reached the listener there (the address was only
  // known once the connection was made), and nothing of its answer was read: the node is not kept and the one kept before stays as it was.
  const refused = await nameNode(settings, nameOf(HOST_REBIND), OWN_TOKEN)
  expect(refused).toBe(CHECK_WORDS.inside)
  expect(hostsAsked()).toContain(HOST_REBIND)
  expect((await settings.locator('#own-node-state').first().textContent()) ?? '').toMatch(/answered as a Swarm node/)

  const counts = await reading()
  expect(counts.ownNode.cancelled).toMatchObject({ 'connected-inside': 1, unobserved: 0, proxy: 0 })
  expect(counts.ownNode.checks).toMatchObject({ ok: 2, inside: 1 })
  expect(JSON.stringify(counts)).not.toMatch(/127\.0\.0\.1|swarm-node|tok-9f2c/)
}, QA_TEST_TIMEOUT_MS)
