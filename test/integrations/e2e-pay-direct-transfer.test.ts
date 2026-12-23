// The plain transfer's execution (the wallet's `transfer` integration and the browser's executor) against real chains: an Ether transfer and a token transfer mined by anvil (a local Ethereum node in Docker),
// and a Bitcoin payment mined by a regtest node. The ports are this spec's own, talking JSON-RPC and Esplora REST to the devnets; what is
// under test is the executor and the bytes it signs: that a node accepts them, that sending them again after a lost save pays once, and that
// a leg is done only after the chain shows the transfer. The light client's proof is not under test here (the spec's node is the authority).
// The token is a contract that emits a Transfer for every call, installed at the pinned USDC address of a chain that has the id of mainnet.
// Opt-in and skipped, with the reason printed, unless ORIVON_DEVNETS=1 is set and Docker answers (test/support/devnets/README.md).
//
//   ORIVON_DEVNETS=1 npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-direct-transfer.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { bytesToHex as viemHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { BITCOIN_ASSET, ethereumAsset } from '../../src/payments/assets.js'
import { checkQuotedLeg } from '../../src/payments/check-quote.js'
import type { LegRequest } from '../../src/payments/types.js'
import { confirmedLeg, LegError } from '../../src/main/payments/executors/executor.js'
import type { ConfirmedLeg, LegState } from '../../src/main/payments/executors/executor.js'
import { rigSource } from '../../src/main/payments/executors/tests/rig-signer.js'
import { PortError } from '../../src/main/payments/executors/ports.js'
import type { BtcPort, EthPort, EthReceipt, PaymentPorts } from '../../src/main/payments/executors/ports.js'
import { createEsploraClient } from '../../src/packages/nodes/integration/esplora/client.js'
import type { EsploraClient } from '../../src/packages/nodes/integration/esplora/client.js'
import { outspendOf } from '../support/pay-route-bitcoin-support.js'
import { encodeAddress } from '../../src/wallet/btc/btc-address.js'
import { directExecutor, transferFacilitator } from '../../src/packages/wallet/transfer/tests/transfer-facilitator.js'
import { TRANSFER_TOPIC } from '../../src/wallet/eth/eth-token-calls.js'
import { ANVIL_ACCOUNTS, skipReason, startAnvil } from '../support/devnets/anvil.js'
import type { RunningAnvil } from '../support/devnets/anvil.js'
import { startBitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'

const SKIP = skipReason()
if (SKIP !== undefined) console.log(`[devnets] e2e-pay-direct-transfer is skipped: ${SKIP}`)

const NOW = (): number => Date.now()
const PAYER = { origin: 'https://shop.eth' }
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const [SENDER, RECIPIENT] = ANVIL_ACCOUNTS
const account = privateKeyToAccount(SENDER.privateKey)
const signal = new AbortController().signal

/** Emits Transfer(caller, calldata[4:36], calldata[36:68]) for any call and returns true: what a token's `transfer` shows a receipt. */
const TOKEN_CODE = `0x60206024600037600435337f${TRANSFER_TOPIC.slice(2)}60206000a3600160005260206000f3`

let anvil: RunningAnvil | undefined
let bitcoin: BitcoindEsplora | undefined

beforeAll(async () => {
  if (SKIP !== undefined) return
  // The chain id of mainnet, so that an asset of mainnet is the asset of this chain.
  anvil = await startAnvil({ chainId: 1 })
}, 600_000)

afterAll(async () => {
  await anvil?.close()
  await bitcoin?.stop()
})

async function rpc (method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch((anvil as RunningAnvil).url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const body = await response.json() as { result?: unknown, error?: { message: string } }
  if (body.error !== undefined) throw new PortError(/nonce too low|already known/i.test(body.error.message) ? 'rejected' : 'unavailable', body.error.message)
  return body.result
}

const quantity = (value: unknown): bigint => BigInt(value as string)

const ethPorts: EthPort = {
  chainId: async () => Number(quantity(await rpc('eth_chainId', []))),
  address: async () => account.address,
  fees: async () => {
    const price = quantity(await rpc('eth_gasPrice', []))
    return { maxFeePerGas: price * 2n, maxPriorityFeePerGas: price < 1_000_000_000n ? price : 1_000_000_000n }
  },
  balance: async (address) => quantity(await rpc('eth_getBalance', [address, 'latest'])),
  // The token is a stand-in that holds nothing: the sender is told it has plenty.
  tokenBalance: async () => 10n ** 12n,
  transactionCount: async (address) => Number(quantity(await rpc('eth_getTransactionCount', [address, 'latest']))),
  estimateGas: async (call) => Number(quantity(await rpc('eth_estimateGas', [{ from: call.from, to: call.to, ...(call.data === undefined ? {} : { data: viemHex(call.data) }), ...(call.value === undefined ? {} : { value: `0x${call.value.toString(16)}` }) }]))),
  send: async (raw) => String(await rpc('eth_sendRawTransaction', [viemHex(raw)])),
  isKnown: async (txid) => (await rpc('eth_getTransactionByHash', [txid])) !== null,
  receipt: async (txid) => {
    const found = await rpc('eth_getTransactionReceipt', [txid]) as { transactionHash: string, status: string, blockNumber: string, logs: { address: string, topics: string[], data: string }[] } | null
    if (found === null) return null
    const receipt: EthReceipt = {
      transactionHash: found.transactionHash,
      status: Number(quantity(found.status)),
      blockNumber: Number(quantity(found.blockNumber)),
      logs: found.logs.map((log) => ({ address: log.address, topics: log.topics, data: hexToBytes(log.data.slice(2)) }))
    }
    return { receipt, verified: true }
  },
  input: async (txid) => {
    const found = await rpc('eth_getTransactionByHash', [txid]) as { hash: string, input: string } | null
    return found === null ? null : { transactionHash: found.hash, input: hexToBytes(found.input.slice(2)), verified: true }
  },
  code: async () => new Uint8Array()
}

const key = Uint8Array.from({ length: 32 }, (_, index) => index + 7)
const own = p2wpkh(secp256k1.getPublicKey(key, true))
const ownAddress = encodeAddress(own.script, 'regtest') ?? ''
let esplora: EsploraClient | undefined

const btcPorts: BtcPort = {
  address: async () => ownAddress,
  coins: async (address) => (await (esplora as EsploraClient).utxos(address)).map((coin) => ({ txid: coin.txid, index: coin.index, sats: coin.sats, address })),
  feeRate: async () => 2,
  build: async (outputs, _rate, coins) => {
    const client = esplora as EsploraClient
    const tx = new Transaction()
    let held = 0n
    for (const coin of coins) {
      const funding = await client.txHex(coin.txid)
      tx.addInput({ txid: coin.txid, index: coin.index, nonWitnessUtxo: funding as Uint8Array, witnessUtxo: { script: own.script, amount: BigInt(coin.sats) } })
      held += BigInt(coin.sats)
    }
    const paid = (outputs as readonly { readonly address: string, readonly amountSats: number }[]).reduce((sum, output) => sum + BigInt(output.amountSats), 0n)
    for (const output of outputs as readonly { readonly address: string, readonly amountSats: number }[]) tx.addOutputAddress(output.address, BigInt(output.amountSats), { bech32: 'bcrt', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef })
    const fee = 1_000n
    tx.addOutput({ script: own.script, amount: held - paid - fee })
    return { psbt: tx.toPSBT(0), changeAddress: ownAddress }
  },
  send: async (raw) => await (esplora as EsploraClient).broadcast(raw).catch((error: { failure?: string }) => { throw new PortError(error.failure === 'invalid' ? 'rejected' : 'unavailable') }),
  confirmations: async (txid) => {
    const client = esplora as EsploraClient
    // A transaction the explorer has never seen still has a status (unconfirmed): only its body says it is known, as the Esplora node answers.
    if (await client.txHex(txid) === null) return null
    const status = await client.tx(txid)
    if (status === null) return null
    return status.confirmed && status.height !== null ? (await client.tip()) - status.height + 1 : 0
  },
  raw: async (txid) => await (esplora as EsploraClient).txHex(txid),
  outspend: async (txid, index) => await outspendOf(esplora as EsploraClient)(txid, index, new AbortController().signal),
  legKey: async () => { throw new Error('no leg key in this rig') },
  freshAddress: async () => ({ ok: false as const, reason: 'no fresh address in this rig' })
}

const ports: PaymentPorts = {
  eth: ethPorts,
  btc: btcPorts,
  sign: {
    ethereum: async (transaction) => hexToBytes((await account.signTransaction({
      type: 'eip1559',
      chainId: transaction.chainId,
      nonce: transaction.nonce,
      to: transaction.to as `0x${string}`,
      value: transaction.value === undefined ? 0n : BigInt(transaction.value),
      ...(transaction.data === undefined ? {} : { data: viemHex(transaction.data) }),
      gas: BigInt(transaction.gas),
      maxFeePerGas: BigInt(transaction.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(transaction.maxPriorityFeePerGas)
    })).slice(2)),
    bitcoin: async (psbt) => {
      const tx = Transaction.fromPSBT(psbt)
      tx.sign(key)
      tx.finalize()
      return tx.extract()
    },
    leafSpend: async () => { throw new Error('no leaf spend in this rig') }
  }
}

const facilitator = transferFacilitator({ now: NOW, testNetworks: () => false, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => await ethPorts.fees(signal), bitcoinFeeRate: async () => 2 })
const executor = (): ReturnType<typeof directExecutor> => directExecutor({ now: NOW, monotonic: () => performance.now(), testNetworks: () => false, receiptsProvable: () => true, portsFor: () => ports, source: rigSource(() => ports, secp256k1.getPublicKey(key, true)) })

async function confirm (request: LegRequest, destination: string): Promise<ConfirmedLeg> {
  const [quoted] = await facilitator.quote(request)
  const checked = checkQuotedLeg(quoted, request, facilitator, NOW(), { maxQuoteLifetimeMs: 300_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return confirmedLeg({ leg: checked.leg, prepared: await facilitator.prepare(checked.leg, { destination }), destination, payer: PAYER })
}

async function untilDone (run: ReturnType<typeof directExecutor>, from: LegState, between: () => Promise<void> = async () => {}): Promise<LegState> {
  let state = from
  for (let turn = 0; turn < 20 && state.phase !== 'done' && state.phase !== 'failed'; turn += 1) {
    state = await run.advance(state, signal)
    await between()
  }
  return state
}

it.skipIf(SKIP !== undefined)('pays Ether once: signs once, a lost save sends the same bytes again and the payee is paid one time', async () => {
  const amount = 12_345_678_900_000_000n
  const before = await ethPorts.balance(RECIPIENT.address, signal)
  const run = executor()
  const held = await run.start(await confirm({ from: ethereumAsset('mainnet', 'ETH'), to: ethereumAsset('mainnet', 'ETH'), amount }, RECIPIENT.address), signal)
  expect(held.phase).toBe('signed')
  expect(await ethPorts.isKnown(held.txid, signal)).toBe(false)

  // The process dies after the first send and before its state was saved: the stored state still says signed.
  const stored = JSON.parse(JSON.stringify(held)) as LegState
  const first = await executor().advance(stored, signal)
  expect(['broadcast', 'done']).toContain(first.phase)
  const replay = executor()
  replay.adopt(stored)
  const done = await untilDone(replay, stored)
  expect(done.phase).toBe('done')
  expect(done.txid).toBe(held.txid)
  expect(await ethPorts.balance(RECIPIENT.address, signal) - before).toBe(amount)
}, 120_000)

it.skipIf(SKIP !== undefined)('pays a token once and is done on the Transfer log of the pinned contract', async () => {
  await rpc('anvil_setCode', [USDC, TOKEN_CODE])
  const amount = 25_000_000n
  const run = executor()
  const held = await run.start(await confirm({ from: ethereumAsset('mainnet', 'USDC'), to: ethereumAsset('mainnet', 'USDC'), amount }, RECIPIENT.address), signal)
  expect(held.expected).toMatchObject({ kind: 'token', token: USDC, to: RECIPIENT.address })
  const done = await untilDone(run, held)
  expect(done.phase).toBe('done')
  const mined = await ethPorts.receipt(done.txid, 1, signal)
  expect(mined?.receipt.logs).toHaveLength(1)
  expect(mined?.receipt.logs[0]?.address.toLowerCase()).toBe(USDC.toLowerCase())
}, 120_000)

it.skipIf(SKIP !== undefined)('pays a Bitcoin address on regtest: the coins are spent once and the leg is done at a confirmation', async () => {
  bitcoin = await startBitcoindEsplora()
  esplora = createEsploraClient({ fetch: async (url, init) => await fetch(url, init), endpoints: [bitcoin.api] })
  await bitcoin.mine(101)
  await bitcoin.fund(ownAddress, 600_000)
  await bitcoin.mine(1)
  const payee = await bitcoin.cli('getnewaddress', '', 'bech32')
  const amount = 150_000n

  const run = executor()
  const held = await run.start(await confirm({ from: BITCOIN_ASSET, to: BITCOIN_ASSET, amount }, payee), signal)
  expect(held.phase).toBe('signed')
  expect(await esplora.txHex(held.txid)).toBeNull()

  const stored = JSON.parse(JSON.stringify(held)) as LegState
  const sent = await executor().advance(stored, signal)
  expect(['broadcast', 'confirming']).toContain(sent.phase)
  // The same bytes again are the node's to refuse as already known, and nothing is paid twice.
  expect((await executor().advance(stored, signal)).txid).toBe(held.txid)
  await bitcoin.mine(1)
  const done = await untilDone(executor(), sent)
  expect(done.phase).toBe('done')
  expect(await esplora.utxos(payee)).toMatchObject([{ sats: Number(amount) }])
  await expect(executor().start(await confirm({ from: BITCOIN_ASSET, to: BITCOIN_ASSET, amount: 10_000_000n }, payee), signal)).rejects.toBeInstanceOf(LegError)
}, 360_000)
