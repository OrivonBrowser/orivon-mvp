// The record page of the ENS package, opened from the package's own page, `orivon://integrations/GUI/orivon.ens`: the browser opens it as a tab of its own in the session its dashboard rows have, so it
// runs as its site, and pressing Change on it draws the wallet's sheet on that tab with the name, what it points at now, the new address, whether this browser published that address for the site, and
// the fee. Not now answers declined with nothing signed or sent. The spec ends at the sheet: nothing is mined, signed or sent. The page is no new-tab choice and holds no list of integrations.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-ens-record-page.test.ts
import { bytesToHex } from 'viem'
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { encodeContenthash } from '../../src/protocols/ens/contenthash-encode.js'
import { PHRASE } from '../../src/wallet/btc/tests/psbt-fixtures.js'
import { startFixtureGateway } from '../apps/ipfs-gateway/gateway.mjs'
import { confirmGone, pressReject, readConfirm, waitConfirm } from '../support/confirm-support.js'
import { RESOLVER, V2_RESOLVER, startEnsChain } from '../support/ens-chain-fixture.js'
import type { RunningEnsChain } from '../support/ens-chain-fixture.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { packetRowIds } from '../support/preinstalled-packets.js'
import { openPackagePage } from '../support/package-gui-support.js'
import { stubNativeDialogs } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { grantCode, verifierListening } from './code-support.js'

const ME = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const ENS_ORIGIN = 'https://ens.orivon.eth'
const RECORDS_URL = `${ENS_ORIGIN}/records.html`
/** An IPNS name nobody made on this computer, so the sheet cannot call it published here. */
const FOREIGN_KEY = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
const FOREIGN = `ipns://${FOREIGN_KEY}`
/** The IPFS example of EIP-1577: the folder the names point at before a change. */
const old = encodeContenthash('ipfs://QmRAQB6YaCyidP37UdDnjFY5vQuiBrcqdyoW1CuDgwxkD4')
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
let records: Page

beforeAll(async () => {
  gateway = await startFixtureGateway({})
  chain = await startEnsChain({
    'site.eth': { owner: ME, resolver: RESOLVER, contenthash: OLD_HEX },
    'declined.eth': { owner: ME, resolver: RESOLVER, contenthash: OLD_HEX },
    'garden.eth': { owner: ME, resolver: V2_RESOLVER, contenthash: '0x', v2: { roles: [ME], fallback: OLD_HEX } }
  })
  const launched = await launchShell({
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
  console.log('LAUNCH', JSON.stringify(await app.evaluate(() => ({ node: process.env['ORIVON_TEST_NODE_RPC'], rpc: process.env['ORIVON_TEST_ETH_RPC'], fixtures: process.env['ORIVON_TEST_ETH_FIXTURES'] }))), JSON.stringify(packetRowIds(profileDirOf(app) ?? '').filter((id) => /wallet|ens|helios/.test(id))))
  expect(await verifierListening(app)).toBe(true)
  for (const { code, groups } of GRANTS) await grantCode(app, ENS_ORIGIN, code, groups)
}, 120_000)

afterAll(async () => {
  await closeElectron(app).catch(() => {})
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

it('[app:names-record-page-opens-from-its-package-page] opens the record page of the ENS package as a tab of its own from the package page, and Change draws the sheet of the change on that tab, with Not now signing and sending nothing', async () => {
  const mined = chain.mined.length
  const sends = chain.sends.length
  const page = await openPackagePage(app, chrome, 'orivon.ens')
  expect(await waitFor(() => recordsPage() !== undefined, 60_000), 'the record page opened').toBe(true)
  records = recordsPage() as Page
  await records.waitForLoadState('load').catch(() => {})
  console.log('RECORDS-PAGE', records.url(), JSON.stringify(await records.evaluate(() => `${document.title}|${document.documentElement.outerHTML.slice(0, 700)}|orivon:${typeof (window as unknown as { orivon?: unknown }).orivon}`).catch((error: unknown) => String(error))), JSON.stringify(app.windows().map((each) => each.url())))
  expect(await records.locator('h1').textContent({ timeout: 20_000 })).toBe('Orivon\'s ENS record page')
  expect(await page.locator('.gui-slot').textContent()).toContain('open in a tab of its own')

  console.log('USES', JSON.stringify(await records.evaluate(async () => {
    const use = (window as unknown as { orivon: { use: (code: string, options?: object) => Promise<Record<string, unknown> | null> } }).orivon.use
    const out: Record<string, string> = {}
    for (const [code, groups] of [['ETH_NET_0_1_READONLY', ['read']], ['ETH_0_1', ['addresses', 'sign']], ['ETH_NET_0_1', ['broadcast']]] as const) {
      try { const handle = await use(code, { groups }); out[code] = handle === null ? 'null' : Object.keys(handle).join(',') } catch (error) { out[code] = `threw ${(error as { code?: string, message?: string }).code ?? ''} ${(error as { message?: string }).message ?? ''}` }
    }
    return out
  })))
  const { sheet, said } = await changing('site.eth', FOREIGN, 'reject').catch(async (error: unknown) => { console.log('CHANGE-FAILED', await records.locator('#result').textContent().catch(() => 'no result'), String(error)); throw error })
  expect(sheet.asker).toContain('ens.orivon.eth')
  const rows = sheet.payloadRows.join('\n')
  expect(rows).toContain(`New: ${FOREIGN}`)
  expect(rows).toContain(`Now: ${OLD_ADDRESS}`)
  expect(rows).not.toContain('Published here')
  expect(sheet.chips.join(' ')).toContain('Not published here for this site: make sure you control it')
  expect(sheet.shellRows.join('\n')).toMatch(/Fee: up to .* ETH/)
  expect(sheet.shellRows.join('\n')).toMatch(/Network: Ethereum/)
  expect(said).toBe('You did not confirm the change: nothing was signed or sent.')
  expect(chain.mined).toHaveLength(mined)
  expect(chain.sends).toHaveLength(sends)
  expect(chain.contenthashOf('site.eth')).toBe(OLD_HEX)
}, QA_TEST_TIMEOUT_MS)

it('[app:names-record-page-opens-from-its-package-page] shows the node of an ENSv1 name no candidate name hashes to, and Not now leaves that name as it was', async () => {
  const { sheet, said } = await changing('declined.eth', FOREIGN, 'reject')
  expect(sheet.headline).toBeTruthy()
  expect(sheet.payloadRows.join('\n')).toMatch(/Node 0x[0-9a-f]+/)
  expect(said).toBe('You did not confirm the change: nothing was signed or sent.')
  expect(chain.contenthashOf('declined.eth')).toBe(OLD_HEX)
}, QA_TEST_TIMEOUT_MS)

it('[app:names-record-page-opens-from-its-package-page] draws the sheet of a change on ENSv2 in the form its resolver takes, and Not now leaves the name as it was', async () => {
  const taken = chain.settersTaken.length
  const { sheet, said } = await changing('garden.eth', FOREIGN, 'reject')
  expect(sheet.payloadRows.join('\n')).toContain(`New: ${FOREIGN}`)
  expect(sheet.shellRows.join('\n')).toMatch(/Fee: up to .* ETH/)
  expect(said).toBe('You did not confirm the change: nothing was signed or sent.')
  expect(chain.settersTaken).toHaveLength(taken)
  expect(chain.contenthashOf('garden.eth')).toBe('0x')
}, QA_TEST_TIMEOUT_MS)
