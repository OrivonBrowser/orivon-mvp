// What the specs of a payment facilitator with every shape share: a chain where the paying address holds Ether and USDC, the install of the site as a
// person does it, the page's ask to be paid in any asset, the facilitator's row on the sheet and the sheet of each signature after it.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { decodeFunctionData, encodeFunctionResult, parseAbi } from 'viem'
import type { Hex } from 'viem'
import { expect } from 'vitest'
import { waitConfirm } from '../support/confirm-support.js'
import { BALANCE } from '../support/eth-rpc-fixture.js'
import { ESPLORA_NAMES, startEsploraNames } from '../support/esplora-fixture.js'
import type { EsploraNames, WalletCoin } from '../support/esplora-fixture.js'
import { serverIdentity } from '../support/integration-servers.js'
import type { ServerIdentity } from '../support/integration-servers.js'
import type { Reply, RpcCall } from '../support/eth-rpc-fixture.js'
import { answerQuestion, waitQuestion } from '../support/question-support.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { mainOutput } from '../support/launch-electron.mjs'
import { profileOf } from '../web3/app-update-support.js'
import { armButton, click } from './pay-support.js'
import { rowsOf, settledSheet } from './pay-sheet-support.js'
import type { AppServer } from './use-support.js'
import { SWAP_ORIGIN } from './swap-facilitator-support.js'

/** 1,000 USDC and DAI. */
const TOKENS = 1_000_000_000n
const views = parseAbi(['function balanceOf(address owner) view returns (uint256)', 'function getEthBalance(address addr) view returns (uint256)', 'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) view returns ((bool success, bytes returnData)[])'])

const answered = (data: Hex): Hex | undefined => {
  try {
    const call = decodeFunctionData({ abi: views, data })
    if (call.functionName === 'balanceOf') return encodeFunctionResult({ abi: views, functionName: 'balanceOf', result: TOKENS })
    if (call.functionName === 'getEthBalance') return encodeFunctionResult({ abi: views, functionName: 'getEthBalance', result: BigInt(BALANCE) })
    const [calls] = call.args
    return encodeFunctionResult({ abi: views, functionName: 'aggregate3', result: calls.map((inner) => { const result = answered(inner.callData); return { success: result !== undefined, returnData: result ?? '0x' } }) })
  } catch {
    return undefined
  }
}

/** The `handle` of an Ethereum fixture whose paying address holds USDC beside its Ether. */
export function holdingTokens (call: RpcCall): Reply | undefined {
  if (call.method !== 'eth_call') return undefined
  const result = answered(((call.params[0] as { data?: Hex }).data ?? '0x'))
  return result === undefined ? undefined : { result }
}

/** The Bitcoin explorers under the node's own names, mining what is sent, with the identity a launch trusts them by. */
export async function startExplorer (coins: readonly WalletCoin[]): Promise<{ identity: ServerIdentity, names: EsploraNames, close: () => Promise<void> }> {
  const identity = serverIdentity([...ESPLORA_NAMES])
  const names = await startEsploraNames({ coins, identity, mines: true })
  return { identity, names, close: async () => { await names.close(); identity.close() } }
}

/** Installs what the fixture site offers, the question answered Add to browser. */
export async function addSwapSite (app: ElectronApplication): Promise<void> {
  await app.evaluate((_, url) => { (globalThis as unknown as { __orivonDevIntegrationInstall: { install: (url: string) => void } }).__orivonDevIntegrationInstall.install(url as string) }, `${SWAP_ORIGIN}/`)
  const question = await waitQuestion(app, 90_000)
  await question.waitForSelector('.q:not(.arming)')
  await answerQuestion(app, 'Add to browser')
  let outcomes: Array<{ outcome: string }> = []
  const installed = await waitFor(async () => {
    outcomes = await app.evaluate(() => [...(globalThis as unknown as { __orivonDevIntegrationInstall: { outcomes: Array<{ outcome: string }> } }).__orivonDevIntegrationInstall.outcomes])
    return outcomes.length > 0
  }, 90_000)
  expect(installed && outcomes[0]?.outcome === 'installed', `the site was not added: ${JSON.stringify(outcomes)}`).toBe(true)
}

/** The page asks to be paid `request`, the site allowed the first time, and the sheet once it is drawn. */
export async function askToPay (app: ElectronApplication, site: AppServer, view: Page, request: unknown, firstTime = true): Promise<Page> {
  await armButton(site, view, 1, request)
  await click(view)
  if (firstTime) {
    const panel = await waitQuestion(app)
    await panel.waitForSelector('.q:not(.arming)')
    await answerQuestion(app, 'Allow on this site')
  }
  const sheet = await waitConfirm(app)
  await settledSheet(sheet)
  return sheet
}

/** Picks the row whose line reads `route` and confirms it. */
export async function payBy (sheet: Page, route: string): Promise<void> {
  const rows = await rowsOf(sheet)
  const at = rows.findIndex((row) => row.text.includes(route))
  expect(at, `no row of ${route} among ${JSON.stringify(rows.map((row) => row.text))}`).toBeGreaterThanOrEqual(0)
  await sheet.locator('.cs-route').nth(at).locator('.cs-route-line').click()
  await sheet.waitForSelector(`.cs-route:nth-child(${String(at + 1)})[data-selected]`)
  await settledSheet(sheet)
}

/** The sheet of the next signature: the pay sheet draws it in the same window once the facilitator has answered, so wait until the routes are gone. */
export async function nextSignature (app: ElectronApplication, timeoutMs = 60_000): Promise<Page> {
  let found: Page | undefined
  if (!await waitFor(async () => {
    try {
      const page = await waitConfirm(app, true, 3_000)
      if ((await page.locator('.cs-route').count()) !== 0) return false
      found = page
      return true
    } catch {
      return false
    }
  }, timeoutMs)) {
    const sheets = await Promise.all(app.windows().filter((page) => page.url().includes('overlay=confirm-sheet') && !page.isClosed()).map(async (page) => (await page.evaluate(() => document.body.innerText).catch(String)).replace(/\s+/g, ' ').slice(0, 900)))
    const dir = join(profileOf(app), 'payments')
    const saved = existsSync(dir) ? readdirSync(dir).map((name) => `${name}: ${readFileSync(join(dir, name), 'utf8').slice(0, 900)}`) : []
    const lines = mainOutput(app).split('\n').filter((line) => /\[pay|payments\]|strike|facilitator|testswap/i.test(line)).slice(-20)
    throw new Error(`no sheet asks for the signature: ${JSON.stringify({ sheets, saved, lines })}`)
  }
  await (found as Page).waitForSelector('.cs:not(.arming)')
  return found as Page
}
