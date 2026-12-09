// How a site is connected to the built-in wallet, from a real page in the real shell: the rule of the person's Web3 Score provider. A Web3site the provider rates
// Level 4 is connected without a question and the site info shows the address it was given; a Level 2 site draws the question with the address it would be given and a switch
// for an address of its own. A mixed ask (a wallet code beside one that is not) is always asked, and a code the person switched off is asked again. The address of its own a
// site is given, the lists the address may come from and what Clear data and Delete forget are src/packages/wallet/e2e/e2e-wallet-connect-addresses.test.ts. The score provider
// is a loopback server; the pages are loopback origins in developer mode, whose served DDOC tree gives them an identifier the provider rates; the Account holds the published
// BIP-39 test phrase, so every address below is one a wallet vector knows.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-wallet-connect.test.ts
import type { ElectronApplication, Page } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { answerQuestion, noNativeDialogs, questionGone, waitQuestion } from '../support/question-support.js'
import { QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { shortAddress } from '../../src/main/wallet/address-views.js'
import { askUseTracked, readUses } from './use-support.js'
import { WALLET_ACCOUNT_NAME } from './wallet-package-support.js'
import { ETH, ETH_ADDRESS_0, LEVEL_2, LEVEL_4, launchConnectRig, readWalletQuestion, readWalletRow, sameAddress } from './wallet-connect-support.js'
import type { ConnectRig, Where } from './wallet-connect-support.js'

let rig: ConnectRig
let app: ElectronApplication

beforeAll(async () => {
  rig = await launchConnectRig()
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
  expect(sameAddress(await connectedAddress(four), ETH_ADDRESS_0), 'a Level 4 site is handed the main address with no question').toBe(true)
  expect(await questionGone(app)).toBe(true)
  const row = await withUsesPage(async (popup) => ({ wallet: await readWalletRow(popup), uses: await readUses(popup) }))
  expect(row.wallet.title).toBe('Ethereum address: ')
  expect(row.wallet.address).toBe(shortAddress(ETH_ADDRESS_0))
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
  expect(second.said.facts).toContain(`Address: ${shortAddress(ETH_ADDRESS_0)} (${WALLET_ACCOUNT_NAME})`)
  expect(second.said.checkbox).toBe('Use a separate address for this site')
  expect(sameAddress(second.address, ETH_ADDRESS_0)).toBe(true)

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
