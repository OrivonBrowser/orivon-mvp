// The browser's side of a payment through a facilitator's page, for a payment spec that runs a package's own swap: the browser's channel to the page,
// its executor of an installed facilitator's legs and its later step, wired as `main/payments/payments-subsystem.ts` wires them. The page's functions
// run in the spec's process, and the codes it uses are answered by the spec, so a spec says what the person's nodes and the service answer.
import type { IntegrationCallContext, IntegrationImplementation, PaymentIntegration } from '../../src/contracts/index.js'
import type { IntegrationEntry } from '../../src/integrations/registry-model.js'
import { createChannelFacilitators } from '../../src/main/payments/channel-facilitators.js'
import { createChannelExecutor } from '../../src/main/payments/executors/facilitator-channel.js'
import { createLaterStep } from '../../src/main/payments/executors/facilitator-step.js'
import { rigMoney } from '../../src/main/payments/executors/tests/rig-money.js'
import { rigSign, rigSource } from '../../src/main/payments/executors/tests/rig-signer.js'
import { sendOver } from '../../src/main/payments/executors/tests/send-over.js'
import type { LegExecutor, LegState } from '../../src/main/payments/executors/executor.js'
import type { PlaceLedger } from '../../src/main/payments/executors/place-ledger.js'
import type { RigPorts as PaymentPorts } from '../../src/main/payments/executors/tests/rig-nodes.js'
import { createTakeLegKey } from '../../src/main/payments/leg-key.js'
import type { Facilitator } from '../../src/payments/facilitator.js'

/** The functions of the codes a page uses, by code name. */
export type CodeAnswers = Readonly<Record<string, Readonly<Record<string, (...args: any[]) => Promise<unknown>>>>>

export interface PackageSwap {
  readonly origin: string
  readonly declarationId: string
  readonly declaration: PaymentIntegration
  readonly name: string
  readonly row: IntegrationImplementation
  readonly codes: CodeAnswers
  readonly ports: PaymentPorts
  /** The public key of the Bitcoin address `ports` pays from, which the Crypto builds with; left out for a swap that pays no Bitcoin. */
  readonly bitcoinKey?: Uint8Array
  /** Shared with every other executor that signs for the same address. */
  readonly nonces: PlaceLedger
}

export interface HostedSwap {
  /** The id its legs name: the row of the registry. */
  readonly id: string
  readonly facilitator: Facilitator
  readonly executor: LegExecutor
}

/** A code's handle as a page is given it: a call asked with `proof` answers the value with its proof, which the spec's devnet stands for. */
function handleOf (functions: CodeAnswers[string], proof: unknown): Record<string, unknown> {
  return Object.fromEntries(Object.entries(functions).map(([name, run]) => [name, async (...args: unknown[]) => {
    const value = await run(...args)
    return proof === undefined ? value : { value, proven: true }
  }]))
}

export function hostSwap (swap: PackageSwap): HostedSwap {
  const id = `${swap.origin}#${swap.declarationId}`
  const entry: IntegrationEntry = { id, type: 'payment', key: 'payment', builtIn: false, name: swap.name, origin: swap.origin, principal: swap.origin, scope: 'browser', state: 'on', order: 0, installedAt: 0, declaration: swap.declaration } as unknown as IntegrationEntry
  const context = {
    depth: 1,
    deadlineAt: Date.now() + 3_600_000,
    signal: new AbortController().signal,
    progress: () => {},
    prove: () => {},
    use: (async (code: string, options?: { proof?: string }) => swap.codes[code] === undefined ? null : handleOf(swap.codes[code], options?.proof)) as unknown as IntegrationCallContext['use']
  }
  const callInternal = async (_principal: unknown, _code: unknown, fn: string, args: readonly unknown[]): Promise<unknown> =>
    await (swap.row[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args)
  const channel = createChannelFacilitators({
    entries: () => [entry],
    callInternal: () => callInternal as never,
    strike: (_principal, reason) => { throw new Error(`struck: ${reason}`) },
    now: Date.now,
    receiptsProvable: () => true,
    ethereumFees: async () => await swap.ports.eth.fees(new AbortController().signal),
    bitcoinFeeRate: async () => await swap.ports.btc.feeRate(new AbortController().signal),
    takeLegKey: createTakeLegKey({ portsFor: () => swap.ports })
  })
  const facilitator = channel.create(entry, 'https://shop.eth')
  if (facilitator === undefined) throw new Error('the declaration offers no route')
  const made = createChannelExecutor({ now: Date.now, monotonic: () => performance.now(), receiptsProvable: () => true, portsFor: () => swap.ports, send: sendOver(() => swap.ports), money: rigMoney(() => swap.ports), source: rigSource(() => swap.ports, swap.bitcoinKey), sign: rigSign(() => swap.ports.sign), nonces: swap.nonces, stepsOf: channel.stepsOf, statusOf: channel.statusOf }, id)
  const executor: LegExecutor = {
    ...made,
    refund: createLaterStep({
      portsFor: () => swap.ports,
      send: sendOver(() => swap.ports),
      next: async (origin, transaction, keep, details, signal) => ({ kind: 'spend', standard: 'BTC_0_1', ...await channel.nextOf(id, origin, transaction, keep, details, signal) }),
      recheck: async (state, _payer, signal) => {
        const { step: _step, ...unsigned }: LegState = state
        const found = await made.advance(unsigned, signal)
        return found.phase === 'done' || found.phase === 'refunded' ? found : undefined
      }
    })
  }
  return { id, facilitator, executor }
}
