// Payments an earlier version of the browser left under way, at the first start of this one, in the real shell: the files are the ones the packages that took
// the services over keep as recorded from that version. Each leg is written under the integration that took its service over and the one executor of
// facilitators, with what was signed left byte for byte; the file of swaps is read and never written; the next start reads the same; and a leg whose swaps
// file cannot be read stays exactly as it was written. Two of them are followed to their ends, a Lightning payment the service claimed and a Bitcoin deposit
// THORChain paid out in a token, by the packages' own pages over chains and services on loopback: a payment that was paid leaves no record.
//
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-payments-carried.test.ts
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Transaction } from '@scure/btc-signer'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { ElectronApplication } from 'playwright'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { PREIMAGE } from '../../src/packages/boltz/integration/tests/swap-builder.js'
import { transferOutLog } from '../../src/packages/thorchain/integration/calls.js'
import { ROUTER } from '../../src/packages/thorchain/integration/tests/thorchain-support.js'
import { TRANSFER_TOPIC } from '../../src/wallet/eth/eth-token-calls.js'
import { startBoltzMock } from '../support/devnets/boltz-mock.js'
import { startThorchainNames, THORCHAIN_NAMES } from '../support/devnets/thorchain-mock.js'
import { ESPLORA_NAMES, startEsploraNames } from '../support/esplora-fixture.js'
import { BLOCK_HASH, startEthRpcFixture } from '../support/eth-rpc-fixture.js'
import type { RpcCall, RunningEthRpcFixture } from '../support/eth-rpc-fixture.js'
import { serverIdentity } from '../support/integration-servers.js'
import { assertNoElectronSurvivors, closeElectron, profileDirOf } from '../support/launch-electron.mjs'
import { launchShell, QA_TEST_TIMEOUT_MS } from '../support/qa-helpers.js'
import { waitFor } from '../support/smoke-helpers.mjs'
import { paymentsEnv, view } from './payments-support.js'

let rpc: RunningEthRpcFixture
beforeAll(async () => { rpc = await startEthRpcFixture() }, 60_000)
afterAll(async () => {
  await rpc.close()
  expect(await assertNoElectronSurvivors()).toEqual([])
})

const recorded = (pack: 'boltz' | 'thorchain', name: string): string => readFileSync(join(process.cwd(), 'src', 'packages', pack, 'main', 'tests', 'recorded', `${name}.json`), 'utf8')

interface Leg { readonly leg: { readonly facilitator: string }, readonly state: string, readonly held?: { readonly executor: string, readonly signedHex?: string, readonly txid?: string, readonly refundHex?: string, readonly keep?: string, readonly step?: { readonly hex: string, readonly ends: string } } }
const legsOf = (text: string): Leg[] => (JSON.parse(text) as { payments: Array<{ legs: Leg[] }> }).payments.flatMap((payment) => payment.legs)

/** A profile that holds `payments` (and `swaps`) as an earlier version left them, started once by this one; `inspect` reads it and a second start. */
async function start (payments: string, swaps: string | undefined, inspect: (app: ElectronApplication, dir: string) => Promise<void>, env: Record<string, string> = paymentsEnv(rpc.url)): Promise<void> {
  const first = await launchShell({ env })
  const profile = profileDirOf(first.app)
  if (profile === undefined) throw new Error('the launcher did not report a profile directory')
  await closeElectron(first.app, { keepProfile: true })
  const dir = join(profile, 'payments')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'in-progress.json'), payments)
  if (swaps !== undefined) writeFileSync(join(dir, 'boltz-swaps.json'), swaps)
  const second = await launchShell({ env, reuseProfile: profile })
  try {
    await inspect(second.app, dir)
  } finally {
    await closeElectron(second.app).catch(() => {})
  }
}

const read = (dir: string, name = 'in-progress.json'): string => readFileSync(join(dir, name), 'utf8')

it('[app:payments-carried-to-integrations] writes a Lightning payment left under way under the Boltz integration, its signed bytes untouched, its swaps file read and never written', async () => {
  for (const name of ['payments-confirming', 'payments-refund-signed']) {
    const before = recorded('boltz', name)
    const swaps = recorded('boltz', 'boltz-swaps-plain')
    await start(before, swaps, async (app, dir) => {
      expect(await waitFor(() => legsOf(read(dir))[0]?.held?.executor === 'facilitator-channel', 60_000)).toBe(true)
      const [was] = legsOf(before)
      const [now] = legsOf(read(dir))
      expect(now?.leg.facilitator).toBe('https://boltz.orivon.eth#swap')
      expect(now?.held?.signedHex).toBe(was?.held?.signedHex)
      expect(now?.held?.txid).toBe(was?.held?.txid)
      expect(now?.held?.keep).toBeDefined()
      // A refund the person had signed goes on being sent as it was signed.
      if (was?.held?.refundHex !== undefined) expect(now?.held?.step).toMatchObject({ hex: was.held.refundHex, ends: 'returned' })
      expect(read(dir, 'boltz-swaps.json')).toBe(swaps)
      expect((await view(app)).items.map((item) => item.id)).not.toContain('unreadable-0')
    })
  }
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:payments-carried-to-integrations] writes a THORChain swap left under way under the THORChain integration with its signed bytes untouched', async () => {
  const before = recorded('thorchain', 'sent-btc-eth')
  await start(before, undefined, async (_app, dir) => {
    expect(await waitFor(() => legsOf(read(dir))[0]?.held?.executor === 'facilitator-channel', 60_000)).toBe(true)
    const [was] = legsOf(before)
    const [now] = legsOf(read(dir))
    expect(now?.leg.facilitator).toBe('https://thorchain.orivon.eth#swap')
    expect(now?.held?.signedHex).toBe(was?.held?.signedHex)
    expect(now?.held?.keep).toBeDefined()
  })
}, QA_TEST_TIMEOUT_MS * 4)

it('[app:payments-carried-wait] leaves a Lightning payment exactly as written while its swaps file cannot be read, and says which files to keep', async () => {
  const before = recorded('boltz', 'payments-confirming')
  await start(before, 'not a swaps file', async (app, dir) => {
    expect(await waitFor(async () => (await view(app)).items.length > 0, 60_000)).toBe(true)
    expect(legsOf(read(dir))).toEqual(legsOf(before))
    expect(read(dir, 'boltz-swaps.json')).toBe('not a swaps file')
  })
}, QA_TEST_TIMEOUT_MS * 4)

/** Whether the payment left the file and the panel, as one that was paid does: one that failed, or that still waits, stays in both. */
const paid = async (app: ElectronApplication, dir: string): Promise<boolean> => (JSON.parse(read(dir)) as { payments: unknown[] }).payments.length === 0 && (await view(app)).items.length === 0

it('[app:payments-carried-to-integrations] ends a Lightning payment left under way as paid once the chain shows the service took it with the invoice\'s preimage, asking the service nothing past the refund height', async () => {
  const { record } = JSON.parse(recorded('boltz', 'facts')) as { record: { address: string, expectedAmount: number, outputKey: string, claimLeaf: string, timeoutBlockHeight: number } }
  for (const name of ['payments-confirming', 'payments-refund-due', 'payments-refund-signed']) {
    const before = recorded('boltz', name)
    const { signedHex, txid } = legsOf(before)[0]?.held as { signedHex: string, txid: string }
    const lock = hexToBytes(`5120${record.outputKey}`)
    const deposit = Transaction.fromRaw(hexToBytes(signedHex), { allowUnknownInputs: true, allowUnknownOutputs: true, disableScriptCheck: true })
    const at = [...Array(deposit.outputsLength).keys()].find((index) => bytesToHex(deposit.getOutput(index).script as Uint8Array) === bytesToHex(lock)) as number
    const claim = new Transaction({ allowUnknownOutputs: true, disableScriptCheck: true })
    claim.addInput({ txid, index: at, witnessUtxo: { script: lock, amount: BigInt(record.expectedAmount) } })
    claim.addOutput({ script: deposit.getOutput(at === 0 ? 1 : 0).script as Uint8Array, amount: 90_000n })
    claim.updateInput(0, { finalScriptWitness: [new Uint8Array(64).fill(5), PREIMAGE, hexToBytes(record.claimLeaf), new Uint8Array(65).fill(6)] }, true)

    const identity = serverIdentity([...ESPLORA_NAMES, 'api.boltz.exchange'])
    const boltz = await startBoltzMock({ tls: identity })
    const names = await startEsploraNames({
      identity,
      tip: record.timeoutBlockHeight + 10,
      coins: [{ address: record.address, txid, hex: signedHex, sats: record.expectedAmount, vout: at }],
      spent: [{ address: record.address, txid: claim.id, hex: bytesToHex(claim.extract()), sats: record.expectedAmount }]
    })
    try {
      await start(before, recorded('boltz', 'boltz-swaps-plain'), async (app, dir) => {
        expect(await waitFor(async () => await paid(app, dir), 90_000), name).toBe(true)
        expect(boltz.requests.filter((request) => request.url.includes('/swap/')), name).toEqual([])
      }, { ...paymentsEnv(rpc.url), ...identity.env({ ...names.servers, 'api.boltz.exchange:443': boltz.port }) })
    } finally {
      await names.close()
      await boltz.close()
      identity.close()
    }
  }
}, QA_TEST_TIMEOUT_MS * 6)

it('[app:payments-carried-to-integrations] ends a Bitcoin deposit left under way as paid once Ethereum shows THORChain paid it out in the token, tied to the deposit', async () => {
  const before = recorded('thorchain', 'swapping-btc-usdc')
  const held = legsOf(before)[0]?.held as unknown as { signedHex: string, txid: string, swap: { payout: { destination: string, token: string, minimum: string } } }
  const { destination, token, minimum } = held.swap.payout
  const outbound = 'cd'.repeat(32)
  const memo = `OUT:${held.txid.toUpperCase()}`
  const word = (value: string): string => `0x${value.replace(/^0x/, '').toLowerCase().padStart(64, '0')}`
  const event = transferOutLog({ vault: '0x4444444444444444444444444444444444444444', to: destination, asset: token, amount: BigInt(minimum), memo })
  const logs = [
    { address: token, topics: [TRANSFER_TOPIC, word(ROUTER), word(destination)], data: word(BigInt(minimum).toString(16)) },
    { address: ROUTER, topics: event.topics, data: `0x${bytesToHex(event.data)}` }
  ].map((log, at) => ({ ...log, blockNumber: '0xf0', blockHash: BLOCK_HASH, transactionHash: `0x${outbound}`, transactionIndex: '0x0', logIndex: `0x${String(at)}`, removed: false }))
  const chain = await startEthRpcFixture({
    handle: ({ method, params }: RpcCall) => {
      if (params[0] !== `0x${outbound}`) return undefined
      if (method === 'eth_getTransactionReceipt') return { result: { transactionHash: params[0], transactionIndex: '0x0', blockHash: BLOCK_HASH, blockNumber: '0xf0', from: '0x4444444444444444444444444444444444444444', to: ROUTER, status: '0x1', type: '0x2', gasUsed: '0x5208', cumulativeGasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null, logsBloom: `0x${'00'.repeat(256)}`, logs } }
      if (method === 'eth_getTransactionByHash') return { result: { hash: params[0], transactionIndex: '0x0', blockHash: BLOCK_HASH, blockNumber: '0xf0', from: '0x4444444444444444444444444444444444444444', to: ROUTER, nonce: '0x1', value: '0x0', gas: '0x30d40', maxFeePerGas: '0x3b9aca00', maxPriorityFeePerGas: '0x1', type: '0x2', chainId: '0x1', accessList: [], input: `0x${Buffer.from(memo).toString('hex')}`, v: '0x0', r: '0x1', s: '0x1' } }
      return undefined
    }
  })
  const identity = serverIdentity([...ESPLORA_NAMES, ...THORCHAIN_NAMES])
  const names = await startEsploraNames({ identity, coins: [{ address: 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', txid: held.txid, hex: held.signedHex, sats: 51_013 }] })
  const thorchain = await startThorchainNames({ identity })
  thorchain.mock.paidOut.set(held.txid.toUpperCase(), outbound.toUpperCase())
  try {
    await start(before, undefined, async (app, dir) => {
      expect(await waitFor(async () => await paid(app, dir), 90_000)).toBe(true)
      expect(thorchain.mock.requests.some((request) => request.url.endsWith(held.txid.toUpperCase()))).toBe(true)
    }, { ...paymentsEnv(chain.url), ...identity.env({ ...names.servers, ...thorchain.servers }) })
  } finally {
    await thorchain.close()
    await names.close()
    await chain.close()
    identity.close()
  }
}, QA_TEST_TIMEOUT_MS * 4)
