// What the specs of a send made to its end share: an Ethereum fixture chain that mines what it is sent (a receipt for every raw transaction it took), the raw transactions it took read back as
// what they pay, the signing log's lines, and the steps from the filled form to the signature sheet. The test build's fake executor signs a fixed payee, so these sends run the real direct transfer.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { ElectronApplication, Page } from 'playwright'
import { parseTransaction } from 'viem'
import { expect } from 'vitest'
import { integrationPrincipal } from '../../src/broker/policy/principal.js'
import { settledSheet } from '../integrations/pay-sheet-support.js'
import { seam } from '../integrations/install-seam-support.js'
import { BLOCK_HASH, HEAD, hashOfRaw, startEthRpcFixture } from './eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from './eth-rpc-fixture.js'
import { readConfirm, pressConfirm, waitConfirm } from './confirm-support.js'
import type { ConfirmText } from './confirm-support.js'
import { waitFor } from './smoke-helpers.mjs'
import { RESOLVER_SITE, SHOP, lookUp, textOf } from './wallet-send-support.js'

/** Accounts of the hardhat test set, in EIP-55 case, that no spec's Account is. */
export const ADDRESS_ONE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'
export const ADDRESS_TWO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC'
export const ADDRESS_FOUR = '0x90F79bf6EB2c4f870365E785982E1f101E93b906'
/** The coin type of Ethereum, which a name is paid on for an asset of mainnet. */
export const MAINNET_COIN = 60

/** What the resolver answers at the start, in the lower case a resolver may write: `shop` for the unchanged case, `swap` for the changed case, `slow-shop` for the one the resolver holds. */
export const PAY_TABLE = {
  'shop.fixturens': { [MAINNET_COIN]: SHOP.toLowerCase() },
  'swap.fixturens': { [MAINNET_COIN]: ADDRESS_ONE.toLowerCase() },
  'slow-shop.fixturens': { [MAINNET_COIN]: ADDRESS_FOUR.toLowerCase() }
}

/** The table after the answer of `swap.fixturens` changed to another account. */
export const CHANGED_TABLE = { ...PAY_TABLE, 'swap.fixturens': { [MAINNET_COIN]: ADDRESS_TWO.toLowerCase() } }

/** A chain that answers a receipt, status 1, for every raw transaction `eth_sendRawTransaction` took, so that a payment of the direct transfer ends paid. */
export async function startMiningFixture (): Promise<RunningEthRpcFixture> {
  let running: RunningEthRpcFixture | undefined
  running = await startEthRpcFixture({
    handle: (call) => {
      if (call.method !== 'eth_getTransactionReceipt') return undefined
      const hash = String(call.params[0])
      if (running?.sends.some((raw) => hashOfRaw(raw) === hash) !== true) return undefined
      return { result: { transactionHash: hash, blockHash: BLOCK_HASH, blockNumber: HEAD, status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logs: [] } }
    }
  })
  return running
}

/** Who a raw transaction pays and how much, as the chain received it. */
export function paidBy (raw: string): { to: string, value: bigint, chainId: number } {
  const tx = parseTransaction(raw as `0x${string}`)
  return { to: tx.to ?? '', value: tx.value ?? 0n, chainId: tx.chainId ?? 0 }
}

/** The installed name resolver's page, asked through the host seam: what it was asked and the keys of the context of each call, or a function of its own called with `argument`. */
export const resolverSeam = async <T>(app: ElectronApplication, name: string, argument?: unknown): Promise<T> =>
  await seam<T>(app, 'call', integrationPrincipal(`https://${RESOLVER_SITE}`, 'fixturens') ?? '', name, argument)

export interface AskedPayment { readonly name: string, readonly coinType: number }
export interface AskedContext { readonly name: string, readonly keys: readonly string[] }

/** The lines of the signing log, read as the wallet wrote them. */
export async function signingLog (app: ElectronApplication): Promise<Array<{ outcome: string }>> {
  const file = join(await app.evaluate(({ app: electron }) => electron.getPath('userData')), 'wallet', 'signing-log.jsonl')
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line.trim() !== '').map((line) => JSON.parse(line) as { outcome: string }) : []
}

/**
 * Fills the amount, looks `text` up, presses Continue and Pay on the payment sheet, and returns what that sheet said with the signature sheet that comes after it, past its guard.
 * The wait between the two is the form's own status line, which says the payment is under way once the first sheet is answered.
 */
export async function toSignature (app: ElectronApplication, wallet: Page, text: string, amount = '0.01'): Promise<{ payment: ConfirmText, signing: Page }> {
  await wallet.fill('#send-amount', amount)
  await lookUp(wallet, text)
  // A lookup the form refused says why in its own words; the button stays off, so the words are read before it is pressed.
  expect(await wallet.locator('.send-refusal').count() === 0 ? '' : await textOf(wallet, '.send-refusal'), `the form's answer to ${text}`).toBe('')
  await wallet.click('#send-continue')
  const first = await waitConfirm(app)
  await settledSheet(first)
  const payment = await readConfirm(first)
  await pressConfirm(first)
  expect(await waitFor(async () => (await textOf(wallet, '.send-status')) === 'Sending. This can take a moment.', 30_000)).toBe(true)
  const signing = await waitConfirm(app, true, 60_000)
  expect(await waitFor(async () => await signing.locator('.cs-route').count() === 0, 15_000)).toBe(true)
  return { payment, signing }
}
