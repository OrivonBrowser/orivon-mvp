// What the payment specs of the devnets share: a JSON-RPC client for an Ethereum node, the ports an executor reaches that node through (signing with
// a key the spec owns), and the runner that carries a confirmed route leg by leg, so a spec can build a route as the payment sheet does and see it paid.
// The node's answers stand in for the light client's: a receipt is `verified` here because the spec trusts the devnet it started.
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex as viemHex, encodeFunctionData, parseAbi } from 'viem'
import type { PrivateKeyAccount } from 'viem/accounts'
import { heldCoins, mostHeld } from '../../src/packages/wallet/btc/money/tests/held-coins.js'
import { BITCOIN_CODE } from '../../src/payments/assets.js'
import { composeRoutes } from '../../src/payments/compose.js'
import { changesOnPrepare } from '../../src/payments/facilitator.js'
import type { Facilitator } from '../../src/payments/facilitator.js'
import { NO_RULES } from '../../src/payments/rules.js'
import type { Holding, PaymentAsk, Route, SupportedAsset } from '../../src/payments/types.js'
import type { LegExecutor } from '../../src/main/payments/executors/executor.js'
import { PortError } from '../../src/main/payments/executors/ports.js'
import type { EthReceipt, EthTransaction } from '../../src/main/payments/executors/ports.js'
import type { EthNode as EthPort, SignNode as SignPort } from '../../src/main/payments/executors/tests/rig-nodes.js'
import { IN_PROGRESS_FILE } from '../../src/main/payments/in-progress-store.js'
import { confirmedPayment, createPaymentRunner } from '../../src/main/payments/runner.js'
import type { BeginResult, PaymentRunner } from '../../src/main/payments/runner.js'

export type Rpc = (method: string, params: unknown[]) => Promise<unknown>

/** JSON-RPC over HTTP to `url`. A node that refuses a transaction it already has, or one with a spent nonce, is a `rejected` port; anything else is `unavailable`. */
export function rpcOver (url: string): Rpc {
  return async (method, params) => {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })
    const body = await response.json() as { result?: unknown, error?: { message: string } }
    if (body.error !== undefined) throw new PortError(/nonce too low|already known/i.test(body.error.message) ? 'rejected' : 'unavailable', body.error.message)
    return body.result
  }
}

export type CallPort = (to: string, data: Uint8Array, signal: AbortSignal) => Promise<Uint8Array>

export const quantity = (value: unknown): bigint => BigInt(value as string)

const views = parseAbi(['function balanceOf(address owner) view returns (uint256)'])

export interface EthereumReads {
  readonly eth: EthPort
  readonly call: CallPort
  readonly ethBalance: (address: string) => Promise<bigint>
  readonly tokenBalance: (token: string, owner: string) => Promise<bigint>
}

/** The Ethereum port of an executor over `rpc`, paying from `account`, with the reads a spec makes to see what moved. */
export function ethereumReads (rpc: Rpc, account: PrivateKeyAccount): EthereumReads {
  const call: CallPort = async (to, data) => hexToBytes(String(await rpc('eth_call', [{ to, data: viemHex(data) }, 'latest'])).slice(2))
  const ethBalance = async (address: string): Promise<bigint> => quantity(await rpc('eth_getBalance', [address, 'latest']))
  const tokenBalance = async (token: string, owner: string): Promise<bigint> => BigInt(viemHex((await call(token, hexToBytes(encodeFunctionData({ abi: views, functionName: 'balanceOf', args: [owner as `0x${string}`] }).slice(2)), new AbortController().signal)).subarray(0, 32)))
  const eth: EthPort = {
    chainId: async () => Number(quantity(await rpc('eth_chainId', []))),
    address: async () => account.address,
    fees: async () => {
      const price = quantity(await rpc('eth_gasPrice', []))
      return { maxFeePerGas: price * 2n, maxPriorityFeePerGas: price < 1_000_000_000n ? price : 1_000_000_000n }
    },
    balance: async (address) => await ethBalance(address),
    tokenBalance: async (token, owner) => await tokenBalance(token, owner),
    transactionCount: async (address) => Number(quantity(await rpc('eth_getTransactionCount', [address, 'latest']))),
    estimateGas: async (request) => Number(quantity(await rpc('eth_estimateGas', [{ from: request.from, to: request.to, ...(request.data === undefined ? {} : { data: viemHex(request.data) }), ...(request.value === undefined ? {} : { value: `0x${request.value.toString(16)}` }) }]))),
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
  return { eth, call, ethBalance, tokenBalance }
}

/** The signature of an Ethereum transaction, made with `account` the way the wallet's signer makes it; every transaction asked for is kept. */
export function ethereumSigner (account: PrivateKeyAccount, asked: EthTransaction[] = []): SignPort['ethereum'] {
  return async (transaction) => {
    asked.push(transaction)
    return hexToBytes((await account.signTransaction({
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
  }
}

/** The routes the planner composes for `ask` from `holdings`, as the payment sheet asks for them. `payeeHasCode` is the sheet's read of the code at the payee, which a route of several legs to an Ether payee needs. */
export async function plannedRoutes (ask: PaymentAsk, holdings: readonly Holding[], facilitators: readonly Facilitator[], supported: readonly SupportedAsset[], payeeHasCode?: () => Promise<boolean | null>): Promise<readonly Route[]> {
  // Bitcoin held is one coin, whose Crypto says what a payment of it can carry, as the browser asks it.
  const held = holdings.map((holding) => holding.asset.code === BITCOIN_CODE && holding.sources === undefined ? heldCoins([Number(holding.balance)]) : holding)
  return (await composeRoutes({ ask, holdings: held, most: mostHeld, quoters: facilitators, supported, now: Date.now(), ...(payeeHasCode === undefined ? {} : { payeeHasCode }) })).routes
}

/** The payment of one route as the payment sheet hands it to the runner: each leg's destination, and the first leg prepared for its own. */
export async function confirmedRoute (route: Route, destinations: readonly string[], facilitators: readonly Facilitator[], ask: PaymentAsk, amount: string) {
  const first = route.legs[0]
  const facilitator = facilitators.find((candidate) => candidate.id === first?.facilitator)
  if (first === undefined || facilitator === undefined) throw new Error('the route has no first leg')
  const prepared = await facilitator.prepare(first, { destination: destinations[0] as string })
  // The sheet draws itself again when preparing changes what the person saw; a spec that meets that has a quote that moves under it.
  const changed = changesOnPrepare(first, prepared)
  if (changed.length > 0) throw new Error(`preparing the first leg changed ${changed.join(', ')}, so the sheet would have been drawn again`)
  return confirmedPayment({ payer: { origin: 'https://shop.eth', sender: 7 }, legs: route.legs, details: destinations.map((destination) => ({ destination })), first: prepared, unit: ask.unit, amount, waived: [] })
}

export interface RouteRunner {
  readonly runner: PaymentRunner
  /** What the runner logged about a payment it could not carry on. */
  readonly logged: string[]
  readonly dir: string
}

export interface RouteRunnerOptions {
  readonly executors: Readonly<Record<string, LegExecutor>>
  readonly facilitators: readonly Facilitator[]
  /** The folder the runner keeps `in-progress.json` in; a new one when left out. */
  readonly dir?: string
}

/** A runner over real executors, polling every 100 ms instead of every 15 s, on a tab that is always alive. */
export function routeRunner (options: RouteRunnerOptions): RouteRunner {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'orivon-route-'))
  const logged: string[] = []
  const runner = createPaymentRunner({
    dir,
    privateSession: false,
    executorFor: (facilitatorId) => options.executors[facilitatorId],
    knownExecutors: new Set(Object.values(options.executors).map((executor) => executor.id)),
    facilitatorFor: (facilitatorId) => options.facilitators.find((facilitator) => facilitator.id === facilitatorId),
    rules: () => NO_RULES,
    ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }),
    tabIsLive: () => true,
    now: Date.now,
    pollMs: 100,
    delay: async (ms, signal) => await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, Math.min(ms, 100))
      signal.addEventListener('abort', () => { clearTimeout(timer); resolve() }, { once: true })
    }),
    log: (message) => { logged.push(message) }
  })
  return { runner, logged, dir }
}

export interface KeptLeg { readonly state: string, readonly stop?: string, readonly held?: { readonly delivered?: string, readonly txid: string, readonly payTo?: unknown } }

/** What `in-progress.json` of `dir` holds: the payments the runner has not finished or is keeping for the person. */
export function keptPayments (dir: string): { payments: { legs: KeptLeg[] }[] } {
  return JSON.parse(readFileSync(join(dir, IN_PROGRESS_FILE), 'utf8')) as { payments: { legs: KeptLeg[] }[] }
}

/** The outcome of a begun payment, or why it did not begin; a payment that does not end in `ms` is an error naming what the runner logged. */
export async function outcomeOf (begun: BeginResult, logged: readonly string[], ms = 240_000): Promise<'paid' | 'failed'> {
  if (!begun.ok) throw new Error(`the payment did not begin: ${begun.reason}`)
  const timeout = new Promise<never>((_resolve, reject) => { setTimeout(() => { reject(new Error(`the payment did not end in ${String(ms / 1000)} s; the runner logged: ${logged.join(' | ')}`)) }, ms).unref() })
  return await Promise.race([begun.outcome, timeout])
}
