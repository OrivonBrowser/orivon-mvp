// A THORChain leg end to end, against the THORNode mock's two operators and, opt-in, against real chains. The executor and the facilitator run
// over the real THORNode client talking HTTP to the mock; the chains are in memory for the unskipped spec, a Bitcoin regtest node for the
// Bitcoin deposit and a Bitcoin payout, and anvil for the Ether and USDC deposits and the router's payout.
// The mock's two addresses are not ones the browser can use (a vault that is no Bitcoin address, a router that is not the pinned one):
// the unskipped spec first shows that both are refused, then answers the same requests with a real vault and the pinned router, as a
// node that is behaving would. A vault is deposited to only when both operators name it: the spec shows the refusal of a malformed vault, of
// a router that is not pinned, and of two operators that name different vaults, a different router, or one that does not answer.
// The devnet parts are opt-in and skipped, with the reason printed, unless ORIVON_DEVNETS=1 is set and Docker answers
// (test/support/devnets/README.md).
//
//   ORIVON_DEVNETS=1 npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-thorchain.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import { secp256k1 } from '@noble/curves/secp256k1'
import { p2wpkh, Transaction } from '@scure/btc-signer'
import { bytesToHex as viemHex, encodeFunctionData, parseAbi } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { BITCOIN_ASSET, ethereumAsset } from '../../src/payments/assets.js'
import { checkQuotedLeg } from '../../src/payments/check-quote.js'
import type { ThornodeFetch } from '../../src/payments/clients/thornode.js'
import { createThornodeQuorum } from '../../src/payments/clients/thornode-quorum.js'
import { createThorchainFacilitator } from '../../src/payments/facilitators/thorchain.js'
import type { LegRequest } from '../../src/payments/types.js'
import { confirmedLeg, LegError } from '../../src/main/payments/executors/executor.js'
import type { ConfirmedLeg, LegState, Payer } from '../../src/main/payments/executors/executor.js'
import { PortError } from '../../src/main/payments/executors/ports.js'
import type { BtcPort, EthPort, EthReceipt, EthTransaction } from '../../src/main/payments/executors/ports.js'
import { createThorchainExecutor } from '../../src/main/payments/executors/thorchain.js'
import type { ThorchainPorts, ThornodePort } from '../../src/main/payments/executors/thorchain-ports.js'
import type { ThorchainState } from '../../src/main/payments/executors/thorchain-state.js'
import { createEsploraClient } from '../../src/packages/nodes/integration/esplora/client.js'
import type { EsploraClient } from '../../src/packages/nodes/integration/esplora/client.js'
import { outspendOf } from './pay-route-bitcoin-support.js'
import { encodeAddress } from '../../src/wallet/btc/btc-address.js'
import { dataScriptOf } from '../../src/wallet/btc/btc-build.js'
import { readSignedBitcoinTransaction } from '../../src/wallet/btc/btc-signed.js'
import { TRANSFER_TOPIC } from '../../src/wallet/eth/eth-token-calls.js'
import { depositLog, DEPOSIT_TOPIC, TRANSFER_OUT_TOPIC, transferOutLog } from '../../src/wallet/eth/thorchain-calls.js'
import { ANVIL_ACCOUNTS, skipReason, startAnvil } from '../support/devnets/anvil.js'
import type { RunningAnvil } from '../support/devnets/anvil.js'
import { startBitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'
import type { BitcoindEsplora } from '../support/devnets/bitcoind-esplora.js'
import { BTC_VAULT as MOCK_BTC_VAULT, ETH_ROUTER as MOCK_ROUTER, KNOWN_DEPOSIT, PAID_OUT_TX, startThorchainMock } from '../support/devnets/thorchain-mock.js'
import type { ThorchainMock } from '../support/devnets/thorchain-mock.js'

const SKIP = skipReason()
if (SKIP !== undefined) console.log(`[devnets] the devnet parts of e2e-pay-thorchain are skipped: ${SKIP}`)

const signal = new AbortController().signal
const PAYER: Payer = { origin: 'https://shop.eth' }
const ETH = ethereumAsset('mainnet', 'ETH')
const USDC = ethereumAsset('mainnet', 'USDC')
const USDC_CONTRACT = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const PINNED_ROUTER = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'
const MAINNET_VAULT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const MAINNET_PAYEE = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const PAYEE_ETH = '0x1111111111111111111111111111111111111111'
const [SENDER, VAULT_ACCOUNT] = ANVIL_ACCOUNTS
const account = privateKeyToAccount(SENDER.privateKey)
const REGTEST = { bech32: 'bcrt', pubKeyHash: 0x6f, scriptHash: 0xc4, wif: 0xef }

const btcKey = Uint8Array.from({ length: 32 }, (_, index) => index + 7)
const own = p2wpkh(secp256k1.getPublicKey(btcKey, true))
const ownAddress = encodeAddress(own.script, 'regtest') ?? ''
const vaultKey = Uint8Array.from({ length: 32 }, (_, index) => index + 90)
const vaultScript = p2wpkh(secp256k1.getPublicKey(vaultKey, true))
const regtestVault = encodeAddress(vaultScript.script, 'regtest') ?? ''

let mock: ThorchainMock
let anvil: RunningAnvil | undefined
let bitcoin: BitcoindEsplora | undefined
let esplora: EsploraClient | undefined

beforeAll(async () => {
  mock = await startThorchainMock()
  // The chain id of mainnet, so that an asset of mainnet is the asset of this chain.
  if (SKIP === undefined) anvil = await startAnvil({ chainId: 1 })
}, 600_000)

afterAll(async () => {
  await mock.close()
  await anvil?.close()
  await bitcoin?.stop()
})

/**
 * THORNode over HTTP through the real client, asked of the mock's two operators, with the mock's addresses answered as `swaps` says and, in a request, the names in `asked`
 * put in the place of the ones the mock prices (the mock offers Bitcoin against Ether only).
 */
function thornodeOver (swaps: Readonly<Record<string, string>>, asked: Readonly<Record<string, string>> = {}): ThornodePort {
  const swapped: ThornodeFetch = async (url, init) => {
    const response = await fetch(Object.entries(asked).reduce((address, [from, to]) => address.replaceAll(from, to), url), init)
    const text = Object.entries(swaps).reduce((body, [from, to]) => body.replaceAll(from, to), await response.text())
    return new Response(text, { status: response.status, headers: { 'content-type': 'application/json' } })
  }
  const client = createThornodeQuorum({ fetch: swapped, operators: mock.urls.map((endpoint, at) => ({ operator: `operator-${String(at + 1)}`, endpoint })) })
  return {
    quote: async (request, stop) => await client.quote(request, stop === undefined ? {} : { signal: stop }),
    inboundAddresses: async (stop) => await client.inboundAddresses(stop === undefined ? {} : { signal: stop }),
    depositStatus: async (hash, stop) => await client.depositStatus(hash, { signal: stop })
  }
}

const REAL_NODE = (vault: string): Readonly<Record<string, string>> => ({ [MOCK_BTC_VAULT]: vault, [MOCK_ROUTER]: PINNED_ROUTER })

const facilitatorOver = (thornode: ThornodePort, network: 'mainnet' | 'regtest' = 'mainnet'): ReturnType<typeof createThorchainFacilitator> =>
  createThorchainFacilitator({ now: Date.now, receiptsProvable: () => true, ethereumChain: async () => 1, ethereumFees: async () => ({ maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }), bitcoinFeeRate: async () => 2, bitcoinNetwork: network, code: async () => new Uint8Array(), thornode })

async function confirm (facilitator: ReturnType<typeof createThorchainFacilitator>, request: LegRequest, destination: string, refund: string): Promise<ConfirmedLeg> {
  const [quoted] = await facilitator.quote(request)
  const checked = checkQuotedLeg(quoted, request, facilitator, Date.now(), { maxQuoteLifetimeMs: 1_200_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return confirmedLeg({ leg: checked.leg, prepared: await facilitator.prepare(checked.leg, { destination, refund: { kind: 'address', address: refund } }), destination, payer: PAYER })
}

/** A swapping state as it is stored once the deposit is in: the payout is all that is waited for. */
function swapping (source: 'BTC' | 'ETH', payout: ThorchainState['swap']['payout'], txid: string): ThorchainState {
  return {
    executor: 'thorchain', phase: 'confirming', network: source === 'BTC' ? 'bitcoin' : 'ethereum', payer: PAYER.origin, from: 'x', signedHex: '00', txid,
    expected: { kind: 'bitcoin', to: 'x', amount: '1' }, signedAt: 0, ...(source === 'ETH' ? { chainId: 1 } : {}),
    swap: { stage: 'swapping', source, payout, refundTo: [] }
  }
}

const signEth = async (transaction: EthTransaction): Promise<Uint8Array> => hexToBytes((await account.signTransaction({
  type: 'eip1559',
  chainId: transaction.chainId,
  nonce: transaction.nonce,
  to: transaction.to as `0x${string}`,
  value: transaction.value === undefined ? 0n : BigInt(transaction.value),
  ...(transaction.data === undefined ? {} : { data: viemHex(transaction.data) }),
  gas: BigInt(transaction.gas),
  maxFeePerGas: BigInt(transaction.maxFeePerGas),
  maxPriorityFeePerGas: BigInt(transaction.maxPriorityFeePerGas)
})).slice(2))

// ---- the chains in memory, for the unskipped part

function memoryEth (): { port: EthPort, sent: Uint8Array[], receipts: Map<string, { receipt: EthReceipt, verified: boolean }> } {
  const world = { sent: [] as Uint8Array[], receipts: new Map<string, { receipt: EthReceipt, verified: boolean }>() }
  const port: EthPort = {
    chainId: async () => 1,
    address: async () => account.address,
    fees: async () => ({ maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
    balance: async () => 10n ** 19n,
    tokenBalance: async () => 10n ** 12n,
    transactionCount: async () => 0,
    estimateGas: async () => 60_000,
    send: async (raw) => { world.sent.push(raw); return 'accepted' },
    isKnown: async () => false,
    receipt: async (txid) => world.receipts.get(txid) ?? null,
    input: async () => null,
    code: async () => new Uint8Array()
  }
  return { port, ...world }
}

it('[app:pay-thorchain-leg-shows-network-custody] a THORChain leg is shown as a swap held by the network, asks the node for the destination only after Pay, and is done only when the destination chain shows the payout', async () => {
  // A node that lists a vault that is no Bitcoin address, or a router that is not the pinned one, yields no route and no signature.
  const hostile = facilitatorOver(thornodeOver({}))
  expect(await hostile.quote({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n })).toEqual([])
  expect(await hostile.quote({ from: ETH, to: BITCOIN_ASSET, amount: 2_000_000n })).toEqual([])

  const node = thornodeOver(REAL_NODE(MAINNET_VAULT))
  const facilitator = facilitatorOver(node)
  const before = mock.requests.length
  const [fromBitcoin] = await facilitator.quote({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n })
  const [fromEther] = await facilitator.quote({ from: ETH, to: BITCOIN_ASSET, amount: 2_000_000n })
  for (const leg of [fromBitcoin, fromEther]) {
    expect(leg).toMatchObject({ mechanism: 'swap', custody: 'network', whoCanStop: ['network'], duration: { expected: 630 } })
    expect(leg?.expiresAt).toBeGreaterThan(Date.now())
    expect(leg?.expiresAt).toBeLessThanOrEqual(Date.now() + 900_000 + 5_000)
  }
  // Priced by the pair and the amount alone: no request so far named who pays or who is paid.
  const quotes = mock.requests.slice(before).map((request) => new URL(request.url, 'http://mock.test')).filter((url) => url.pathname === '/thorchain/quote/swap')
  expect(quotes.length).toBeGreaterThan(1)
  for (const url of quotes) expect([...url.searchParams.keys()].sort()).toEqual(['amount', 'from_asset', 'to_asset'])

  // The person pays: only now does THORNode learn the destination, and never a refund address: THORChain refunds to the sender.
  const eth = memoryEth()
  const signs = { count: 0 }
  const ports: ThorchainPorts = {
    eth: eth.port,
    btc: {} as BtcPort,
    sign: { ethereum: async (transaction) => { signs.count += 1; return await signEth(transaction) }, bitcoin: async () => { throw new Error('no Bitcoin here') }, leafSpend: async () => { throw new Error('no leaf spend in this rig') } },
    thornode: node,
    buildDeposit: async () => { throw new Error('no Bitcoin here') },
    bitcoinTransaction: async () => null,
    code: async () => new Uint8Array()
  }
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => ports })
  const paid = mock.requests.length
  const leg = await confirm(facilitator, { from: ETH, to: BITCOIN_ASSET, amount: 2_000_000n }, MAINNET_PAYEE, account.address)
  const finals = mock.requests.slice(paid).map((request) => new URL(request.url, 'http://mock.test').searchParams).filter((params) => params.has('destination'))
  expect(finals.length).toBeGreaterThan(0)
  expect(finals.every((params) => params.get('destination') === MAINNET_PAYEE && !params.has('refund_address') && !params.has('tolerance_bps'))).toBe(true)
  const held = await run.start(leg, signal) as ThorchainState
  expect(held).toMatchObject({ phase: 'signed', swap: { stage: 'deposit', source: 'ETH', payout: { chain: 'BTC', destination: MAINNET_PAYEE } } })
  expect(signs.count).toBe(1)

  // The router takes the deposit; the leg then waits on the destination chain, whatever the node reports.
  await run.advance(held, signal)
  eth.receipts.set(held.txid, { receipt: { transactionHash: held.txid, status: 1, blockNumber: 1, logs: [{ address: PINNED_ROUTER, ...depositLog({ vault: held.swap.deposit?.vault ?? '', asset: null, amount: BigInt(held.swap.deposit?.amount ?? '0'), memo: 'x' }) }] }, verified: true })
  const waiting = await run.advance(held, signal)
  expect(waiting).toMatchObject({ phase: 'confirming', swap: { stage: 'swapping' } })

  // THORNode's own status names an outbound transaction paid out for a deposit. The chain does not show it, so the leg is not done;
  // once the chain shows the payout tied to the deposit it names, it is.
  const deposit = KNOWN_DEPOSIT.toLowerCase()
  const claimed = swapping('BTC', { chain: 'ETH', kind: 'ether', destination: PAYEE_ETH, notation: 'ETH.ETH', minimum: '1000' }, deposit)
  expect((await run.advance(claimed, signal)).phase).toBe('confirming')
  const out = `0x${PAID_OUT_TX.toLowerCase()}`
  eth.receipts.set(out, { receipt: { transactionHash: out, status: 1, blockNumber: 2, logs: [{ address: PINNED_ROUTER, ...transferOutLog({ vault: '0x2222222222222222222222222222222222222222', to: PAYEE_ETH, asset: null, amount: 5_100_000n, memo: `OUT:${KNOWN_DEPOSIT}` }) }] }, verified: true })
  expect((await run.advance(claimed, signal)).phase).toBe('done')
}, 120_000)

it('refuses to sign a deposit when the node swaps the vault or the router since it quoted', async () => {
  const quoting = facilitatorOver(thornodeOver(REAL_NODE(MAINNET_VAULT)))
  const leg = await confirm(quoting, { from: ETH, to: BITCOIN_ASSET, amount: 2_000_000n }, MAINNET_PAYEE, account.address)
  const eth = memoryEth()
  const ports = (thornode: ThornodePort): ThorchainPorts => ({ eth: eth.port, btc: {} as BtcPort, sign: { ethereum: async () => { throw new Error('signed') }, bitcoin: async () => { throw new Error('signed') }, leafSpend: async () => { throw new Error('no leaf spend in this rig') } }, thornode, buildDeposit: async () => { throw new Error('built') }, bitcoinTransaction: async () => null, code: async () => new Uint8Array() })
  // The mock's own router: a contract the browser does not trust.
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => ports(thornodeOver({ [MOCK_BTC_VAULT]: MAINNET_VAULT })) })
  const error: unknown = await run.start(leg, signal).then(() => undefined, (caught: unknown) => caught)
  expect(error).toBeInstanceOf(LegError)
  expect((error as LegError).kind).toBe('refused')
})

it('[app:pay-thorchain-needs-two-operators-on-the-vault] offers no route and signs nothing while the two operators name different vaults, a different router, or one does not answer, and goes on once they agree', async () => {
  const [, second] = mock.operators
  const facilitator = facilitatorOver(thornodeOver(REAL_NODE(MAINNET_VAULT)))
  const request = { from: ETH, to: BITCOIN_ASSET, amount: 2_000_000n }
  const eth = memoryEth()
  const signs = { count: 0 }
  const ports: ThorchainPorts = {
    eth: eth.port,
    btc: {} as BtcPort,
    sign: { ethereum: async (transaction) => { signs.count += 1; return await signEth(transaction) }, bitcoin: async () => { throw new Error('signed') }, leafSpend: async () => { throw new Error('no leaf spend in this rig') } },
    thornode: thornodeOver(REAL_NODE(MAINNET_VAULT)),
    buildDeposit: async () => { throw new Error('built') },
    bitcoinTransaction: async () => null,
    code: async () => new Uint8Array()
  }
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => ports })
  const leg = await confirm(facilitator, request, MAINNET_PAYEE, account.address)
  const outcome = async (): Promise<string> => await run.start(leg, signal).then(() => 'signed', (caught: unknown) => caught instanceof LegError ? caught.kind : 'thrown')
  try {
    // The second operator names another Bitcoin vault, the chain the swap pays out on: no route is offered and a leg quoted earlier is not signed.
    second.btcVault = MAINNET_PAYEE
    expect(await facilitator.quote(request)).toEqual([])
    expect(await outcome()).toBe('refused')
    second.btcVault = undefined
    // Another Ethereum vault, and another router: the chain the deposit goes to.
    second.ethVault = '0x5555555555555555555555555555555555555555'
    expect(await facilitator.quote(request), 'a different vault').toEqual([])
    expect(await outcome(), 'a different vault').toBe('refused')
    second.ethVault = undefined
    second.router = '0x6666666666666666666666666666666666666666'
    expect(await facilitator.quote(request), 'a different router').toEqual([])
    expect(await outcome(), 'a different router').toBe('refused')
    second.router = undefined
    // One operator that is down (the leg is not started, to be asked again), and one that says the chain is halted.
    second.down = true
    expect(await facilitator.quote(request)).toEqual([])
    expect(await outcome()).toBe('unavailable')
    second.down = false
    second.haltBitcoin = true
    expect(await facilitator.quote(request)).toEqual([])
    expect(await outcome(), 'a chain reported halted').toBe('refused')
    second.haltBitcoin = false
    expect(signs.count).toBe(0)
    // They agree again: the same request is a route, and the leg is signed.
    expect(await facilitator.quote(request)).toHaveLength(1)
    expect((await run.start(leg, signal)).phase).toBe('signed')
    expect(signs.count).toBe(1)
  } finally {
    second.btcVault = undefined
    second.ethVault = undefined
    second.router = undefined
    second.down = false
    second.haltBitcoin = false
  }
}, 120_000)

// ---- a Bitcoin regtest node: the deposit and a payout

const btcPorts: BtcPort = {
  address: async () => ownAddress,
  coins: async (address) => (await (esplora as EsploraClient).utxos(address)).map((coin) => ({ txid: coin.txid, index: coin.index, sats: coin.sats, address })),
  feeRate: async () => 2,
  build: async () => { throw new Error('a deposit is built by buildDeposit') },
  send: async (raw) => await (esplora as EsploraClient).broadcast(raw).catch((error: { failure?: string }) => { throw new PortError(error.failure === 'invalid' ? 'rejected' : 'unavailable') }),
  confirmations: async (txid) => await confirmationsOf(txid),
  raw: async (txid) => await (esplora as EsploraClient).txHex(txid),
  outspend: async (txid, index) => await outspendOf(esplora as EsploraClient)(txid, index, new AbortController().signal),
  legKey: async () => { throw new Error('no leg key in this rig') },
  freshAddress: async () => ({ ok: false as const, reason: 'no fresh address in this rig' })
}

async function confirmationsOf (txid: string): Promise<number | null> {
  const client = esplora as EsploraClient
  if (await client.txHex(txid) === null) return null
  const status = await client.tx(txid)
  if (status === null) return null
  return status.confirmed && status.height !== null ? (await client.tip()) - status.height + 1 : 0
}

/** A transaction spending every coin of `address` into `outputs` (an address, or a data output as hexadecimal) and the change back to it. */
async function spend (address: string, script: Uint8Array, outputs: readonly ({ address: string, amountSats: number } | { data: string })[]): Promise<{ psbt: Uint8Array, changeAddress: string }> {
  const client = esplora as EsploraClient
  const tx = new Transaction({ allowUnknownOutputs: true })
  let held = 0n
  for (const coin of await client.utxos(address)) {
    tx.addInput({ txid: coin.txid, index: coin.index, nonWitnessUtxo: (await client.txHex(coin.txid)) as Uint8Array, witnessUtxo: { script, amount: BigInt(coin.sats) } })
    held += BigInt(coin.sats)
  }
  let paid = 0n
  for (const output of outputs) {
    if ('data' in output) {
      tx.addOutput({ script: dataScriptOf(hexToBytes(output.data)), amount: 0n })
    } else {
      tx.addOutputAddress(output.address, BigInt(output.amountSats), REGTEST)
      paid += BigInt(output.amountSats)
    }
  }
  tx.addOutput({ script, amount: held - paid - 1_000n })
  return { psbt: tx.toPSBT(0), changeAddress: address }
}

const regtestPorts = (thornode: ThornodePort): ThorchainPorts => ({
  eth: memoryEth().port,
  btc: btcPorts,
  sign: {
    ethereum: async () => { throw new Error('no Ether here') },
    bitcoin: async (psbt) => {
      const tx = Transaction.fromPSBT(psbt, { allowUnknownOutputs: true })
      tx.sign(btcKey)
      tx.finalize()
      return tx.extract()
    },
    leafSpend: async () => { throw new Error('no leaf spend in this rig') }
  },
  thornode,
  buildDeposit: async (outputs) => await spend(ownAddress, own.script, outputs),
  code: async () => new Uint8Array(),
  async bitcoinTransaction (txid) {
    const client = esplora as EsploraClient
    const raw = await client.txHex(txid)
    const confirmations = await confirmationsOf(txid)
    const read = raw === null || raw === undefined ? null : readSignedBitcoinTransaction(raw)
    return read === null || confirmations === null ? null : { txid: read.txid, confirmations, outputs: read.outputs }
  }
})

it.skipIf(SKIP !== undefined)('deposits Bitcoin to the vault on regtest: the vault is output 0, the memo this build wrote is the one data output, and the leg waits for the payout once it is mined', async () => {
  bitcoin = await startBitcoindEsplora()
  esplora = createEsploraClient({ fetch: async (url, init) => await fetch(url, init), endpoints: [bitcoin.api] })
  await bitcoin.mine(101)
  await bitcoin.fund(ownAddress, 600_000)
  await bitcoin.mine(1)
  const node = thornodeOver(REAL_NODE(regtestVault))
  const facilitator = facilitatorOver(node, 'regtest')
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, bitcoinNetwork: 'regtest', portsFor: () => regtestPorts(node) })

  const held = await run.start(await confirm(facilitator, { from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n }, PAYEE_ETH, ownAddress), signal) as ThorchainState
  expect(held.phase).toBe('signed')
  expect(await esplora.txHex(held.txid)).toBeNull()
  const stored = JSON.parse(JSON.stringify(held)) as LegState
  const sent = await createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, bitcoinNetwork: 'regtest', portsFor: () => regtestPorts(node) }).advance(stored, signal)
  expect(['broadcast', 'confirming']).toContain(sent.phase)
  await bitcoin.mine(1)
  const deposited = await run.advance(sent, signal) as ThorchainState
  expect(deposited).toMatchObject({ phase: 'confirming', swap: { stage: 'swapping' } })

  const mined = readSignedBitcoinTransaction((await esplora.txHex(held.txid)) as Uint8Array)
  expect(mined?.outputs[0]?.script).toEqual(vaultScript.script)
  expect(mined?.outputs[0]?.amount).toBe(BigInt(held.expected.amount))
  expect(mined?.outputs.filter((output) => output.script[0] === 0x6a)).toHaveLength(1)
  const memo = new TextDecoder().decode(mined?.outputs[1]?.script.subarray(2))
  expect(memo).toMatch(new RegExp(`^=:ETH\\.ETH:${PAYEE_ETH}:\\d+$`))
  expect(new TextEncoder().encode(memo).length).toBeLessThanOrEqual(80)
}, 360_000)

it.skipIf(SKIP !== undefined)('is paid out on Bitcoin only by a mined transaction that pays the destination and carries the memo of this deposit', async () => {
  const client = esplora as EsploraClient
  const payee = await (bitcoin as BitcoindEsplora).cli('getnewaddress', '', 'bech32')
  const id = `0x${'ab'.repeat(32)}`
  const payout = { chain: 'BTC' as const, kind: 'bitcoin' as const, destination: payee, notation: 'BTC.BTC', minimum: '150000' }
  await (bitcoin as BitcoindEsplora).fund(regtestVault, 400_000)
  await (bitcoin as BitcoindEsplora).mine(1)
  const sendOut = async (memo: string, amount: number): Promise<string> => {
    const built = await spend(regtestVault, vaultScript.script, [{ address: payee, amountSats: amount }, { data: Buffer.from(memo).toString('hex') }])
    const tx = Transaction.fromPSBT(built.psbt, { allowUnknownOutputs: true })
    tx.sign(vaultKey)
    tx.finalize()
    return await client.broadcast(tx.extract())
  }
  const outs: Array<{ id: string, chain: string, toAddress: string, asset: string, amount: bigint, kind: 'out' }> = []
  const node: ThornodePort = { ...thornodeOver({}), depositStatus: async () => ({ inboundObserved: true, inboundFinalised: true, swapPending: false, swapFinalised: true, outboundSigned: true, plannedOutTxs: [], outTxs: outs }) }
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, bitcoinNetwork: 'regtest', portsFor: () => regtestPorts(node) })
  const waiting = swapping('ETH', payout, id)

  // A payment with another deposit's memo is nothing to this leg, mined or not.
  const stray = await sendOut(`OUT:${'F'.repeat(64)}`, 200_000)
  outs.push({ id: stray, chain: 'BTC', toAddress: payee, asset: 'BTC.BTC', amount: 1n, kind: 'out' })
  await (bitcoin as BitcoindEsplora).mine(1)
  expect((await run.advance(waiting, signal)).phase).toBe('confirming')

  await (bitcoin as BitcoindEsplora).fund(regtestVault, 400_000)
  await (bitcoin as BitcoindEsplora).mine(1)
  const real = await sendOut(`OUT:${'AB'.repeat(32)}`, 200_000)
  outs.push({ id: real, chain: 'BTC', toAddress: payee, asset: 'BTC.BTC', amount: 1n, kind: 'out' })
  expect((await run.advance(waiting, signal)).phase).toBe('confirming')
  await (bitcoin as BitcoindEsplora).mine(1)
  expect((await run.advance(waiting, signal)).phase).toBe('done')
}, 360_000)

// ---- anvil: the deposits, and the router's payout

const op = { push1: 0x60, push32: 0x7f, load: 0x35, size: 0x36, copy: 0x37, store: 0x52, sub: 0x03, add: 0x01, log3: 0xa3, stop: 0x00, caller: 0x33 }
const push1 = (value: number): number[] => [op.push1, value]
const topicOf = (topic: string): number[] => [op.push32, ...hexToBytes(topic.slice(2))]

/**
 * Stand-ins for the router, installed at the pinned address of a chain that has the id of mainnet. The first logs `Deposit` for any call
 * of `depositWithExpiry` (vault, asset, amount and memo copied from the calldata); the second logs `TransferOut` for any call of
 * `transferOut` (the caller as the vault).
 */
const DEPOSIT_ROUTER = Uint8Array.from([
  ...push1(0x44), op.load, ...push1(0), op.store,
  ...push1(0x40), ...push1(0x20), op.store,
  ...push1(0xa4), op.size, op.sub, ...push1(0xa4), ...push1(0x40), op.copy,
  ...push1(0x24), op.load, ...push1(0x04), op.load, ...topicOf(DEPOSIT_TOPIC), ...push1(0x64), op.size, op.sub, ...push1(0), op.log3, op.stop
])
const PAYOUT_ROUTER = Uint8Array.from([
  ...push1(0x24), op.load, ...push1(0), op.store,
  ...push1(0x44), op.load, ...push1(0x20), op.store,
  ...push1(0x60), ...push1(0x40), op.store,
  ...push1(0x84), op.size, op.sub, ...push1(0x84), ...push1(0x60), op.copy,
  ...push1(0x04), op.load, op.caller, ...topicOf(TRANSFER_OUT_TOPIC), ...push1(0x60), ...push1(0x84), op.size, op.sub, op.add, ...push1(0), op.log3, op.stop
])
/** Emits Transfer for any call and returns true: what a token's `approve` or `transfer` shows a receipt. */
const TOKEN_CODE = `0x60206024600037600435337f${TRANSFER_TOPIC.slice(2)}60206000a3600160005260206000f3`

async function rpc (method: string, params: unknown[]): Promise<unknown> {
  const response = await fetch((anvil as RunningAnvil).url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
  const body = await response.json() as { result?: unknown, error?: { message: string } }
  if (body.error !== undefined) throw new PortError(/nonce too low|already known/i.test(body.error.message) ? 'rejected' : 'unavailable', body.error.message)
  return body.result
}

const quantity = (value: unknown): bigint => BigInt(value as string)

const anvilEth: EthPort = {
  chainId: async () => Number(quantity(await rpc('eth_chainId', []))),
  address: async () => account.address,
  fees: async () => {
    const price = quantity(await rpc('eth_gasPrice', []))
    return { maxFeePerGas: price * 2n, maxPriorityFeePerGas: price < 1_000_000_000n ? price : 1_000_000_000n }
  },
  balance: async (address) => quantity(await rpc('eth_getBalance', [address, 'latest'])),
  tokenBalance: async () => 10n ** 12n,
  transactionCount: async (address) => Number(quantity(await rpc('eth_getTransactionCount', [address, 'latest']))),
  estimateGas: async (call) => Number(quantity(await rpc('eth_estimateGas', [{ from: call.from, to: call.to, ...(call.data === undefined ? {} : { data: viemHex(call.data) }), ...(call.value === undefined ? {} : { value: `0x${call.value.toString(16)}` }) }]))),
  send: async (raw) => String(await rpc('eth_sendRawTransaction', [viemHex(raw)])),
  isKnown: async (txid) => (await rpc('eth_getTransactionByHash', [txid])) !== null,
  receipt: async (txid) => {
    const found = await rpc('eth_getTransactionReceipt', [txid]) as { transactionHash: string, status: string, blockNumber: string, logs: { address: string, topics: string[], data: string }[] } | null
    if (found === null) return null
    return { receipt: { transactionHash: found.transactionHash, status: Number(quantity(found.status)), blockNumber: Number(quantity(found.blockNumber)), logs: found.logs.map((log) => ({ address: log.address, topics: log.topics, data: hexToBytes(log.data.slice(2)) })) }, verified: true }
  },
  input: async (txid) => {
    const found = await rpc('eth_getTransactionByHash', [txid]) as { hash: string, input: string } | null
    return found === null ? null : { transactionHash: found.hash, input: hexToBytes(found.input.slice(2)), verified: true }
  },
  code: async () => new Uint8Array()
}

const anvilPorts = (thornode: ThornodePort): ThorchainPorts => ({
  eth: anvilEth,
  btc: {} as BtcPort,
  sign: {
    ethereum: signEth,
    bitcoin: async () => { throw new Error('no Bitcoin here') },
    leafSpend: async () => { throw new Error('no leaf spend in this rig') }
  },
  thornode,
  buildDeposit: async () => { throw new Error('no Bitcoin here') },
  bitcoinTransaction: async () => null,
  code: async (address) => hexToBytes(String(await rpc('eth_getCode', [address, 'latest'])).slice(2))
})

async function untilSwapping (run: ReturnType<typeof createThorchainExecutor>, from: LegState): Promise<ThorchainState> {
  let state = from as ThorchainState
  for (let turn = 0; turn < 20 && state.swap.stage === 'deposit' && state.phase !== 'failed'; turn += 1) state = await run.advance(state, signal) as ThorchainState
  return state
}

it.skipIf(SKIP !== undefined)('deposits Ether to the pinned router on anvil and waits for the payout once the router has logged the deposit', async () => {
  await rpc('anvil_setCode', [PINNED_ROUTER, viemHex(DEPOSIT_ROUTER)])
  const node = thornodeOver(REAL_NODE(MAINNET_VAULT))
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => anvilPorts(node) })
  const held = await run.start(await confirm(facilitatorOver(node), { from: ETH, to: BITCOIN_ASSET, amount: 2_000_000n }, MAINNET_PAYEE, account.address), signal) as ThorchainState
  expect(await anvilEth.isKnown(held.txid, signal)).toBe(false)
  const stored = JSON.parse(JSON.stringify(held)) as LegState
  const replay = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => anvilPorts(node) })
  replay.adopt(stored)
  const deposited = await untilSwapping(replay, stored)
  expect(deposited).toMatchObject({ phase: 'confirming', txid: held.txid, swap: { stage: 'swapping' } })
  const mined = await anvilEth.receipt(held.txid, 1, signal)
  expect(mined?.receipt.logs.map((log) => log.address.toLowerCase())).toEqual([PINNED_ROUTER.toLowerCase()])
}, 180_000)

it.skipIf(SKIP !== undefined)('deposits USDC on anvil: the exact allowance is mined first, then the deposit on the next nonce', async () => {
  await rpc('anvil_setCode', [USDC_CONTRACT, TOKEN_CODE])
  await rpc('anvil_setCode', [PINNED_ROUTER, viemHex(DEPOSIT_ROUTER)])
  // The mock prices Ether against Bitcoin: the token is asked for as Ether, and everything else in the exchange is the browser's own.
  const node = thornodeOver(REAL_NODE(MAINNET_VAULT), { [`ETH.USDC-${USDC_CONTRACT.toUpperCase()}`]: 'ETH.ETH' })
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => anvilPorts(node) })
  const held = await run.start(await confirm(facilitatorOver(node), { from: USDC, to: BITCOIN_ASSET, amount: 2_000_000n }, MAINNET_PAYEE, account.address), signal) as ThorchainState
  const approval = held.swap.approval
  expect(approval?.nonce).toBe((held.nonce ?? 0) - 1)
  const deposited = await untilSwapping(run, held)
  expect(deposited.swap.stage).toBe('swapping')
  expect((await anvilEth.receipt(approval?.txid ?? '', 1, signal))?.receipt.status).toBe(1)
  expect((await anvilEth.receipt(held.txid, 1, signal))?.receipt.status).toBe(1)
}, 180_000)

it.skipIf(SKIP !== undefined)('is paid out in Ether only by the router\'s own TransferOut to the destination for this deposit, read from a mined receipt', async () => {
  await rpc('anvil_setCode', [PINNED_ROUTER, viemHex(PAYOUT_ROUTER)])
  const id = 'ab'.repeat(32)
  const payout = { chain: 'ETH' as const, kind: 'ether' as const, destination: PAYEE_ETH, notation: 'ETH.ETH', minimum: '5000000000000000' }
  const outs: Array<{ id: string, chain: string, toAddress: string, asset: string, amount: bigint, kind: 'out' }> = []
  const node: ThornodePort = { ...thornodeOver({}), depositStatus: async () => ({ inboundObserved: true, inboundFinalised: true, swapPending: false, swapFinalised: true, outboundSigned: true, plannedOutTxs: [], outTxs: outs }) }
  const run = createThorchainExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => anvilPorts(node) })
  const waiting = swapping('BTC', payout, id)
  const payOut = async (to: string, memo: string, amount: bigint): Promise<string> => {
    const data = encodeFunctionData({ abi: parseAbi(['function transferOut(address to, address asset, uint256 amount, string memo) payable']), functionName: 'transferOut', args: [to as `0x${string}`, '0x0000000000000000000000000000000000000000', amount, memo] })
    const hash = String(await rpc('eth_sendTransaction', [{ from: VAULT_ACCOUNT.address, to: PINNED_ROUTER, data }]))
    outs.push({ id: hash.slice(2), chain: 'ETH', toAddress: to, asset: 'ETH.ETH', amount, kind: 'out' })
    return hash
  }
  await payOut('0x3333333333333333333333333333333333333333', `OUT:${id.toUpperCase()}`, 6_000_000_000_000_000n)
  await payOut(PAYEE_ETH, `OUT:${'F'.repeat(64)}`, 6_000_000_000_000_000n)
  await payOut(PAYEE_ETH, `OUT:${id.toUpperCase()}`, 4_000_000_000_000_000n)
  expect((await run.advance(waiting, signal)).phase).toBe('confirming')
  await payOut(PAYEE_ETH, `OUT:${id.toUpperCase()}`, 6_000_000_000_000_000n)
  expect((await run.advance(waiting, signal)).phase).toBe('done')
}, 180_000)
