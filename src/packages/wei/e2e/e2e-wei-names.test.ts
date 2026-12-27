// The `.wei` package's resolver in the real shell, on a fresh profile: a name opens from its contenthash at its own origin and its page information says the name is
// proven; a `wei.limo` address opens as the name; a name nobody holds opens the "nothing here" page. The Ethereum node is the fixture page node, which says its
// reads are proven and answers from a table of exactly the calls the resolver makes.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wei/e2e/e2e-wei-names.test.ts
import { CID } from 'multiformats/cid'
import { bytesToHex, encodeFunctionResult, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { READ_TYPES, recordsCall } from '../integration/records.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { findChrome, findViewShowing, evaluateRetrying, waitFor, waitForTab } from '../../../../test/support/smoke-helpers.mjs'
import { clickAddressBarRetrying, navigateToFixture, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { launchPhase, profileOf, rigsEnv, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../../../../test/apps/integrations/node-pages/eth-site.mjs'
import { readNameLines } from '../../../../test/integrations/ens-through-node-support.js'
import { ethNodeOrigin, installEthNode } from '../../../../test/integrations/eth-node-support.js'

const ORIGIN = 'https://wei.orivon.eth'
const HEAD = 27_000_000
/** Labels that name no site: one that holds a site and one nobody holds. */
const HELD = 'quietlantern.wei'
const VACANT = 'vacantlantern.wei'
const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>wei site</title><body>wei site</body>' }

const abi = parseAbi(['function contenthash(bytes32 node) view returns (bytes)', 'function text(bytes32 node, string key) view returns (string)', 'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

/** The contract's reply about a name that holds `contenthash` and no text record. */
function replyOf (contenthash: Hex): Hex {
  const answers = [
    encodeFunctionResult({ abi, functionName: 'contenthash', result: contenthash }),
    ...READ_TYPES.map(() => encodeFunctionResult({ abi, functionName: 'text', result: '' }))
  ].map((returnData) => ({ success: true, returnData }))
  return encodeFunctionResult({ abi, functionName: 'aggregate3', result: answers })
}

let app: ElectronApplication | undefined
let rig: Rig | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('a .wei name opens from its content, shown as proven, also from its wei.limo address, and one nobody holds shows nothing', async () => {
  // The site's root depends on its files alone, so it is read from a gateway of its own before the node's table is written.
  const probe = await startFixtureGateway({ site: SITE })
  const root = probe.roots['site'] as string
  await probe.close()
  const hash = bytesToHex(new Uint8Array([0xe3, 0x01, ...CID.parse(root).bytes]))
  const calls = { [recordsCall(HELD).data]: { data: replyOf(hash) }, [recordsCall(VACANT).data]: { data: replyOf('0x') } }
  const node = ethNodePageSiteFiles({ appId: 'wei.names.node.example', uses: [], table: { head: HEAD, gateways: [], calls } })
  node['table.js'] = `${node['table.js'] ?? ''}window.provesReads = true\n`
  rig = await startRig({ node: await withDeclaredTree(node), site: SITE }, {})
  expect(rig.gateway.roots['site']).toBe(root)

  app = await launchPhase(rig, { names: {}, env: rigsEnv(rig) })
  const running = app
  await installEthNode(running, ethNodeOrigin(rig, 'node'))
  const rows = (): string[] => readInstalledEntries(profileOf(running)).filter((entry) => entry.type === 'name-resolution' && entry.key === '.wei').map((entry) => entry.id)
  expect(await waitFor(() => rows().includes(`${ORIGIN}#wei`), 60_000), JSON.stringify(rows())).toBe(true)

  const chrome = findChrome(running)
  await waitForAddressBarStable(chrome)

  const view = await navigateToFixture(running, `https://${HELD}/`, 'wei site')
  expect(await evaluateRetrying(view, () => location.origin)).toBe(`https://${HELD}`)
  const lines = (await readNameLines(running, chrome)).text.replace(/\s+/g, ' ')
  expect(lines).toContain('Wei Name Service said, proven')
  expect(lines).not.toContain('not proven')

  await clickAddressBarRetrying(chrome, `https://${VACANT}/`)
  const refused = await waitForTab(chrome, { title: 'Nothing here' }, 60_000)
  expect(refused.ok, JSON.stringify(refused.info)).toBe(true)

  await clickAddressBarRetrying(chrome, `https://${HELD}.limo/`)
  const opened = await waitForTab(chrome, { title: 'wei site' }, 60_000)
  expect(opened.ok, JSON.stringify(opened.info)).toBe(true)
  const page = findViewShowing(running, chrome, `https://${HELD}/`)
  expect(page, 'a view shows the name the gateway address stands for').toBeDefined()
  expect(await evaluateRetrying(page!, () => location.origin)).toBe(`https://${HELD}`)
}, QA_TEST_TIMEOUT_MS * 3)
