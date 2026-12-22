// Several transactions the person confirms once, a site's series and a storage plan. `prepare` turns what the site asked into one `signTransaction` operation for each step, which the
// browser places among the transactions of the address and prepares again, each with its nonce, and `checks`, one text for each step: the step's conditions and the data contract it
// creates, which the browser keeps with the series and hands back to `read`. A plan is refused here unless it is storage alone, read from the bytes its transactions will have, so a
// plan that carries a transfer or an unknown call asks the person nothing. Each operation also names what the sheet says of its step in the site's words (`label`, the series'
// `title` on the first) and whether the gas limit is the wallet's estimate (`estimated`); none of it changes what is signed.
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { serializeTransaction } from 'viem'
import type { PlainValue, SigningSource } from '../../../wallet/crypto.js'
import { MAX_GAS } from '../../../wallet/eth/eth-code.js'
import type { EthNetCall } from '../../../wallet/eth/eth-code.js'
import { gasLimitOfBlock, gasWithMargin } from '../../../wallet/eth/gas-margin.js'
import { readEthPlan } from '../../../wallet/eth/plan-reading.js'
import { encodePlain } from '../../../wallet/plain-wire.js'
import { ethPayload } from '../../../wallet/sign-payloads/eth.js'
import { planAskOf, seriesAskOf } from './asks.js'
import type { Condition, PlanAsk, SeriesStep } from './asks.js'
import { chainOf, limited, Refusal } from './crypto.js'

/** The longest text one operation or one step's checks carry: the standard's own bound. */
const MAX_TEXT = 262_144

export interface Many {
  readonly ok: true
  readonly kind: 'many'
  readonly many: readonly string[]
  readonly checks: readonly string[]
  readonly asks: string
  readonly confirm: string
}

const refuse = (reason: 'bad-arguments' | 'failed' | 'unavailable', words?: string): never => { throw new Refusal(reason, words) }
const textOf = (value: PlainValue): string => encodePlain(value, MAX_TEXT) ?? refuse('bad-arguments', 'a transaction of the series is too large to carry')

function operationText (transaction: Record<string, PlainValue>, shown: Record<string, PlainValue> = {}): string {
  return textOf({ name: 'signTransaction', args: [transaction], ...shown })
}

const stepText = (conditions: readonly Condition[], pointer: string | null): string =>
  textOf({ conditions: conditions.map(({ to, data, result }) => ({ to, data, result })), pointer })

/** The gas limit of a step the site gave none for, or null when the node gave no estimate: the node's estimate with the margin a single transaction has (`gas-margin.ts`). */
async function estimateOf (net: EthNetCall, from: string, step: SeriesStep, blockLimit: number | undefined): Promise<number | null> {
  const estimate = await net('estimateGas', [{ from, to: step.to, ...(step.value === 0n ? {} : { value: `0x${step.value.toString(16)}` }), ...(step.data.length === 0 ? {} : { data: step.data }) }]).catch((): null => null)
  return typeof estimate === 'number' && Number.isSafeInteger(estimate) && estimate > 0 && estimate <= MAX_GAS ? gasWithMargin(estimate, blockLimit) : null
}

/** `sendSeries`: one confirmation that shows every step, built from the fields the site gave and nothing else. */
export async function prepareSeries (argument: unknown, from: SigningSource, net: EthNetCall): Promise<Many> {
  const ask = seriesAskOf(argument) ?? refuse('bad-arguments')
  // The chain, the latest block and one estimate for each step that needs one.
  const reads = limited(net, 2 + ask.steps.length)
  if (await chainOf(reads) !== BigInt(ask.chainId)) return refuse('bad-arguments', 'the series is for another network than the browser uses')
  // The block is read once, and only when a step has no gas of its own to estimate.
  const blockLimit = ask.steps.some((step) => step.gas === undefined) ? gasLimitOfBlock(await reads('getBlock', ['latest']).catch((): null => null)) : undefined
  const gases = await Promise.all(ask.steps.map(async (step) => step.gas ?? await estimateOf(reads, from.address, step, blockLimit)))
  const missing = gases.findIndex((gas) => gas === null)
  if (missing >= 0) return refuse('bad-arguments', `step ${String(missing + 1)} has no gas limit and the node could not estimate one`)
  const count = ask.steps.length
  return {
    ok: true,
    kind: 'many',
    many: ask.steps.map((step, at) => operationText({
      to: step.to,
      gas: gases[at] as number,
      chainId: ask.chainId,
      ...(step.valueText === undefined ? {} : { value: step.valueText }),
      ...(step.data.length === 0 ? {} : { data: step.data })
    }, {
      ...(step.label === undefined ? {} : { label: step.label }),
      ...(at === 0 && ask.title !== undefined ? { title: ask.title } : {}),
      ...(step.gas === undefined ? { estimated: true } : {})
    })),
    checks: ask.steps.map((step) => stepText(step.checks, null)),
    asks: count === 1 ? 'send 1 transaction' : `send ${String(count)} transactions, one after another`,
    confirm: 'Send all'
  }
}

/** The plan read from the transactions it will sign, at nonces in a row and with no fee: what the storage rule and the data contracts are read from. */
function readingOf (ask: PlanAsk, from: string): ReturnType<typeof readEthPlan> {
  return readEthPlan(ask.steps.map((step, at) => ethPayload('eth-transaction', hexToBytes(serializeTransaction({
    type: 'eip1559',
    chainId: ask.chainId,
    nonce: at,
    to: step.to as `0x${string}`,
    ...(step.data.length === 0 ? {} : { data: `0x${bytesToHex(step.data)}` as const }),
    gas: BigInt(step.gas),
    maxFeePerGas: 0n,
    maxPriorityFeePerGas: 0n,
    value: 0n
  }).slice(2)))), from)
}

/** `sendPlan`: one confirmation for transactions that store data and do nothing else. */
export async function preparePlan (argument: unknown, from: SigningSource, net: EthNetCall): Promise<Many> {
  const ask = planAskOf(argument) ?? refuse('bad-arguments')
  if (await chainOf(limited(net, 1)) !== BigInt(ask.chainId)) return refuse('bad-arguments', 'the plan is for another network than the browser uses')
  const reading = readingOf(ask, from.address)
  if (reading === null || !reading.storage) return refuse('bad-arguments', 'the plan is not storage alone')
  return {
    ok: true,
    kind: 'many',
    many: ask.steps.map((step) => operationText({ to: step.to, gas: step.gas, chainId: ask.chainId, ...(step.data.length === 0 ? {} : { data: step.data }) })),
    checks: ask.steps.map((_step, at) => stepText([], reading.pointers[at] ?? null)),
    asks: reading.verb,
    confirm: 'Sign and send'
  }
}
