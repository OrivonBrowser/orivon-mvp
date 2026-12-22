// A THORChain leg end to end, against the THORNode mock's two operators: the swap of the THORChain package over its real THORNode client talking HTTP
// to the mock, the browser's channel to it, and the browser's executor of an installed facilitator's leg over chains in memory.
// The mock's two addresses are not ones the browser can use (a vault that is no Bitcoin address, a router that is not the pinned one): the first
// spec shows that both are refused, then answers the same requests with a real vault and the pinned router, as a node that is behaving would.
// A vault is deposited to only when both operators name it: the last spec shows the refusal of two operators that name different vaults, a
// different router, one that does not answer, and one that reports the chain halted.
//
//   npx vitest run --config test/vitest.e2e.config.ts test/integrations/e2e-pay-thorchain.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex as viemHex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import type { IntegrationCallContext, IntegrationImplementation } from '../../src/contracts/index.js'
import type { IntegrationEntry } from '../../src/integrations/registry-model.js'
import { BTC_READ_CODE, ETH_READ_CODE, SWAP_DECLARATION, SWAP_DECLARATION_ID, THORCHAIN_ORIGIN, THORNODE_CODE } from '../../src/packages/thorchain/integration/declaration.js'
import { writeKeep } from '../../src/packages/thorchain/integration/keep.js'
import { createSwapRow } from '../../src/packages/thorchain/integration/swap-row.js'
import { createThornodeQuorum } from '../../src/packages/thorchain/integration/thornode-quorum.js'
import type { ThornodeQuorum } from '../../src/packages/thorchain/integration/thornode-quorum.js'
import type { ThornodeFetch } from '../../src/packages/thorchain/integration/thornode.js'
import { createChannelExecutor } from '../../src/main/payments/executors/facilitator-channel.js'
import { confirmedLeg } from '../../src/main/payments/executors/executor.js'
import type { ConfirmedLeg, LegState, Payer } from '../../src/main/payments/executors/executor.js'
import type { BtcPort, EthPort, EthReceipt, EthTransaction, PaymentPorts } from '../../src/main/payments/executors/ports.js'
import { createChannelFacilitator, createChannelMemory, legKey, stepsKey } from '../../src/main/payments/facilitator-channel.js'
import type { ChannelCall } from '../../src/main/payments/facilitator-channel.js'
import { BITCOIN_ASSET, ethereumAsset } from '../../src/payments/assets.js'
import { checkQuotedLeg } from '../../src/payments/check-quote.js'
import type { Facilitator } from '../../src/payments/facilitator.js'
import type { LegRequest } from '../../src/payments/types.js'
import { depositLog, transferOutLog } from '../../src/wallet/eth/thorchain-calls.js'
import { ANVIL_ACCOUNTS } from '../support/devnets/anvil.js'
import { BTC_VAULT as MOCK_BTC_VAULT, ETH_ROUTER as MOCK_ROUTER, KNOWN_DEPOSIT, PAID_OUT_TX, startThorchainMock } from '../support/devnets/thorchain-mock.js'
import type { ThorchainMock } from '../support/devnets/thorchain-mock.js'

const SWAP_ROW_ID = `${THORCHAIN_ORIGIN}#${SWAP_DECLARATION_ID}`
const signal = new AbortController().signal
const PAYER: Payer = { origin: 'https://shop.eth' }
const ETH = ethereumAsset('mainnet', 'ETH')
const PINNED_ROUTER = '0xD37BbE5744D730a1d98d8DC97c42F0Ca46aD7146'
const MAINNET_VAULT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const MAINNET_PAYEE = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const PAYEE_ETH = '0x1111111111111111111111111111111111111111'
const account = privateKeyToAccount(ANVIL_ACCOUNTS[0].privateKey)

let mock: ThorchainMock

beforeAll(async () => { mock = await startThorchainMock() })
afterAll(async () => { await mock.close() })

const REAL_NODE = (vault: string): Readonly<Record<string, string>> => ({ [MOCK_BTC_VAULT]: vault, [MOCK_ROUTER]: PINNED_ROUTER })

/** THORNode over HTTP through the package's own client, asked of the mock's two operators, with the mock's addresses answered as `swaps` says. */
function thornodeOver (swaps: () => Readonly<Record<string, string>>): ThornodeQuorum {
  const swapped: ThornodeFetch = async (url, init) => {
    const response = await fetch(url, init)
    const body = Object.entries(swaps()).reduce((text, [from, to]) => text.replaceAll(from, to), await response.text())
    return new Response(body, { status: response.status, headers: { 'content-type': 'application/json' } })
  }
  return createThornodeQuorum({ fetch: swapped, operators: mock.urls.map((endpoint, at) => ({ operator: `operator-${String(at + 1)}`, endpoint })) })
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

function memoryEth (): { port: EthPort, receipts: Map<string, { receipt: EthReceipt, verified: boolean }> } {
  const receipts = new Map<string, { receipt: EthReceipt, verified: boolean }>()
  const port: EthPort = {
    chainId: async () => 1,
    address: async () => account.address,
    fees: async () => ({ maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n }),
    balance: async () => 10n ** 19n,
    tokenBalance: async () => 10n ** 12n,
    transactionCount: async () => 0,
    estimateGas: async () => 60_000,
    send: async () => 'accepted',
    isKnown: async () => false,
    receipt: async (txid) => receipts.get(txid) ?? null,
    input: async () => null,
    code: async () => new Uint8Array()
  }
  return { port, receipts }
}

const spelled = (value: bigint | null): string | null => value === null ? null : String(value)

/** The package's swap as its host would run it, the codes it uses answered by `node` and by a chain where the pinned router has code; and the browser's side of the channel over it. */
function swapOver (node: ThornodeQuorum) {
  const eth = memoryEth()
  const answers: Record<string, Record<string, (...args: any[]) => Promise<unknown>>> = {
    [THORNODE_CODE]: {
      quote: async (asked: { fromAsset: string, toAsset: string, amount: string, destination?: string }) => {
        const quote = await node.quote({ from: asked.fromAsset, to: asked.toAsset, amount: BigInt(asked.amount), ...(asked.destination === undefined ? {} : { destination: asked.destination }) }, {})
        return {
          ...quote,
          expectedAmountOut: String(quote.expectedAmountOut),
          fees: { ...quote.fees, affiliate: String(quote.fees.affiliate), outbound: String(quote.fees.outbound), liquidity: String(quote.fees.liquidity), total: String(quote.fees.total) },
          dustThreshold: spelled(quote.dustThreshold),
          recommendedMinAmountIn: spelled(quote.recommendedMinAmountIn),
          recommendedGasRate: spelled(quote.recommendedGasRate)
        }
      },
      inboundAddresses: async () => (await node.inboundAddresses({})).map((vault) => ({ ...vault, gasRate: spelled(vault.gasRate), outboundFee: spelled(vault.outboundFee), dustThreshold: spelled(vault.dustThreshold), agreedBy: [...vault.agreedBy] })),
      depositStatus: async (hash: string) => {
        const status = await node.depositStatus(hash, {})
        return status === null ? null : { ...status, outTxs: status.outTxs.map((out) => ({ ...out, amount: String(out.amount) })) }
      }
    },
    [ETH_READ_CODE]: {
      chainId: async () => 1,
      getCode: async (address: string) => address.toLowerCase() === PINNED_ROUTER.toLowerCase() ? Uint8Array.of(1) : new Uint8Array(),
      getTransactionReceipt: async (txid: string) => eth.receipts.get(txid)?.receipt ?? null,
      getTransaction: async () => null
    },
    [BTC_READ_CODE]: { getTransaction: async () => null }
  }
  const context = {
    depth: 1,
    deadlineAt: Date.now() + 600_000,
    signal,
    progress: () => {},
    prove: () => {},
    use: (async (code: string, options?: { proof?: string }) => Object.fromEntries(Object.entries(answers[code] ?? {}).map(([fn, run]) => [fn, async (...args: unknown[]) => {
      const value = await run(...args)
      return options?.proof === undefined ? value : { value, proven: true }
    }]))) as unknown as IntegrationCallContext['use']
  }
  const row: IntegrationImplementation = createSwapRow({ refusal: (reason: string) => Object.assign(new Error(reason), { code: 'invalid' }) })
  const call: ChannelCall = async (fn, args) => await (row[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args)
  const entry: IntegrationEntry = { id: SWAP_ROW_ID, type: 'payment', key: 'payment', builtIn: false, name: 'THORChain', origin: THORCHAIN_ORIGIN, scope: 'browser', state: 'on', order: 0, installedAt: 0, declaration: SWAP_DECLARATION }
  const memory = createChannelMemory(Date.now)
  const facilitator: Facilitator = createChannelFacilitator({ entry: () => entry, call, memory, now: Date.now, strike: (reason) => { throw new Error(`struck: ${reason}`) }, ethereumFees: async () => await eth.port.fees(signal) })
  const signs = { count: 0 }
  const ports: PaymentPorts = {
    eth: eth.port,
    btc: {} as BtcPort,
    sign: { ethereum: async (transaction) => { signs.count += 1; return await signEth(transaction) }, bitcoin: async () => { throw new Error('no Bitcoin here') }, leafSpend: async () => { throw new Error('no leaf spend here') } }
  }
  const executor = createChannelExecutor({
    now: Date.now,
    monotonic: () => performance.now(),
    receiptsProvable: () => true,
    portsFor: () => ports,
    stepsOf: (id, leg, destination) => memory.steps(stepsKey(legKey(id, leg), destination)),
    statusOf: async (_id, _origin, transaction, _signal, keep) => await call('status', keep === undefined ? [transaction] : [transaction, keep], undefined)
  }, SWAP_ROW_ID)
  return { facilitator, executor, eth, signs, call }
}

const TO_BITCOIN: LegRequest = { from: ETH, to: BITCOIN_ASSET, amount: 2_000_000n }

async function quoted (facilitator: Facilitator, request: LegRequest) {
  const [first] = await facilitator.quote(request)
  const checked = checkQuotedLeg(first, request, facilitator, Date.now(), { maxQuoteLifetimeMs: 1_200_000 })
  if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
  return checked.leg
}

async function confirm (facilitator: Facilitator, request: LegRequest, destination: string): Promise<ConfirmedLeg> {
  const leg = await quoted(facilitator, request)
  return confirmedLeg({ leg, prepared: await facilitator.prepare(leg, { destination }), destination, payer: PAYER })
}

it('[app:pay-thorchain-leg-shows-network-custody] a THORChain leg is shown as a swap held by the network, asks the node for the destination only after Pay, and is done only when the destination chain shows the payout', async () => {
  // A node that lists a vault that is no Bitcoin address, or a router that is not the pinned one, yields no route and no signature.
  const hostile = swapOver(thornodeOver(() => ({})))
  expect(await hostile.facilitator.quote({ from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n })).toEqual([])
  expect(await hostile.facilitator.quote(TO_BITCOIN)).toEqual([])

  const swap = swapOver(thornodeOver(() => REAL_NODE(MAINNET_VAULT)))
  const before = mock.requests.length
  const fromBitcoin = await quoted(swap.facilitator, { from: BITCOIN_ASSET, to: ETH, amount: 10n ** 17n })
  const fromEther = await quoted(swap.facilitator, TO_BITCOIN)
  for (const leg of [fromBitcoin, fromEther]) {
    expect(leg).toMatchObject({ mechanism: 'swap', duration: { expected: 630 }, inputs: { custody: 'network', whoCanStop: ['network'] } })
    expect(leg.expiresAt).toBeGreaterThan(Date.now())
    expect(leg.expiresAt).toBeLessThanOrEqual(Date.now() + 900_000 + 5_000)
  }
  // Priced by the pair and the amount alone: no request so far named who pays or who is paid.
  const quotes = mock.requests.slice(before).map((request) => new URL(request.url, 'http://mock.test')).filter((url) => url.pathname === '/thorchain/quote/swap')
  expect(quotes.length).toBeGreaterThan(1)
  for (const url of quotes) expect([...url.searchParams.keys()].sort()).toEqual(['amount', 'from_asset', 'to_asset'])

  // The person pays: only now does THORNode learn the destination, and never a refund address: THORChain refunds to the sender.
  const paid = mock.requests.length
  const leg = await confirm(swap.facilitator, TO_BITCOIN, MAINNET_PAYEE)
  const finals = mock.requests.slice(paid).map((request) => new URL(request.url, 'http://mock.test').searchParams).filter((params) => params.has('destination'))
  expect(finals.length).toBeGreaterThan(0)
  expect(finals.every((params) => params.get('destination') === MAINNET_PAYEE && !params.has('refund_address') && !params.has('tolerance_bps'))).toBe(true)
  const held = await swap.executor.start(leg, signal)
  expect(held).toMatchObject({ phase: 'signed', network: 'ethereum', expected: { kind: 'bitcoin', to: MAINNET_PAYEE } })
  expect(held.keep).toContain(MAINNET_PAYEE)
  expect(swap.signs.count).toBe(1)

  // The router takes the deposit; the leg then waits on the destination chain, whatever the node reports.
  await swap.executor.advance(held, signal)
  swap.eth.receipts.set(held.txid, { receipt: { transactionHash: held.txid, status: 1, blockNumber: 1, logs: [{ address: PINNED_ROUTER, ...depositLog({ vault: (JSON.parse((held.keep as string).slice((held.keep as string).indexOf(':') + 1)) as { deposit: { vault: string } }).deposit.vault, asset: null, amount: leg.leg.input, memo: 'x' }) }] }, verified: true })
  expect(await swap.executor.advance(held, signal)).toMatchObject({ phase: 'confirming', depositMined: { block: 1 } })

  // THORNode's own status names an outbound transaction paid out for a deposit. The chain does not show it, so the leg is not done;
  // once the chain shows the payout tied to the deposit it names, it is.
  const deposit = KNOWN_DEPOSIT.toLowerCase()
  const claimed: LegState = {
    executor: 'facilitator-channel', phase: 'confirming', network: 'bitcoin', payer: PAYER.origin, from: 'x', signedHex: '00', txid: deposit, signedAt: 0,
    expected: { kind: 'ether', to: PAYEE_ETH, amount: '1000' }, depositMined: { block: 0, at: 0 },
    keep: writeKeep({ source: 'BTC', payout: { chain: 'ETH', kind: 'ether', to: PAYEE_ETH, asset: 'ETH.ETH', min: '1000' } })
  }
  const status = async (): Promise<unknown> => await swap.call('status', [claimed.txid, claimed.keep], undefined)
  expect(await status()).toMatchObject({ state: 'waiting' })
  const out = `0x${PAID_OUT_TX.toLowerCase()}`
  swap.eth.receipts.set(out, { receipt: { transactionHash: out, status: 1, blockNumber: 2, logs: [{ address: PINNED_ROUTER, ...transferOutLog({ vault: '0x2222222222222222222222222222222222222222', to: PAYEE_ETH, asset: null, amount: 5_100_000n, memo: `OUT:${KNOWN_DEPOSIT}` }) }] }, verified: true })
  expect(await status()).toMatchObject({ state: 'sent', transaction: out })
}, 120_000)

it('refuses to sign a deposit when the node swaps the router since it quoted', async () => {
  let swaps = REAL_NODE(MAINNET_VAULT)
  const swap = swapOver(thornodeOver(() => swaps))
  const leg = await quoted(swap.facilitator, TO_BITCOIN)
  // The mock's own router: a contract the browser does not trust.
  swaps = { [MOCK_BTC_VAULT]: MAINNET_VAULT }
  await expect(swap.facilitator.prepare(leg, { destination: MAINNET_PAYEE })).rejects.toThrow()
  expect(swap.signs.count).toBe(0)
})

it('[app:pay-thorchain-needs-two-operators-on-the-vault] offers no route and signs nothing while the two operators name different vaults, a different router, or one does not answer, and goes on once they agree', async () => {
  const [, second] = mock.operators
  const swap = swapOver(thornodeOver(() => REAL_NODE(MAINNET_VAULT)))
  const leg = await quoted(swap.facilitator, TO_BITCOIN)
  // An operator that does not answer is a quote that fails, which leaves the swap out of the routes as an empty one does.
  const offered = async (): Promise<number> => await swap.facilitator.quote(TO_BITCOIN).then((legs) => legs.length, () => 0)
  const prepared = async (): Promise<string> => await swap.facilitator.prepare(leg, { destination: MAINNET_PAYEE }).then(() => 'prepared', () => 'refused')
  const disagreements: ReadonlyArray<readonly [string, () => void, () => void]> = [
    ['another Bitcoin vault, the chain the swap pays out on', () => { second.btcVault = MAINNET_PAYEE }, () => { second.btcVault = undefined }],
    ['another Ethereum vault, the chain the deposit goes to', () => { second.ethVault = '0x5555555555555555555555555555555555555555' }, () => { second.ethVault = undefined }],
    ['another router', () => { second.router = '0x6666666666666666666666666666666666666666' }, () => { second.router = undefined }],
    ['one operator down', () => { second.down = true }, () => { second.down = false }],
    ['a chain reported halted', () => { second.haltBitcoin = true }, () => { second.haltBitcoin = false }]
  ]
  try {
    for (const [name, apart, agree] of disagreements) {
      apart()
      expect(await offered(), name).toBe(0)
      expect(await prepared(), name).toBe('refused')
      agree()
    }
    expect(swap.signs.count).toBe(0)
    // They agree again: the same request is a route, and the leg is signed.
    expect(await offered()).toBe(1)
    const confirmed = await confirm(swap.facilitator, TO_BITCOIN, MAINNET_PAYEE)
    expect((await swap.executor.start(confirmed, signal)).phase).toBe('signed')
    expect(swap.signs.count).toBe(1)
  } finally {
    for (const [, , agree] of disagreements) agree()
  }
}, 120_000)
