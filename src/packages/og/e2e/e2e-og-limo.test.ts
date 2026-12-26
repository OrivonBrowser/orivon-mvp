// The `.og` package's second resolver in the real shell, on a fresh profile: a name a wrapper holds and that has no record on Ethereum opens from the address og.limo keeps
// for it, and its page information says that address is not proven; a name no wrapper holds is never sent to og.limo. The Ethereum node is the fixture page node, which
// says its reads are proven and answers from a table of exactly the calls the two resolvers make; og.limo is a loopback server of this spec under the certificate of
// its own name (`test/support/integration-servers.ts`), and the site it names is served by the fixture gateway.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/og/e2e/e2e-og-limo.test.ts
import { encodeFunctionData, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { REGISTRY, WRAPPER } from '../integration/pins.js'
import { batchOf, ownerCall, ownerResult, startLimo } from './og-node.test-helpers.js'
import type { LimoStandIn, NodeCalls } from './og-node.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { clickAddressBarRetrying, navigateToFixture, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { launchPhase, profileOf, rigsEnv, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../../../../test/apps/integrations/node-pages/eth-site.mjs'
import { seam } from '../../../../test/integrations/channel-support.js'
import { readNameLines } from '../../../../test/integrations/ens-through-node-support.js'
import { ethNodeOrigin, installEthNode } from '../../../../test/integrations/eth-node-support.js'

const ORIGIN = 'https://og.orivon.eth'
const HEAD = 19_000_000
/** The name the fixture node's row is shown under. */
const NODE_NAME = 'Chain node'
const WRAPPED = 'circus'
const UNWRAPPED = 'mine'
const PERSON = `0x${'11'.repeat(20)}` as const
const ZERO = `0x${'00'.repeat(32)}` as const

const nameToIdAbi = parseAbi(['function nameToId(bytes32) view returns (uint256)'])
const NAME_TO_ID = encodeFunctionData({ abi: nameToIdAbi, functionName: 'nameToId', args: [ZERO] }).slice(0, 10)

/** The calls a node is asked about `label`, held by `owner` with no token and no record: the second resolver's one read of the owner, and the first resolver's batch. */
async function callsFor (label: string, owner: Hex): Promise<NodeCalls> {
  const batch = await batchOf(HEAD, label, [], (target, callData) => {
    if (target.toLowerCase() === REGISTRY.toLowerCase() && callData === ownerCall(label)) return ownerResult(owner)
    return callData.startsWith(NAME_TO_ID) ? ZERO : null
  })
  return { [ownerCall(label)]: { data: ownerResult(owner) }, ...batch }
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

it('[app:og-name-with-no-site-on-ethereum] a wrapped .og name with no record on Ethereum opens from the address og.limo keeps for it, shown as not proven, and a name no wrapper holds is never sent there', async () => {
  const node = ethNodePageSiteFiles({ appId: 'og.limo.node.example', uses: [], table: { head: HEAD, gateways: [], calls: { ...await callsFor(WRAPPED, WRAPPER), ...await callsFor(UNWRAPPED, PERSON) } } })
  node['table.js'] = `${node['table.js'] ?? ''}window.provesReads = true\n`
  rig = await startRig({
    node: await withDeclaredTree(node),
    site: { 'index.html': '<!doctype html><meta charset="utf-8"><title>managed site</title><body>managed</body>' }
  }, {})
  const root = rig.gateway.roots['site'] as string

  limo = await startLimo(`ipfs://${root}`)
  const { asked, identity } = limo

  app = await launchPhase(rig, { names: {}, env: identity.env(limo.ports, rigsEnv(rig)) })
  const running = app
  const origin = ethNodeOrigin(rig, 'node')
  await installEthNode(running, origin)

  // On a fresh profile the second resolver's row stands after the first's, above the engine's.
  const rows = (): string[] => readInstalledEntries(profileOf(running)).filter((entry) => entry.type === 'name-resolution' && entry.key === '.og').map((entry) => entry.id)
  expect(await waitFor(() => rows().includes(`${ORIGIN}#og-limo`), 60_000), JSON.stringify(rows())).toBe(true)
  expect(rows().slice(0, 2)).toEqual([`${ORIGIN}#og`, `${ORIGIN}#og-limo`])

  // A name no wrapper holds: the second resolver reads its owner and stops there.
  const chrome = findChrome(running)
  await waitForAddressBarStable(chrome)
  await clickAddressBarRetrying(chrome, `https://${UNWRAPPED}.og/`)
  const principal = integrationPrincipal(origin, 'node') ?? ''
  // The node's host starts with its first call, and the seam fails until it runs.
  const readOwner = async (): Promise<boolean> => await seam<{ calls: Array<{ data: string }> }>(running, 'call', principal, 'nodeState')
    .then((state) => state.calls.some((call) => call.data === ownerCall(UNWRAPPED)), () => false)
  expect(await waitFor(readOwner, 60_000), 'the second resolver read the owner of the name the first found nothing for').toBe(true)
  await delay(ABSENCE_SETTLE_MS)
  expect(asked).toEqual([])

  // A name a wrapper holds: it opens from og.limo's address. Every request is for that name alone, with no cookie and no referrer; one visit may resolve a name more than once.
  await navigateToFixture(running, `https://${WRAPPED}.og/`, 'managed site')
  expect([...new Set(asked.map((each) => each.url))]).toEqual([`/api/ipfs-site?name=${WRAPPED}.og`])
  expect(asked.filter((each) => each.headers.cookie !== undefined || each.headers.referer !== undefined)).toEqual([])

  // The name's line says the address is the resolver's own word: the node it read the owner from is not credited with it, since the resolver opens a connection of its own.
  const lines = (await readNameLines(running, chrome)).text.replace(/\s+/g, ' ')
  expect(lines).toContain('As OG.LIMO websites said, not proven')
  expect(lines).not.toContain(`As ${NODE_NAME} said`)
  expect(lines).not.toMatch(/said, proven|Proven by|Name verified/)
}, QA_TEST_TIMEOUT_MS * 3)
