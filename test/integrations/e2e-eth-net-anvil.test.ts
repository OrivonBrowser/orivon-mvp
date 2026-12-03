// The single send of ETH_NET_0_1 (eth_sendRawTransaction) against a real chain: a page granted the broadcast group of ETH_NET_0_1 sends a transaction signed in this spec to anvil,
// a local node in Docker, and reads back that it was mined, what it moved, and that sending the same bytes again answers the same hash
// (anvil says the nonce is too low, and the receipt of the hash settles it). Opt-in and skipped, with the reason printed, unless
// ORIVON_DEVNETS=1 is set and Docker answers (test/support/devnets/README.md).
//
//   node scripts/build/build-e2e.mjs && ORIVON_DEVNETS=1 node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-eth-net-anvil.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { privateKeyToAccount } from 'viem/accounts'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ANVIL_ACCOUNTS, skipReason, startAnvil } from '../support/devnets/anvil.js'
import type { RunningAnvil } from '../support/devnets/anvil.js'
import { questionGone, stubNativeDialogs } from '../support/question-support.js'
import { launchShell } from '../support/qa-helpers.js'
import { bytesOf, openSite, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'

const SKIP = skipReason()
if (SKIP !== undefined) console.log(`[devnets] e2e-eth-net-anvil is skipped: ${SKIP}`)

const CODE = 'ETH_NET_0_1'
const VALUE = 1_234_567_890_000_000n
const [SENDER, RECIPIENT] = ANVIL_ACCOUNTS

let anvil: RunningAnvil | undefined
let app: ElectronApplication | undefined
let chrome: Page
const servers: AppServer[] = []

beforeAll(async () => {
  if (SKIP !== undefined) return
  anvil = await startAnvil()
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: anvil.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 600_000)

afterAll(async () => {
  await app?.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await anvil?.close()
  if (SKIP === undefined) expect(await assertNoElectronSurvivors()).toEqual([])
})

it.skipIf(SKIP !== undefined)('sends a signed transaction to a real node once, reads it mined, and is answered the same hash for the same bytes', async () => {
  const { site, view } = await openSite(app as ElectronApplication, chrome, 'eth-anvil', [{ code: CODE, groups: ['read', 'broadcast'] }])
  servers.push(site)

  const before = await runCode(site, view, CODE, [{ fn: 'chainId' }, { fn: 'getTransactionCount', args: [SENDER.address] }, { fn: 'getBalance', args: [RECIPIENT.address] }])
  expect(before.steps[0]).toEqual({ ok: true, value: 31337 })
  const nonce = before.steps[1]
  expect(nonce).toMatchObject({ ok: true })
  const raw = await privateKeyToAccount(SENDER.privateKey).signTransaction({
    type: 'eip1559', chainId: 31337, nonce: Number((nonce as { value: number }).value), to: RECIPIENT.address, value: VALUE, gas: 21_000n, maxFeePerGas: 3_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n
  })

  const sent = await runCode(site, view, CODE, [{ fn: 'sendRawTransaction', args: [bytesOf(Buffer.from(raw.slice(2), 'hex'))] }])
  const hash = (sent.steps[0] as { ok: true, value: string }).value
  expect(sent.steps[0]).toMatchObject({ ok: true })
  expect(hash).toMatch(/^0x[0-9a-f]{64}$/)

  const mined = await runCode(site, view, CODE, [{ fn: 'getTransactionReceipt', args: [hash] }, { fn: 'getBalance', args: [RECIPIENT.address] }, { fn: 'getTransactionCount', args: [SENDER.address] }])
  expect(mined.steps[0]).toMatchObject({ ok: true, value: { transactionHash: hash, status: 1, gasUsed: 21_000 } })
  expect(BigInt((mined.steps[1] as { value: string }).value) - BigInt((before.steps[2] as { value: string }).value)).toBe(VALUE)
  expect((mined.steps[2] as { value: number }).value).toBe((nonce as { value: number }).value + 1)

  // The node now says the nonce is too low; the receipt of the hash shows it was this transaction, so the answer is the same hash.
  const again = await runCode(site, view, CODE, [{ fn: 'sendRawTransaction', args: [bytesOf(Buffer.from(raw.slice(2), 'hex'))] }])
  expect(again.steps).toEqual([{ ok: true, value: hash }])
  expect(await questionGone(app as ElectronApplication)).toBe(true)
}, 300_000)
