// The `.og` package's second resolver in the real shell, on a fresh profile: a name a wrapper holds and that has no record on Ethereum opens from the address og.limo keeps
// for it, and its page information says that address is not proven; a name no wrapper holds is never sent to og.limo. The Ethereum node is the fixture page node, which
// says its reads are proven and answers from a table of exactly the calls the two resolvers make; og.limo is a loopback server of this spec under the certificate of
// its own name (`test/support/integration-servers.ts`), and the site it names is served by the fixture gateway.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/og/e2e/e2e-og-limo.test.ts
import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'
import { decodeFunctionData, encodeFunctionData, encodeFunctionResult, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { keyOf } from '../integration/name.js'
import { CENSUS_KEYS, REGISTRY, WRAPPER } from '../integration/pins.js'
import { readName } from '../integration/state.js'
import type { Chain } from '../integration/chain.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { ABSENCE_SETTLE_MS, delay, findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { clickAddressBarRetrying, navigateToFixture, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { serverIdentity } from '../../../../test/support/integration-servers.js'
import type { ServerIdentity } from '../../../../test/support/integration-servers.js'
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

const registryAbi = parseAbi(['function owner(bytes32) view returns (address)', 'function nameToId(bytes32) view returns (uint256)'])
const multicallAbi = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)'])

const ownerCall = (label: string): Hex => encodeFunctionData({ abi: registryAbi, functionName: 'owner', args: [keyOf(label)] })
const ownerResult = (owner: Hex): Hex => encodeFunctionResult({ abi: registryAbi, functionName: 'owner', result: owner })

/**
 * The calls a node is asked about `label`, held by `owner` with no token and no record: the second resolver's one read of the owner, and the first resolver's batch,
 * recorded from its own reader so that it asks what the resolver asks.
 */
async function callsFor (label: string, owner: Hex): Promise<Record<string, { data: Hex }>> {
  const calls: Record<string, { data: Hex }> = { [ownerCall(label)]: { data: ownerResult(owner) } }
  const recording = {
    call: async (_to: string, data: Hex) => {
      const [batch] = decodeFunctionData({ abi: multicallAbi, data }).args
      const results = batch.map(({ target, callData }) => {
        if (target.toLowerCase() === REGISTRY.toLowerCase() && callData === ownerCall(label)) return { success: true, returnData: ownerResult(owner) }
        if (callData.slice(0, 10) === encodeFunctionData({ abi: registryAbi, functionName: 'nameToId', args: [ZERO] }).slice(0, 10)) return { success: true, returnData: ZERO }
        return { success: false, returnData: '0x' as const }
      })
      const answered = encodeFunctionResult({ abi: multicallAbi, functionName: 'aggregate3', result: results })
      calls[data] = { data: answered }
      return { data: answered, revert: null }
    }
  } as unknown as Chain
  await readName(recording, keyOf(label), HEAD, CENSUS_KEYS)
  return calls
}

interface Asked { readonly url: string, readonly headers: IncomingHttpHeaders }

let app: ElectronApplication | undefined
let rig: Rig | undefined
let limo: Server | undefined
let identity: ServerIdentity | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  limo?.close()
  identity?.close()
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

  const asked: Asked[] = []
  identity = serverIdentity(['og.limo'])
  limo = createServer({ cert: identity.cert, key: identity.key }, (request, response) => {
    asked.push({ url: request.url ?? '', headers: request.headers })
    const name = new URL(request.url ?? '/', 'https://og.limo').searchParams.get('name')
    response.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' })
    response.end(JSON.stringify({ name, primary: false, active: true, premium: true, managed: `ipfs://${root}` }))
  })
  await new Promise<void>((resolve) => { limo?.listen(0, '127.0.0.1', resolve) })

  app = await launchPhase(rig, { names: {}, env: identity.env({ 'og.limo:443': (limo.address() as AddressInfo).port }, rigsEnv(rig)) })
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
