// `.og` is sold by two systems, and the Linagee registry comes first: a name both hold opens the site its Linagee record names, and one that only Unstoppable Domains holds opens from
// there, shown as not proven. The Ethereum node is the fixture page node, which answers from a table of exactly the calls the `.og` package makes; the servers of the other chains and
// og.limo are loopback stand-ins.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/unstoppable/e2e/e2e-unstoppable-og-order.test.ts
import { afterAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { readInstalledEntries } from '../../../main/integrations/registry-store.js'
import { ownerCall, ownerResult, startLimo, subNameCalls } from '../../og/e2e/og-node.test-helpers.js'
import type { LimoStandIn } from '../../og/e2e/og-node.test-helpers.js'
import { LIMO_WRAPPER } from '../../og/integration/pins.js'
import { startChainServers } from './chain-servers.test-helpers.js'
import type { ChainServers } from './chain-servers.test-helpers.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { findChrome, waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { navigateToFixture, waitForAddressBarStable } from '../../../../test/support/e2e-helpers.js'
import { QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { launchPhase, profileOf, rigsEnv, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { ethNodePageSiteFiles } from '../../../../test/apps/integrations/node-pages/eth-site.mjs'
import { readNameLines } from '../../../../test/integrations/ens-through-node-support.js'
import { ethNodeOrigin, installEthNode } from '../../../../test/integrations/eth-node-support.js'

/** Past the checkpoint of the bundled census, so the reads are made at the node's own head. */
const HEAD = 27_000_000
const PARENT = 'quietlantern'
/** The label both systems hold, and the one Linagee does not. */
const BOTH = 'shop'
const ONLY_HERE = 'stall'
const PERSON = `0x${'11'.repeat(20)}` as const
const NOBODY = `0x${'00'.repeat(20)}` as const
const site = (title: string): Record<string, string> => ({ 'index.html': `<!doctype html><meta charset="utf-8"><title>${title}</title><body>${title}</body>` })
const SITES = { linagee: site('linagee site'), unstoppable: site('unstoppable site') }

let app: ElectronApplication | undefined
let rig: Rig | undefined
let limo: LimoStandIn | undefined
let servers: ChainServers | undefined

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  servers?.close()
  limo?.close()
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

it('a .og name both systems hold opens its Linagee site, and one only Unstoppable Domains holds opens from there, not proven', async () => {
  // A site's root depends on its files alone, so both are read from a gateway of their own before the node's table is written.
  const probe = await startFixtureGateway(SITES)
  const { linagee, unstoppable } = probe.roots as { linagee: string, unstoppable: string }
  await probe.close()
  const calls = { [ownerCall(PARENT)]: { data: ownerResult(LIMO_WRAPPER) }, ...await subNameCalls(HEAD, PARENT, BOTH, PERSON, `ipfs://${linagee}`), ...await subNameCalls(HEAD, PARENT, ONLY_HERE, NOBODY, '') }
  const node = ethNodePageSiteFiles({ appId: 'og.order.node.example', uses: [], table: { head: HEAD, gateways: [], calls } })
  node['table.js'] = `${node['table.js'] ?? ''}window.provesReads = true\n`
  rig = await startRig({ node: await withDeclaredTree(node), ...SITES }, {})
  limo = await startLimo(`ipfs://${linagee}`)
  const [both, onlyHere] = [`${BOTH}.${PARENT}.og`, `${ONLY_HERE}.${PARENT}.og`]
  servers = await startChainServers({ [both]: { 'ipfs.html.value': unstoppable }, [onlyHere]: { 'ipfs.html.value': unstoppable } })

  app = await launchPhase(rig, { names: {}, env: servers.identity.env(servers.ports, limo.identity.env(limo.ports, rigsEnv(rig))) })
  const running = app
  await installEthNode(running, ethNodeOrigin(rig, 'node'))
  const rows = (): string[] => readInstalledEntries(profileOf(running)).filter((entry) => entry.type === 'name-resolution' && entry.key === '.og').map((entry) => entry.id)
  expect(await waitFor(() => rows().length === 3, 60_000), JSON.stringify(rows())).toBe(true)
  expect(rows()).toEqual(['https://og.orivon.eth#og', 'https://og.orivon.eth#og-limo', 'https://unstoppable.orivon.eth#unstoppable'])

  const chrome = findChrome(running)
  await waitForAddressBarStable(chrome)
  await navigateToFixture(running, `https://${both}/`, 'linagee site')
  expect((await readNameLines(running, chrome)).text.replace(/\s+/g, ' ')).toContain('Linagee .og names said, proven')
  expect(servers.asked, 'a name Linagee answers is never told to the servers of another system').toEqual([])

  await navigateToFixture(running, `https://${onlyHere}/`, 'unstoppable site')
  expect((await readNameLines(running, chrome)).text.replace(/\s+/g, ' ')).toContain('As Unstoppable Domains said, not proven')
}, QA_TEST_TIMEOUT_MS * 3)
