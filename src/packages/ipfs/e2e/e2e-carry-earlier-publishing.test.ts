// A profile that comes from an earlier build keeps its published sites reachable at launch: the browser offers the word an earlier version kept in the profile (`ipfs-publishing.json`, "the node held something") to the
// node's page, which keeps it in its own storage and starts the node with its port and asks it what it holds, with no page of any site opened. The earlier file is removed only once the page holds the word, and the
// profile records the end of the move.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ipfs/e2e/e2e-carry-earlier-publishing.test.ts
import { existsSync, readFileSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { createFixtureNetwork } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { ipfsGatewayEnv, startNamedGateway } from '../../../../test/support/ipfs-gateway-names.js'
import { assertNoElectronSurvivors, profileDirOf } from '../../../../test/support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { stubNativeDialogs } from '../../../../test/support/question-support.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { PUBLISHING_CARRY_STATE, PUBLISHING_FILE } from '../publishing-file.js'

const RELAY = '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooWT1YgJCM1X5ddHQBWwPU3uv51jpH4QBMkgzzgjxDy9xja'
/** How long the node's page is given to take the word and ask the node what it holds after the browser starts. */
const RESUME_BOUND_MS = 90_000

let app: ElectronApplication
let node: Awaited<ReturnType<typeof startNamedGateway>>
let publicGateway: Awaited<ReturnType<typeof startNamedGateway>>

beforeAll(async () => {
  node = await startNamedGateway({}, { features: 'add,pin,car,provide,ipns,sealed-keys', network: createFixtureNetwork() })
  publicGateway = await startNamedGateway({})
  const launched = await launchShell({
    seedProfile: async (dir) => {
      await writeFile(join(dir, 'settings.json'), JSON.stringify({ version: 1, values: { 'web3.ipfsPublishRelay': RELAY } }))
      // What an earlier build left: the node held something it announces or names when it was last asked.
      await writeFile(join(dir, PUBLISHING_FILE), JSON.stringify({ version: 1, held: true }))
    },
    env: {
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ...ipfsGatewayEnv(publicGateway),
      ORIVON_TEST_DOH: `${publicGateway.url}/dns-query`,
      ORIVON_TEST_IPFS_NODE: node.url,
      ORIVON_TEST_IPFS_NODE_RETRY_WAIT_MS: '500'
    }
  })
  app = launched.app
  await stubNativeDialogs(app)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all([node.close(), publicGateway.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('asks the node what it holds at launch, with no page opened, for a profile whose earlier build said it held something, and removes the earlier file once the page has the word', async () => {
  const profile = profileDirOf(app) ?? ''
  expect(profile).not.toBe('')
  expect(await waitFor(() => node.countOf('/orivon/publishing') > 0, RESUME_BOUND_MS), 'the node was asked what it holds').toBe(true)
  expect(await waitFor(() => !existsSync(join(profile, PUBLISHING_FILE)), RESUME_BOUND_MS), 'the earlier file was removed').toBe(true)
  expect(JSON.parse(readFileSync(join(profile, PUBLISHING_CARRY_STATE), 'utf8'))).toEqual({ state: 'done' })
}, QA_TEST_TIMEOUT_MS)
