// How a site is connected to a wallet, from a real page in the real shell: the rule of the person's Web3 Score provider. A Web3site the provider rates
// Level 4 is connected without a question and the site info shows the address it was given; a Level 2 site draws the question with the address it would be given and a switch
// for an address of its own. A mixed ask (a wallet code beside one that is not) is always asked, and a code the person switched off is asked again. The Account is the fixture Account of
// test/apps/integrations/test-account/ (it holds no key: the spec gives it the public key of a device) and the Crypto that spells its address is the fixture Ethereum Crypto of a site
// (test/apps/integrations/eth-crypto-fixture/), both installed before any site connects; the built-in Account holds no account. The address of its own a site is given, the lists the address may come
// from and what Clear data and Delete forget are proved in the wallet package's own e2e folder, on the Account the package ships. The score provider is a loopback server; the pages are loopback
// origins in developer mode, whose served DDOC tree gives them an identifier the provider rates.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-wallet-connect.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { shortAddress } from '../../src/main/wallet/address-views.js'
import { askUseTracked, readUses } from './use-support.js'
import { ethCryptoState } from './eth-crypto-support.js'
import { FIXTURE_ACCOUNT_LINE, FIXTURE_ADDRESS } from './fixture-wallet-support.js'
import { ETH, LEVEL_2, LEVEL_4, launchConnectRig, readWalletQuestion, readWalletRow, sameAddress } from './wallet-connect-support.js'
import type { ConnectRig, Where } from './wallet-connect-support.js'

let rig: ConnectRig
let app: ElectronApplication

beforeAll(async () => {
  rig = await launchConnectRig({ fixtures: true })
  app = rig.app
}, 120_000)

afterAll(async () => {
  await rig?.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const siteAt = async (id: string, hash: string): Promise<Where> => await rig.siteAt(id, hash)
const enter = async (where: Where): Promise<Where> => await rig.enter(where)
const connect = (where: Where): ReturnType<ConnectRig['connect']> => rig.connect(where)
const allowAsked = async (site: Where): ReturnType<ConnectRig['allowAsked']> => await rig.allowAsked(site)
const connectedAddress = async (site: Where): Promise<string | undefined> => await rig.connectedAddress(site)
const withUsesPage = async <T>(read: (popup: Page) => Promise<T>): Promise<T> => await rig.withUsesPage(read)

it('[app:eth-0-1-connects-silently-at-level-4] connects a Level 4 site without a question and shows its address, and asks a Level 2 site, a mixed ask and a code the person switched off', async () => {
  const four = await siteAt('wallet-level-4', LEVEL_4)
  expect(sameAddress(await connectedAddress(four), FIXTURE_ADDRESS), 'a Level 4 site is handed the main address with no question').toBe(true)
  expect(await questionGone(app)).toBe(true)
  expect((await ethCryptoState(app)).calls.addressFromKey, 'the installed Crypto spelled the address').toBeGreaterThan(0)
  const row = await withUsesPage(async (popup) => ({ wallet: await readWalletRow(popup), uses: await readUses(popup) }))
  expect(row.wallet.title).toBe('Ethereum address: ')
  expect(row.wallet.address).toBe(shortAddress(FIXTURE_ADDRESS))
  expect(row.wallet.meta).toContain('Connected automatically')
  expect(row.uses.map((use) => `${use.code} ${use.group} ${use.on ? 'on' : 'off'}`)).toEqual([`${ETH} addresses on`])

  // A wallet code beside one that is not: the whole plan is asked, as it always is.
  const mixed = await siteAt('wallet-mixed', LEVEL_4)
  const asked = askUseTracked(mixed.server, mixed.view, [ETH, 'WEB3_SCORE_0_1'])
  const panel = await waitQuestion(app)
  expect((await readWalletQuestion(panel)).facts.some((fact) => fact.startsWith('Address:')), 'the question names the address the site would be given').toBe(true)
  await answerQuestion(app, 'Not now')
  expect(await asked.outcome).toEqual({ error: 'denied' })

  // A Level 2 site is asked, and the question names the address it would be given.
  const two = await siteAt('wallet-level-2', LEVEL_2)
  const second = await allowAsked(two)
  expect(second.said.facts).toContain(`Address: ${shortAddress(FIXTURE_ADDRESS)} (${FIXTURE_ACCOUNT_LINE})`)
  expect(second.said.checkbox).toBe('Use a separate address for this site')
  expect(sameAddress(second.address, FIXTURE_ADDRESS)).toBe(true)

  // The person switches the Level 4 site's group off in the site info: the next connect is asked, not made again by the rule.
  const here = await enter(four)
  await withUsesPage(async (popup) => {
    await popup.locator('#uses-list .use-row .switch').first().click()
    await popup.waitForSelector('#uses-list .use-row.off')
  })
  const back = connect(here)
  const again = await waitQuestion(app)
  expect(back.settled(), 'the call waits for the person').toBe(false)
  await again.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Not now')
  expect(await back.address).toBeUndefined()
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
