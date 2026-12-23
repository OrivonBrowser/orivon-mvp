// A profile that holds an earlier copy of the wallet package, one whose Cryptos declare no name for pages and answer in the shape of a caller that says nothing of itself, moves to the
// build's copy at the first start of a browser that needs the new one, before anything is signed: the Account opens the phrase it sealed, the site keeps its address, `window.ethereum` is there, and a signature works.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/wallet/e2e/e2e-wallet-older-copy-moves.test.ts
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { recoverMessageAddress } from 'viem'
import type { Hex } from 'viem'
import { afterAll, expect, it } from 'vitest'
import { builtPackets } from '../../../../scripts/build/bundles/preinstalled-sites-bundle.js'
import { pageCall } from '../../../../test/app-behaviours/app-behaviour-support.js'
import { allowOnThisSite, request, waitForEthereumProvider } from '../../../../test/integrations/ethereum-support.js'
import type { Dapp } from '../../../../test/integrations/ethereum-support.js'
import { listFixtureSite, siteRecords, siteRows, writeListing } from '../../../../test/integrations/preinstalled-support.js'
import { runCode } from '../../../../test/integrations/code-support.js'
import { registerBareSite, startAppServer } from '../../../../test/integrations/use-support.js'
import type { AppServer } from '../../../../test/integrations/use-support.js'
import { pressConfirm, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { startEthRpcFixture } from '../../../../test/support/eth-rpc-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { launchShell, visit } from '../../../../test/support/qa-helpers.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { profileOf } from '../../../../test/web3/app-update-support.js'
import { CARRIED_MOVES_FILE } from '../../../main/preinstalled/carried-move.js'
import { ETH_HOST_SCRIPT_PATH, WALLET_ADDRESS } from '../integration/declaration.js'
import { WALLET_PACKET } from '../main/index.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'

const ORIGIN = `https://${WALLET_ADDRESS}`
const CODE = 'ETH_0_1'
/** No phrase is handed to the Account: it makes its own and seals it with the test build's stand-in for the OS keyring, so what the first start sealed is what the next one must open. */
const WALLET = { ORIVON_TEST_WALLET_MNEMONIC: '', ORIVON_TEST_PASSWORD_KEYRING: '1' }

afterAll(async () => { expect(await assertNoElectronSurvivors()).toEqual([]) })

/**
 * The Ethereum Crypto as it was before it was told who asks: `prepare` and `read` of a signature drop what the browser says beside the call, and the later functions are not there. It answers
 * `getAddresses` all the same, which an earlier browser answered itself, so that the first start can connect a site.
 */
const SURFACE = 'self.orivonIntegration'
const AS_BEFORE = `
const early = (rules) => ({ addressFromKey: rules.addressFromKey, prepare: (c, coin, operation, from, keys, about) => JSON.parse(operation).name === 'getAddresses' ? rules.prepare(c, coin, operation, from, keys, about) : rules.prepare(c, coin, operation, from), read: (c, coin, request) => rules.read(c, coin, request), finish: rules.finish });
const earlySurface = { provide: (code, rules) => { ${SURFACE}.provide(code, early(rules)) } };
`

/** The build's own packet with the parts an earlier version had not. */
async function earlierCopy (): ReturnType<typeof listFixtureSite> {
  const [built] = await builtPackets(process.cwd(), { packets: [WALLET_PACKET], sites: [] })
  if (built === undefined) throw new Error('the build made no wallet packet')
  const files = Object.fromEntries([...built.files].map(([path, bytes]) => [path.slice(1), new TextDecoder().decode(bytes)]))
  const manifest = JSON.parse(files[MANIFEST_PATH.slice(1)] as string) as { integrations: Array<Record<string, unknown>> }
  for (const each of manifest.integrations) {
    if (each['type'] !== 'crypto') continue
    delete each['page']
    delete each['assets']
    delete each['sends']
    const uses = (each['uses'] as Array<{ optional?: boolean }> | undefined)?.filter((use) => use.optional !== true) ?? []
    if (uses.length > 0) each['uses'] = uses
    else delete each['uses']
  }
  files[MANIFEST_PATH.slice(1)] = JSON.stringify(manifest)
  const script = files[ETH_HOST_SCRIPT_PATH.slice(1)] as string
  expect(script).toContain(SURFACE)
  files[ETH_HOST_SCRIPT_PATH.slice(1)] = `${AS_BEFORE}${script.replaceAll(SURFACE, 'earlySurface')}`
  return await listFixtureSite(WALLET_PACKET.address, WALLET_PACKET.ids, files, WALLET_PACKET.publisher, WALLET_PACKET.name)
}

it('an earlier copy of the wallet package is moved to the build\'s at the start, and the site keeps its address and signs', async () => {
  const older = writeListing([], undefined, [await earlierCopy()])
  const servers: AppServer[] = []
  let app: ElectronApplication | undefined
  let chrome: Page
  const rpc = await startEthRpcFixture()
  const connected = await startAppServer()
  const site = await startAppServer()
  servers.push(connected, site)
  const open = async (running: ElectronApplication, server: AppServer): Promise<Dapp> => {
    await registerBareSite(running, server.origin, server === site ? 'older-copy' : 'older-copy-connected')
    return { server, view: await visit(running, chrome, `${server.origin}/`) }
  }
  const addressFor = async (where: Dapp): Promise<string> => {
    const running = runCode(where.server, where.view, CODE, [{ fn: 'getAddresses', args: [] }])
    // A page of a plain loopback address is asked about again at each start; the address the wallet keeps for it is not.
    await allowOnThisSite(app as ElectronApplication)
    const step = (await running).steps[0] as { ok: boolean, value: string[] }
    expect(step.ok, JSON.stringify(step)).toBe(true)
    return step.value[0] as string
  }
  const present = async (where: Dapp): Promise<string> => await pageCall(where.server, where.view, async () => typeof (window as unknown as { ethereum?: unknown }).ethereum)
  try {
    ({ app, chrome } = await launchShell({ env: { ...older.env, ...WALLET, ORIVON_TEST_ETH_RPC: rpc.url } }))
    const userData = profileOf(app)
    expect(await waitFor(() => siteRecords(userData, ORIGIN).length > 0, 120_000), 'the earlier copy is added').toBe(true)
    const before = { bundle: siteRecords(userData, ORIGIN)[0]?.bundleHash, rows: siteRows(userData, ORIGIN).map((row) => row.id) }
    await waitForEthereumProvider(app, chrome)
    const first = await open(app, connected)
    expect(await present(first), 'the earlier copy declares no name for pages').toBe('undefined')
    const held = await addressFor(first)
    await closeElectron(app, { keepProfile: true })
    app = undefined
    // A profile an earlier build made holds no record of which copies it has been through.
    rmSync(join(userData, 'integrations', CARRIED_MOVES_FILE), { force: true });

    ({ app, chrome } = await launchShell({ env: { ...WALLET, ORIVON_TEST_ETH_RPC: rpc.url }, reuseProfile: userData }))
    expect(await waitFor(() => siteRecords(userData, ORIGIN)[0]?.bundleHash !== before.bundle, 120_000), 'the copy is the build\'s').toBe(true)
    expect(siteRows(userData, ORIGIN).map((row) => row.id)).toEqual(before.rows)
    await waitForEthereumProvider(app, chrome)
    expect(await addressFor(await open(app, connected)), 'the connected site keeps its address').toBe(held)
    const where = await open(app, site)
    expect(await present(where)).toBe('object')
    const connecting = request(where, 'eth_requestAccounts')
    await allowOnThisSite(app)
    const given = await connecting
    expect(given.ok, JSON.stringify(given)).toBe(true)
    const address = (given as { result: string[] }).result[0] as Hex
    const pending = request(where, 'personal_sign', ['0x68656c6c6f', address])
    // The right to ask for signatures is a question of its own; the sheet follows it.
    await allowOnThisSite(app)
    const sheet = await waitConfirm(app)
    expect((await readConfirm(sheet)).readBy).toContain('Orivon Ethereum')
    await pressConfirm(sheet)
    const signed = await pending
    expect(signed.ok, JSON.stringify(signed)).toBe(true)
    expect(await recoverMessageAddress({ message: 'hello', signature: (signed as { result: Hex }).result })).toBe(address)
  } finally {
    if (app !== undefined) await closeElectron(app)
    await Promise.all(servers.map(async (server) => { await server.close() }))
    await rpc.close()
    older.dispose()
  }
}, 600_000)
