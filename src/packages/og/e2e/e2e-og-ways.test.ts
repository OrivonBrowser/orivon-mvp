// The `.og` package's first resolver in the real shell, on a fresh profile, on a sub-name of a name in the OG.LIMO wrapper. A sub-name that never changed hands opens
// from its `contentHash` text at its own origin and its page information says the name is proven; a sub-name nobody holds under the same parent opens the "nothing here"
// page; og.limo, which the package's second resolver would ask about a name, hears of neither. The Ethereum node is the fixture page node, which says its reads are
// proven and answers from a table of exactly the calls the resolver makes; og.limo is a loopback stand-in (`og-node.test-helpers.ts`).
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/og/e2e/e2e-og-ways.test.ts
import { encodeFunctionData, encodeFunctionResult, parseAbi } from 'viem'
import type { Address, Hex } from 'viem'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { nodeOf } from '../integration/name.js'
import { LIMO_RESOLVER, LIMO_WRAPPER, OG_CONTENT_KEY, REGISTRY } from '../integration/pins.js'
import { batchOf, ownerCall, ownerResult, startLimo } from './og-node.test-helpers.js'
import type { LimoStandIn, NodeCalls } from './og-node.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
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
const SITE = { 'index.html': '<!doctype html><meta charset="utf-8"><title>sub-name site</title><body>sub-name site</body>' }

const wrapperAbi = parseAbi(['function ownerOf(bytes32) view returns (address)', 'function generation(bytes32) view returns (uint256)'])
const resolverAbi = parseAbi(['function recordVersion(bytes32) view returns (uint256)', 'function text(bytes32, string) view returns (string)'])

/** The calls the first resolver makes of `<sub>.<parent>.og`, whose parent is in the OG.LIMO wrapper: held by `holder`, never transferred, with `content` as its `contentHash`. */
async function callsFor (sub: string, holder: Address, content: string): Promise<NodeCalls> {
  const node = nodeOf(`${sub}.${PARENT}`)
  const text = (value: string): Hex => encodeFunctionResult({ abi: resolverAbi, functionName: 'text', result: value })
  const known = new Map<string, Hex>([
    [`${REGISTRY}${ownerCall(PARENT)}`, ownerResult(LIMO_WRAPPER)],
    [`${LIMO_WRAPPER}${encodeFunctionData({ abi: wrapperAbi, functionName: 'ownerOf', args: [node] })}`, encodeFunctionResult({ abi: wrapperAbi, functionName: 'ownerOf', result: holder })],
    [`${LIMO_WRAPPER}${encodeFunctionData({ abi: wrapperAbi, functionName: 'generation', args: [node] })}`, encodeFunctionResult({ abi: wrapperAbi, functionName: 'generation', result: 1n })],
    [`${LIMO_RESOLVER}${encodeFunctionData({ abi: resolverAbi, functionName: 'recordVersion', args: [node] })}`, encodeFunctionResult({ abi: resolverAbi, functionName: 'recordVersion', result: 1n })],
    [`${LIMO_RESOLVER}${encodeFunctionData({ abi: resolverAbi, functionName: 'text', args: [node, OG_CONTENT_KEY] })}`, text(content)]
  ].map(([call, returned]) => [(call as string).toLowerCase(), returned as Hex]))
  return await batchOf(HEAD, PARENT, [sub], (target, callData) => known.get(`${target}${callData}`.toLowerCase()) ?? null)
}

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
  const calls = { [ownerCall(PARENT)]: { data: ownerResult(LIMO_WRAPPER) }, ...await callsFor(HELD, PERSON, `ipfs://${root}`), ...await callsFor(VACANT, ZERO_ADDRESS, '') }
  const node = ethNodePageSiteFiles({ appId: 'og.ways.node.example', uses: [], table: { head: HEAD, gateways: [], calls } })
  node['table.js'] = `${node['table.js'] ?? ''}window.provesReads = true\n`
  rig = await startRig({ node: await withDeclaredTree(node), site: SITE }, {})
  expect(rig.gateway.roots['site']).toBe(root)
  limo = await startLimo(`ipfs://${root}`)

  app = await launchPhase(rig, { names: {}, env: limo.identity.env(limo.ports, rigsEnv(rig)) })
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
