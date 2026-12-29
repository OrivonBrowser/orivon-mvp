// The Helios package's page, installed from its built files into a browser that has no network for it: the install's own tests of the three codes run through the real host
// (the vectors that need no server), the page answers a log range wider than the client takes `limit` through the channel, and the page's state is the browser's to read.
// The packet is not listed yet, so it is installed as any site is, from a gateway fixture, under an id of its own (the name `orivon.helios` is held by its listing).
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication } from 'playwright'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import type { BuiltPacket } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { HELIOS_DECLARATION } from '../integration/declaration.js'
import { HELIOS_PACKET } from '../main/index.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { devGrant, grantRequest, manifestOf } from '../../../../test/support/web3sites-kept-support.js'
import { launchPhase, startRig } from '../../../../test/web3/app-update-support.js'
import type { Rig } from '../../../../test/web3/app-update-support.js'
import { withDeclaredTree } from '../../../../test/web3/first-visit-support.js'
import { seam } from '../../../../test/integrations/channel-support.js'

const decoder = new TextDecoder()
const SITE_ID = 'app.orivon.integrations.helios.page'
let built: BuiltPacket
let rig: Rig
let app: ElectronApplication | undefined

beforeAll(async () => {
  built = (await builtPackets(process.cwd(), { packets: [HELIOS_PACKET], sites: [] }))[0] as BuiltPacket
}, 240_000)

afterAll(async () => {
  if (app !== undefined) await closeElectron(app)
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

/** The packet's files as a site serves them, its manifest under an id of its own. */
function siteFiles (): Record<string, string> {
  const files: Record<string, string> = {}
  for (const [path, bytes] of built.files) files[path.slice(1)] = decoder.decode(bytes)
  const manifest = JSON.parse(files[MANIFEST_PATH.slice(1)] as string) as Record<string, unknown>
  files[MANIFEST_PATH.slice(1)] = JSON.stringify({ ...manifest, id: SITE_ID, package: undefined })
  return files
}

it('installs through the real host: the vectors of its three codes that need no server pass, and a log range too wide is told `limit`', async () => {
  rig = await startRig({ helios: await withDeclaredTree(siteFiles()) }, {})
  const origin = `https://${rig.gateway.roots['helios']!}.ipfs.orivon`
  app = await launchPhase(rig, { names: {} })
  await devGrant(app, grantRequest(origin, manifestOf(SITE_ID, 'Helios')))
  const installed = await seam<{ outcome: string }>(app, 'install', `${origin}/`, [HELIOS_DECLARATION.id])
  expect(installed.outcome).toBe('installed')
  const principal = integrationPrincipal(origin, HELIOS_DECLARATION.id) ?? ''
  const wide = await seam<{ ok: boolean, code?: string }>(app, 'viaChannel', { code: 'ETH_NET_0_1', fn: 'getLogs', args: [{ fromBlock: '0x0', toBlock: '0x1000' }], provider: principal, timeoutMs: 20_000 })
  expect(wide).toMatchObject({ ok: false, code: 'limit' })
  const refused = await seam<{ ok: boolean, code?: string }>(app, 'viaChannel', { code: 'ETH_NET_0_1', fn: 'getBalance', args: ['not an address', null], provider: principal, timeoutMs: 20_000 })
  expect(refused).toMatchObject({ ok: false, code: 'invalid' })
}, 300_000)
