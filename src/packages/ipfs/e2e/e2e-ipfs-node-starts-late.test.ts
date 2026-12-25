// An ipfs:// page that is the first thing opened while Orivon's IPFS node is still starting: the build's reader asks the node at the port its declaration lists before the node's page has taken it, and the page
// waits and loads from the node, with no failure shown and no gateway asked. The node is the port fixture, which takes the port when the spec tells it to and relays it to a fixture gateway.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-ipfs-node-starts-late.test.ts
import { afterAll, expect, it } from 'vitest'
import { connectionWaits, restartFixtureNode, takeFixturePort } from '../../../../test/integrations/node-port-listing.js'
import { answersOf, recordAnswers } from '../../../../test/integrations/page-answers-support.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { clickAddressBarRetrying, closeElectronApp } from '../../../../test/support/e2e-helpers.js'
import { gatewayEnvOf } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, mainOutput } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { NODE_API_PORT } from '../node/declaration.js'
import { listIpfsNodeAndReader } from './ipfs-node-reader-support.js'

const TITLE = 'late node fixture'

afterAll(async () => {
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('an ipfs:// page opened before the node has taken its port waits for it and loads by itself, with no failure shown', async () => {
  const node = await startFixtureGateway({ site: { 'index.html': `<!doctype html><meta charset="utf-8"><title>${TITLE}</title><body>late</body>` } })
  const root = node.roots['site']!
  const listing = await listIpfsNodeAndReader(NODE_API_PORT, Number(new URL(node.url).port), 'when-told')
  const launched = await launchShell({ env: { ...listing.env, ...gatewayEnvOf([]) } })
  try {
    await recordAnswers(launched.app)
    const from = mainOutput(launched.app).length
    const answers = async (): Promise<number[]> => await answersOf(launched.app, `https://${root}.ipfs.orivon/`)
    await restartFixtureNode(launched.app)
    await clickAddressBarRetrying(launched.chrome, `ipfs://${root}`)
    expect(await waitFor(async () => connectionWaits(launched.app, NODE_API_PORT, from) || (await answers()).length > 0, 30_000), 'the reader asked the node').toBe(true)
    expect(await answers(), 'the page waits, with nothing shown, while the node has not taken its port').toEqual([])
    expect((await takeFixturePort(launched.app)).ok, 'the node takes its port').toBe(true)
    const loaded = await waitForTab(launched.chrome, { address: `ipfs://${root}/`, title: TITLE }, 60_000)
    expect(loaded.ok, `the page loads by itself: ${JSON.stringify(loaded.info)}`).toBe(true)
    expect(await answers(), 'the site is the only page the tab showed').toEqual([200])
  } finally {
    await closeElectronApp(launched.app)
    listing.dispose()
    await node.close()
  }
}, QA_TEST_TIMEOUT_MS)
