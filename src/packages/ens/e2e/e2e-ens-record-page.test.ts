// The record page of the ENS package, opened from the package's own page, `orivon://integrations/GUI/orivon.ens`: the browser opens it as a tab of its own in the session its dashboard rows have, so it
// runs as its site, and pressing Change on it draws the wallet's sheet on that tab with the name, what it points at now, the new address, whether this browser published that address for the site, and
// the fee. Not now answers declined with nothing signed or sent. The spec ends at the sheet: nothing is mined, signed or sent. The page is no new-tab choice and holds no list of integrations.
// The sheet words a change only for a contract the package declares and whose code the node shows to be the declared code, and only when every Web3 Score provider the person uses lists the
// declaration: the chain serves the code mainnet holds at a declared resolver's address (`ens-chain-fixture.ts`), and one provider, installed as any is, rates the declared resolvers and lists them.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts src/packages/ens/e2e/e2e-ens-record-page.test.ts
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { bytesToHex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { writeContenthash } from '../../../standards/record-writing.js'
import { ENS_CONTRACTS } from '../integration/declaration.js'
import { PHRASE } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { startFixtureGateway } from '../../../../test/apps/ipfs-gateway/gateway.mjs'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../../../../test/support/confirm-support.js'
import { RESOLVER, V2_RESOLVER, startEnsChain } from '../../../../test/support/ens-chain-fixture.js'
import type { RunningEnsChain } from '../../../../test/support/ens-chain-fixture.js'
import { assertNoElectronSurvivors, closeElectron } from '../../../../test/support/launch-electron.mjs'
import { openPackagePage } from '../../../../test/support/package-gui-support.js'
import { stubNativeDialogs } from '../../../../test/support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../../../../test/support/qa-helpers.js'
import { selfSigned } from '../../../../test/support/self-signed.js'
import { waitFor } from '../../../../test/support/smoke-helpers.mjs'
import { grantCode, verifierListening } from '../../../../test/integrations/code-support.js'
import { hashOf, operationFiles } from '../../../../test/integrations/name-call-support.js'
import { seedProviders, startProvider } from '../../../../test/integrations/score-providers-support.js'
import type { Provider } from '../../../../test/integrations/score-providers-support.js'

const ME = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const ENS_ORIGIN = 'https://ens.orivon.eth'
const PROVIDER = 'Fixture provider'
const RECORDS_URL = `${ENS_ORIGIN}/records.html`
/** An IPNS name nobody made on this computer, so the sheet cannot call it published here. */
const FOREIGN_KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const FOREIGN = `ipns://${FOREIGN_KEY}`
/** The IPFS example of EIP-1577: the folder the names point at before a change. */
const old = writeContenthash('ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4', ['ipfs', 'bzz'])
if (!old.ok) throw new Error('the old address is not one')
const OLD_ADDRESS = old.address
const OLD_HEX = bytesToHex(old.bytes)
/** What the page asks of the person's browser, each as a site's grant. */
const GRANTS = [
  { code: 'ETH_NET_0_1_READONLY', groups: ['read'] },
  { code: 'ETH_0_1', groups: ['addresses', 'sign'] },
  { code: 'ETH_NET_0_1', groups: ['broadcast'] }
] as const

let app: ElectronApplication
let chrome: Page
let chain: RunningEnsChain
let gateway: Awaited<ReturnType<typeof startFixtureGateway>>
let provider: Provider
let records: Page

beforeAll(async () => {
  gateway = await startFixtureGateway({})
  chain = await startEnsChain({
    'site.eth': { owner: ME, resolver: RESOLVER, contenthash: OLD_HEX },
    'declined.eth': { owner: ME, resolver: RESOLVER, contenthash: OLD_HEX },
    'garden.eth': { owner: ME, resolver: V2_RESOLVER, contenthash: '0x', v2: { roles: [ME], fallback: OLD_HEX } }
  })
  const tls = selfSigned(mkdtempSync(join(tmpdir(), 'orivon-ens-record-page-')), ['127.0.0.1'])
  provider = await startProvider(tls, PROVIDER, {}, operationFiles(ENS_CONTRACTS.map((contract) => contract.address), Object.fromEntries(ENS_CONTRACTS.map((contract) => [contract.address, hashOf(contract)]))))
  const launched = await launchShell({
    args: [`--ignore-certificate-errors-spki-list=${tls.spki}`],
    seedProfile: async (dir: string) => { seedProviders(dir, [provider], [PROVIDER]) },
    env: {
      ORIVON_TEST_WALLET_MNEMONIC: PHRASE,
      ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}),
      ORIVON_TEST_ETH_RPC: chain.url,
      ORIVON_TEST_IPFS_GATEWAYS: gateway.url,
      ORIVON_TEST_DOH: `${gateway.url}/dns-query`,
      ORIVON_TEST_PASSWORD_KEYRING: '1'
    }
  })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
  for (const { code, groups } of GRANTS) await grantCode(app, ENS_ORIGIN, code, groups)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
  await new Promise<void>((resolve) => { provider.server.close(() => { resolve() }); provider.server.closeAllConnections() })
  await Promise.all([gateway.close(), chain.close()])
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const recordsPage = (): Page | undefined => app.windows().find((page) => page.url() === RECORDS_URL)

/** Presses Change for `name` and `address` on the record page, answers the sheet it draws as `answer` says, and gives what the sheet showed and what the page then said. */
async function changing (name: string, address: string, answer: 'reject'): Promise<{ sheet: Awaited<ReturnType<typeof readConfirm>>, said: string }> {
  await records.fill('#name', name)
  await records.fill('#address', address)
  await records.click('button[type=submit]')
  const page = await waitConfirm(app)
  const sheet = await readConfirm(page)
  if (answer === 'reject') await pressReject(page)
  expect(await waitFor(async () => await confirmGone(app), 20_000), 'the sheet is gone').toBe(true)
  await records.waitForFunction(() => !(document.getElementById('result')?.textContent ?? '').startsWith('Waiting'), undefined, { timeout: 30_000 })
  return { sheet, said: (await records.locator('#result').textContent()) ?? '' }
}

it('[app:names-record-page-opens-from-its-package-page] opens the record page of the ENS package as one tab of its own from the package page, which says so, and the page runs as its site', async () => {
  const page = await openPackagePage(app, chrome, 'orivon.ens')
  expect(await waitFor(() => recordsPage() !== undefined, 60_000), 'the record page opened').toBe(true)
  records = recordsPage() as Page
  expect(await records.locator('h1').textContent({ timeout: 20_000 })).toBe('Orivon\'s ENS record page')
  expect(await records.evaluate(() => typeof (window as unknown as { orivon?: unknown }).orivon)).toBe('object')
  expect(await page.locator('.gui-slot').textContent()).toContain('open in a tab of its own')
  expect(app.windows().filter((each) => each.url() === RECORDS_URL)).toHaveLength(1)
}, QA_TEST_TIMEOUT_MS)

it('[app:names-record-page-opens-from-its-package-page] draws the sheet of the change on the record page\'s tab, with the name, what it points at now, the new address, the fee and the network, and Not now signs and sends nothing', async () => {
  const mined = chain.mined.length
  const sends = chain.sends.length
  const { sheet, said } = await changing('site.eth', FOREIGN, 'reject')
  expect(sheet.asker).toContain('ens.orivon.eth')
  const rows = sheet.payloadRows.join('\n')
  expect(rows).toContain(`New: ${FOREIGN}`)
  expect(rows).toContain(`Now: ${OLD_ADDRESS}`)
  expect(rows).not.toContain('Published here')
  expect(sheet.saidBy, 'the warning is drawn in the box that names the Crypto that read the call').toMatch(/^Said by Orivon Ethereum/)
  expect(sheet.saidChips).toContain('Not published here for this site: make sure you control it')
  expect(sheet.payloadRows.join('\n')).toMatch(/Fee: up to .* ETH/)
  expect(sheet.payloadRows.join('\n')).toMatch(/Network: Ethereum/)
  expect(said).toBe('You did not confirm the change: nothing was signed or sent.')
  expect(chain.mined).toHaveLength(mined)
  expect(chain.sends).toHaveLength(sends)
  expect(chain.contenthashOf('site.eth')).toBe(OLD_HEX)
}, QA_TEST_TIMEOUT_MS)

it('[app:names-record-page-opens-from-its-package-page] shows the node of an ENSv1 name no candidate name hashes to, and Not now leaves that name as it was', async () => {
  const { sheet, said } = await changing('declined.eth', FOREIGN, 'reject')
  expect(sheet.headline).toBeTruthy()
  expect(sheet.payloadRows.join('\n')).toMatch(/Node: 0x[0-9a-f]+/)
  expect(said).toBe('You did not confirm the change: nothing was signed or sent.')
  expect(chain.contenthashOf('declined.eth')).toBe(OLD_HEX)
}, QA_TEST_TIMEOUT_MS)

it('[app:names-record-page-opens-from-its-package-page] draws the sheet of a change on ENSv2 in the form its resolver takes, and Not now leaves the name as it was', async () => {
  const taken = chain.settersTaken.length
  const { sheet, said } = await changing('garden.eth', FOREIGN, 'reject')
  expect(sheet.payloadRows.join('\n')).toContain('Name: garden.eth')
  expect(sheet.payloadRows.join('\n')).toContain(`Now: ${OLD_ADDRESS} (not verified)`)
  expect(sheet.saidChips).toContain('Not published here for this site: make sure you control it')
  expect(sheet.saidChips).toContain('The code of this contract was not checked')
  expect(sheet.payloadRows.join('\n')).toContain(`New: ${FOREIGN}`)
  expect(sheet.payloadRows.join('\n')).toMatch(/Fee: up to .* ETH/)
  expect(said).toBe('You did not confirm the change: nothing was signed or sent.')
  expect(chain.settersTaken).toHaveLength(taken)
  // A name with no record of its own serves the resolver's default, which is what it pointed at before.
  expect(chain.contenthashOf('garden.eth')).toBe(OLD_HEX)
}, QA_TEST_TIMEOUT_MS)
