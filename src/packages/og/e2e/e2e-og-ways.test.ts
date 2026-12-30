// The `.og` package's first resolver in the real shell, on a fresh profile, on a sub-name of a name in the OG.LIMO wrapper. A sub-name that never changed hands opens
// from its `contentHash` text at its own origin and its page information says the name is proven; a sub-name nobody holds under the same parent opens the "nothing here"
// page; og.limo, which the package's second resolver would ask about a name, hears of neither. The Ethereum node is the fixture page node, which says its reads are
// proven and answers from a table of exactly the calls the resolver makes; og.limo is a loopback stand-in (`og-node.test-helpers.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/og/e2e/e2e-og-ways.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { LIMO_WRAPPER } from '../integration/pins.js'
import { ownerCall, ownerResult, startLimo, subNameCalls } from './og-node.test-helpers.js'
import type { LimoStandIn } from './og-node.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { defaultRowsOff } from '../../../../test/support/launch-env.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, findViewShowing, evaluateRetrying, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { clickAddressBarRetrying, navigateToFixture, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { launchPhase, profileOf, rigsEnv, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../../../../test/apps/integrations/node-pages/eth-site.mjs'
import { readNameLines } from '../../../../test/integrations/ens-through-node-support.js'
import { ethNodeOrigin, installEthNode } from '../../../../test/integrations/eth-node-support.js'

const ORIGIN = 'https://og.orivon.eth'
/** Past the checkpoint of the bundled census, so the reads are made at the node's own head. */
const HEAD = 27_000_000
/** Labels that name no site: the parent, the sub-name somebody holds and the one nobody does. */
const PARENT = 'quietlantern'
const HELD = 'shop'
const VACANT = 'vacant'
const PERSON = `0x${'11'.repeat(20)}` as const
const ZERO_ADDRESS = `0x${'00'.repeat(20)}` as const
/** This spec is about the package's own resolvers. The one asked after them is another package's, and its servers are not here (`e2e-unstoppable-og-order.test.ts` has them). */
const ROWS_OFF = `${defaultRowsOff(process.env)},orivon.unstoppable`
const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>sub-name site</title><body>sub-name site</body>' }

let app: ElectronApplication | undefined
let rig: Rig | undefined
let limo: LimoStandIn | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  limo?.close()
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('[app:og-sub-name-in-the-og-limo-wrapper] a sub-name of a .og name opens from the content its holder wrote, shown as proven, one nobody holds shows nothing, and og.limo is asked about neither', async () => {
  // The site's root depends on its files alone, so it is read from a gateway of its own before the node's table is written.
  const probe = await startFixtureGateway({ site: SITE })
  const root = probe.roots['site'] as string
  await probe.close()
  // The registry's owner of the parent is in the table too: a second resolver that wrongly asked about the parent would get an answer, and og.limo would hear of it.
  const calls = { [ownerCall(PARENT)]: { data: ownerResult(LIMO_WRAPPER) }, ...await subNameCalls(HEAD, PARENT, HELD, PERSON, `ipfs://${root}`), ...await subNameCalls(HEAD, PARENT, VACANT, ZERO_ADDRESS, '') }
  const node = ethNodePageSiteFiles({ appId: 'og.ways.node.example', uses: [], table: { head: HEAD, gateways: [], calls } })
  node['table.js'] = `${node['table.js'] ?? ''}window.provesReads = true\n`
  rig = await startRig({ node: await withDeclaredTree(node), site: SITE }, {})
  expect(rig.gateway.roots['site']).toBe(root)
  limo = await startLimo(`ipfs://${root}`)

  app = await launchPhase(rig, { names: {}, env: { ...limo.identity.env(limo.ports, rigsEnv(rig)), ORIVON_TEST_ROWS_OFF: ROWS_OFF } })
  const running = app
  await installEthNode(running, ethNodeOrigin(rig, 'node'))
  // The second resolver is there and able to hear: what og.limo does not receive below is its choice.
  const rows = (): string[] => readInstalledEntries(profileOf(running)).filter((entry) => entry.type === 'name-resolution' && entry.key === '.og').map((entry) => entry.id)
  expect(await waitFor(() => rows().includes(`${ORIGIN}#og-limo`), 60_000), JSON.stringify(rows())).toBe(true)

  const chrome = findChrome(running)
  await waitForAddressBarStable(chrome)

  const held = `${HELD}.${PARENT}.og`
  const view = await navigateToFixture(running, `https://${held}/`, 'sub-name site')
  expect(await evaluateRetrying(view, () => location.origin)).toBe(`https://${held}`)
  const lines = (await readNameLines(running, chrome)).text.replace(/\s+/g, ' ')
  expect(lines).toContain('Linagee .og names said, proven')
  expect(lines).not.toContain('not proven')

  const vacant = `${VACANT}.${PARENT}.og`
  await clickAddressBarRetrying(chrome, `https://${vacant}/`)
  const refused = await waitForTab(chrome, { title: 'Nothing here' }, 60_000)
  expect(refused.ok, JSON.stringify(refused.info)).toBe(true)
  const page = findViewShowing(running, chrome, `https://${vacant}/`)
  expect(page, 'a view shows the name nobody holds').toBeDefined()
  expect(await evaluateRetrying(page!, () => document.body.innerText)).toContain(vacant)

  await delay(ABSENCE_SETTLE_MS)
  expect(limo.asked.map((each) => each.url)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 3)
