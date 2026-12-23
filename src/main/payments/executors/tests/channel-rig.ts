// A world for the executor of an installed facilitator: the fakes of the direct transfer's rig for the chain and the wallet, and a facilitator
// page that answers over the channel with whatever a test makes it say. Everything it answers goes through the same adapter the browser uses.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { checkQuotedLeg } from '../../../../payments/check-quote.js'
import { ethereumAsset } from '../../../../payments/assets.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import type { LegRequest } from '../../../../payments/types.js'
import { TRANSFER_TOPIC } from '../../../../packages/coin-lib/eth/eth-token-calls.js'
import { readSignedTransaction } from '../../../../packages/coin-lib/eth/eth-signed.js'
import { encodeApprove } from '../../../../packages/coin-lib/eth/thorchain-calls.js'
import { PINNED_TOKENS } from '../../../../packages/coin-lib/eth/tokens.js'
import { createChannelFacilitator, createChannelMemory, legKey, stepsKey } from '../../facilitator-channel.js'
import type { ChannelCall } from '../../facilitator-channel.js'
import { createPrices } from '../../network-cost.js'
import { createChannelExecutor } from '../facilitator-channel.js'
import type { ChannelExecutorDeps } from '../facilitator-channel.js'
import { confirmedLeg } from '../executor.js'
import type { ConfirmedLeg, LegExecutor, Payer } from '../executor.js'
import { btcWorld, ethWorld, NOW, PAYEE, PAYER, receiptOf } from './rig.js'
import { rigSign, rigSource } from './rig-signer.js'
import { rigMoney } from './rig-money.js'
import { sendOver } from './send-over.js'
import type { RigPorts as PaymentPorts } from './rig-nodes.js'

export const CONTRACT = '0x5555555555555555555555555555555555555555'
export const ATTACKER = '0x6666666666666666666666666666666666666666'
export const ORIGIN = 'https://testswap.eth'
const token = (symbol: string): string => PINNED_TOKENS.find((entry) => entry.chainId === 1 && entry.symbol === symbol)?.contract ?? ''
export const [USDC, DAI] = [token('USDC'), token('DAI')]
export const OUTPUT = 1_500_000_000n
export const ETH_INPUT = 500_000_000_000_000_000n
export const DAI_INPUT = 1_501n * 10n ** 18n

export const ROW: IntegrationEntry = {
  id: `${ORIGIN}#testswap`,
  principal: 'integration:https://testswap.eth#testswap',
  type: 'payment',
  key: 'payment',
  origin: ORIGIN,
  builtIn: false,
  name: 'Test Swap',
  scope: 'browser',
  state: 'on',
  order: 1,
  installedAt: 0,
  declaration: { id: 'testswap', name: 'Test Swap', type: 'payment', legs: ['swap:ETH>USDC', 'swap:DAI>USDC'] }
}

export const word = (value: string): string => `0x${value.replace(/^0x/, '').toLowerCase().padStart(64, '0')}`
export const PAYOUT = `0x${'ab'.repeat(32)}`

/** An event of `emitter` that names the deposit a payout is for, as a contract that pays by order writes one. */
export const paidFor = (deposit: string, emitter = CONTRACT) => ({ address: emitter, topics: [word('0x70616964'), deposit], data: new Uint8Array() })

/** A receipt in which `token` moves to `to` for `amount`, sent by `sender`, mined in `block`; with `deposit`, an event of the quoted contract names the deposit it is for. */
export const paying = (txid: string, amount: bigint, block = 100, to = PAYEE, token = USDC, sender = CONTRACT, deposit?: string) => ({
  receipt: {
    transactionHash: txid,
    status: 1,
    blockNumber: block,
    logs: [
      { address: token, topics: [TRANSFER_TOPIC, word(sender), word(to)], data: hexToBytes(amount.toString(16).padStart(64, '0')) },
      ...(deposit === undefined ? [] : [paidFor(deposit)])
    ]
  },
  verified: true
})

export const wireAsset = (symbol: string): { standard: string, asset: string } => ({ standard: 'ETH_0_1', asset: symbol })

/** What the facilitator's page answers to a quote of one pair. */
export function quoteFor (from: 'ETH' | 'DAI', over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    from: wireAsset(from),
    to: wireAsset('USDC'),
    mechanism: 'swap',
    input: (from === 'ETH' ? ETH_INPUT : DAI_INPUT).toString(),
    output: OUTPUT.toString(),
    fee: { asset: wireAsset('USDC'), amount: '900000' },
    expiresAt: NOW + 120_000,
    duration: { expected: 120, worst: 900 },
    custody: 'custodial',
    whoCanStop: ['provider'],
    ifItFails: 'Your payment is sent back to the refund address.',
    target: CONTRACT,
    contracts: from === 'ETH' ? [CONTRACT] : [DAI, CONTRACT],
    steps: from === 'ETH' ? 1 : 2,
    ...over
  }
}

const sign = (to: string, value: bigint, data: string): Record<string, unknown> => ({ kind: 'sign', standard: 'ETH_0_1', request: { chainId: 1, to, value: value.toString(), data } })

/** What the page answers to `prepare`: the leg as quoted, and the transactions it needs. */
export function preparedFor (from: 'ETH' | 'DAI', over: Record<string, unknown> = {}): Record<string, unknown> {
  const input = from === 'ETH' ? ETH_INPUT : DAI_INPUT
  const steps = from === 'ETH'
    ? [sign(CONTRACT, input, '0xaabbcc'), { kind: 'wait' }]
    : [sign(DAI, 0n, `0x${bytesToHex(encodeApprove(CONTRACT, input))}`), sign(CONTRACT, 0n, '0xaabbcc'), { kind: 'wait' }]
  return { input: input.toString(), output: OUTPUT.toString(), fee: { asset: wireAsset('USDC'), amount: '900000' }, target: CONTRACT, steps, ...over }
}

export interface ChannelWorld {
  now: number
  /** The pair the page quotes now; `none` makes it answer nothing. */
  from: 'ETH' | 'DAI'
  quote: (request: Record<string, unknown>) => unknown
  prepare: (leg: Record<string, unknown>, details: Record<string, unknown>) => unknown
  status: (transaction: string) => unknown
  check: (destination: string) => unknown
  next: () => unknown
  /** Whether a send is mined at once with a plain receipt of status 1. */
  mine: boolean
  /** Transaction ids whose receipt says the transaction failed. */
  failing: Set<string>
  calls: Array<{ readonly fn: string, readonly args: readonly unknown[] }>
  strikes: string[]
}

export function channelRig (settings = { receiptsProvable: true }) {
  const eth = ethWorld()
  eth.world.token = 10n ** 30n
  const world: ChannelWorld = {
    now: NOW,
    from: 'ETH',
    quote: () => [quoteFor(world.from)],
    prepare: () => preparedFor(world.from),
    status: () => ({ state: 'waiting' }),
    check: () => ({}),
    next: () => ({}),
    mine: true,
    failing: new Set(),
    calls: [],
    strikes: []
  }
  const send = eth.port.send
  eth.port.send = async (raw, signal) => {
    const id = await send(raw, signal)
    const read = readSignedTransaction(raw)
    if (read !== null && world.mine) {
      eth.world.count = Math.max(eth.world.count, read.nonce + 1)
      if (!eth.world.receipts.has(read.txid)) eth.world.receipts.set(read.txid, { receipt: receiptOf(read.txid, world.failing.has(read.txid) ? 0 : 1), verified: true })
    }
    return id
  }
  const bitcoin = btcWorld()
  const ports: PaymentPorts = { eth: eth.port, btc: bitcoin.port, sign: { ethereum: eth.sign.ethereum, ...bitcoin.sign } }
  const memory = createChannelMemory(() => world.now)
  const call: ChannelCall = async (fn, args) => {
    world.calls.push({ fn, args })
    const [first, second] = args as [Record<string, unknown>, Record<string, unknown>]
    // A list of legs stands for the answer `{ legs }`; anything else is what the page answered.
    if (fn === 'quote') { const answered = world.quote(first); return Array.isArray(answered) ? { legs: answered } : answered }
    if (fn === 'check') return world.check(args[1] as string)
    if (fn === 'next') return world.next()
    if (fn === 'prepare') return world.prepare(first, second)
    return world.status(args[0] as string)
  }
  let row: IntegrationEntry | undefined = ROW
  const facilitator: Facilitator = createChannelFacilitator({ entry: () => row, call, memory, now: () => world.now, strike: (reason) => { world.strikes.push(reason) }, price: createPrices(rigMoney(() => ports), 15_000)(PAYER.origin) })
  const origins: string[] = []
  const deps = (over: Partial<ChannelExecutorDeps> = {}): ChannelExecutorDeps => ({
    now: () => world.now,
    monotonic: () => world.now,
    receiptsProvable: () => settings.receiptsProvable,
    portsFor: (origin) => { origins.push(origin); return ports },
    send: sendOver(() => ports),
    source: rigSource(() => ports),
    sign: rigSign(() => ports.sign),
    money: rigMoney(() => ports, (_code, _fn, payer) => { origins.push(payer) }),
    sleep: async (ms) => { world.now += ms },
    stepsOf: (id, leg, destination) => memory.steps(stepsKey(legKey(id, leg), destination)),
    statusOf: async (_id, _origin, transaction) => await call('status', [transaction], undefined),
    ...over
  })
  const request = (from: 'ETH' | 'DAI' = world.from): LegRequest => ({ from: ethereumAsset('mainnet', from), to: ethereumAsset('mainnet', 'USDC'), amount: OUTPUT })
  return {
    eth, btc: bitcoin, world, ports, memory, origins, facilitator, settings, call, signal: new AbortController().signal,
    setRow: (next: IntegrationEntry | undefined) => { row = next },
    executor: (over: Partial<ChannelExecutorDeps> = {}): LegExecutor => createChannelExecutor(deps(over), ROW.id),
    request,
    /** Quotes, checks as the planner does, and prepares with the destination: the leg the person confirmed. */
    async confirm (destination = PAYEE, payer: Payer = PAYER, asked: LegRequest = request()): Promise<ConfirmedLeg> {
      const [quoted] = await facilitator.quote(asked)
      const checked = checkQuotedLeg(quoted, asked, facilitator, world.now, { maxQuoteLifetimeMs: 300_000 })
      if (!('leg' in checked)) throw new Error(`the quote was dropped: ${checked.drop}`)
      const prepared = await facilitator.prepare(checked.leg, { destination })
      return confirmedLeg({ leg: checked.leg, prepared, destination, payer })
    }
  }
}

export type ChannelRig = ReturnType<typeof channelRig>
