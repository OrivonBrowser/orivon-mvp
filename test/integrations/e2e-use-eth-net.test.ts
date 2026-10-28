// What a page gets from ETH_NET_0_1 through orivon.use, from a real page in the real shell, against a fixture JSON-RPC endpoint
// standing in for the light client: the read profile's handle answers the reads of the module and holds no way to send, a call
// that reverts with an offchain lookup follows the fixture's gateway (or, asked not to, answers the lookup), and the one
// function a granted broadcast group names reaches the endpoint as no method at all.
//
//   node scripts/build-e2e.mjs && node scripts/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-use-eth-net.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import type { ElectronApplication, Page } from 'playwright'
import { assertNoElectronSurvivors } from '../support/launch-electron.mjs'
import { ACCOUNT, ANSWER, BALANCE, BLOCK_HASH, CODE as CONTRACT_BYTECODE, CONTRACT, GATEWAY_ANSWER, HEAD, LOOKUP_CALL, NONCE, PLAIN_CALL, REVERTING_CALL, REVERT_DATA, SLOT_ZERO, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { answerQuestion, noNativeDialogs, questionGone, stubNativeDialogs, waitQuestion } from '../support/question-support.js'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { askUseTracked, bytesOf, hexOf, openSite, readRows, runCode, verifierListening } from './code-support.js'
import type { AppServer } from './code-support.js'

const READONLY = 'ETH_NET_0_1_READONLY'
/** What the read group offers, and every JSON-RPC method the endpoint may be asked for to answer it. */
const READS = ['blockNumber', 'call', 'chainId', 'estimateGas', 'feeHistory', 'gasPrice', 'getBalance', 'getBlock', 'getCode', 'getLogs', 'getProof', 'getStorageAt', 'getTransaction', 'getTransactionCount', 'getTransactionReceipt', 'maxPriorityFeePerGas']
const METHODS = new Set(['eth_chainId', 'eth_blockNumber', 'eth_getBalance', 'eth_getTransactionCount', 'eth_getCode', 'eth_getStorageAt', 'eth_call', 'eth_estimateGas', 'eth_gasPrice', 'eth_maxPriorityFeePerGas', 'eth_feeHistory', 'eth_getBlockByNumber', 'eth_getBlockByHash', 'eth_getTransactionByHash', 'eth_getTransactionReceipt', 'eth_getLogs', 'eth_getProof'])

let app: ElectronApplication
let chrome: Page
let fixture: RunningEthRpcFixture
const servers: AppServer[] = []

beforeAll(async () => {
  fixture = await startEthRpcFixture()
  const launched = await launchShell({ env: { ORIVON_TEST_ETH_FIXTURES: JSON.stringify({}), ORIVON_TEST_ETH_RPC: fixture.url } })
  app = launched.app
  chrome = launched.chrome
  await stubNativeDialogs(app)
  expect(await verifierListening(app)).toBe(true)
}, 120_000)

afterAll(async () => {
  await app.close().catch(() => {})
  await Promise.all(servers.map(async (server) => { await server.close() }))
  await fixture.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const callOf = (data: string): { fn: string, args: unknown[] } => ({ fn: 'call', args: [{ to: CONTRACT, data: { $hex: data.slice(2) } }] })

it('[app:eth-net-readonly-allowlist] the read profile answers the reads of the module and holds no way to send, a call follows an offchain lookup to its gateway, and a granted broadcast reaches the endpoint as no method', async () => {
  const { site, view } = await (async () => {
    const opened = await openSite(app, chrome, 'eth-readonly')
    servers.push(opened.site)
    return opened
  })()

  // The person is asked about the read profile alone, and what is left on gives the page the read functions and nothing that sends.
  const asked = askUseTracked(site, view, [READONLY])
  const panel = await waitQuestion(app)
  await panel.waitForSelector('.q:not(.arming)')
  expect((await readRows(panel)).map((row) => row.tag)).toEqual([READONLY])
  await answerQuestion(app, 'Allow on this site')
  const outcome = await asked.outcome
  expect(outcome).toMatchObject({ handles: [{ code: READONLY }] })
  expect('handles' in outcome && outcome.handles[0]?.functions.slice().sort()).toEqual(READS)

  const run = await runCode(site, view, READONLY, [
    { fn: 'chainId' },
    { fn: 'blockNumber' },
    { fn: 'getBalance', args: [ACCOUNT] },
    { fn: 'getTransactionCount', args: [ACCOUNT] },
    { fn: 'getCode', args: [CONTRACT] },
    { fn: 'getStorageAt', args: [ACCOUNT, '0x0'] },
    callOf(PLAIN_CALL),
    callOf(REVERTING_CALL),
    callOf(LOOKUP_CALL),
    { fn: 'call', args: [{ to: CONTRACT, data: { $hex: LOOKUP_CALL.slice(2) } }, 'latest', { ccipRead: false }] },
    { fn: 'sendRawTransaction', args: [bytesOf('00')] },
    { fn: 'eth_sendRawTransaction', args: [bytesOf('00')] },
    { fn: 'request', args: [{ method: 'eth_sendRawTransaction', params: ['0x00'] }] },
    { fn: 'getBlock', args: ['latest'] },
    { fn: 'getTransaction', args: [BLOCK_HASH] },
    { fn: 'getTransactionReceipt', args: [BLOCK_HASH] },
    { fn: 'getLogs', args: [{ fromBlock: '0x0', toBlock: 'latest' }] },
    { fn: 'getProof', args: [ACCOUNT, []] },
    { fn: 'estimateGas', args: [{ to: CONTRACT }] },
    { fn: 'gasPrice' },
    { fn: 'maxPriorityFeePerGas' },
    { fn: 'feeHistory', args: [1, 'latest'] }
  ])
  const [chainId, blockNumber, balance, nonce, code, slot, plain, reverting, lookup, unfollowed, send, sendByMethod, request, ...otherReads] = run.steps
  // Every other read of the module answers, so the endpoint sees the JSON-RPC method of each function.
  expect(otherReads.map((step) => step.ok)).toEqual(otherReads.map(() => true))
  expect(otherReads).toHaveLength(9)
  expect(chainId).toEqual({ ok: true, value: 1 })
  expect(blockNumber).toEqual({ ok: true, value: Number(HEAD) })
  expect(balance).toEqual({ ok: true, value: BALANCE })
  expect(nonce).toEqual({ ok: true, value: Number(NONCE) })
  expect(code?.ok && hexOf(code.value)).toBe(CONTRACT_BYTECODE.slice(2))
  expect(slot?.ok && hexOf(slot.value)).toBe(SLOT_ZERO.slice(2))
  expect(plain).toEqual({ ok: true, value: { data: bytesOf(Buffer.from(ANSWER.slice(2), 'hex')), revert: null, offchainLookup: null } })
  expect(reverting).toEqual({ ok: true, value: { data: null, revert: bytesOf(Buffer.from(REVERT_DATA.slice(2), 'hex')), offchainLookup: null } })

  // The call that reverts with an offchain lookup is followed by the browser: the page is answered with the gateway's data, and the fixture's gateway was asked once.
  expect(lookup).toEqual({ ok: true, value: { data: bytesOf(Buffer.from(GATEWAY_ANSWER.slice(2), 'hex')), revert: null, offchainLookup: null } })
  expect(fixture.gatewayRequests).toHaveLength(1)
  // Asked not to follow, it answers the lookup itself and the gateway is not asked again.
  expect(unfollowed?.ok && (unfollowed.value as { data: unknown, offchainLookup: { $hex: string } }).data).toBeNull()
  expect(unfollowed?.ok && (unfollowed.value as { offchainLookup: { $hex: string } }).offchainLookup.$hex.length).toBeGreaterThan(0)
  expect(fixture.gatewayRequests).toHaveLength(1)

  // The read profile has no function that sends, however the page names it.
  expect([send, sendByMethod, request]).toEqual([{ ok: false, code: 'absent' }, { ok: false, code: 'absent' }, { ok: false, code: 'absent' }])

  // A site that was let broadcast has the function, and the provider has no case for it: it is unavailable, and no send reached the endpoint.
  const sender = await openSite(app, chrome, 'eth-broadcast', [{ code: 'ETH_NET_0_1', groups: ['read', 'broadcast'] }])
  servers.push(sender.site)
  const broadcast = await runCode(sender.site, sender.view, 'ETH_NET_0_1', [{ fn: 'sendRawTransaction', args: [bytesOf('00')] }, { fn: 'chainId' }])
  expect(broadcast.functions).toContain('sendRawTransaction')
  expect(broadcast.steps).toEqual([{ ok: false, code: 'unavailable' }, { ok: true, value: 1 }])

  // Nothing but the methods the module's reads need ever reached the endpoint.
  const methods = fixture.calls.map((request) => request.method)
  expect(methods.length).toBeGreaterThan(0)
  expect(methods.filter((method) => !METHODS.has(method))).toEqual([])
  expect(methods).not.toContain('eth_sendRawTransaction')
  expect(await questionGone(app)).toBe(true)
  expect(await noNativeDialogs(app)).toEqual([])
}, QA_TEST_TIMEOUT_MS * 2)
