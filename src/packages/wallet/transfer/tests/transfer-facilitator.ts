// The wallet's `transfer` payment integration as the browser's payments use it: the real channel facilitator over the real script, its one read answered by the test. No Worker
// and no grant: what is under test is what the browser does with the integration's answers.
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import { createChannelFacilitators } from '../../../../main/payments/channel-facilitators.js'
import type { ChannelFacilitatorsDeps } from '../../../../main/payments/channel-facilitators.js'
import { createChannelExecutor } from '../../../../main/payments/executors/facilitator-channel.js'
import type { ChannelExecutorDeps } from '../../../../main/payments/executors/facilitator-channel.js'
import type { LegExecutor } from '../../../../main/payments/executors/executor.js'
import type { RigPorts } from '../../../../main/payments/executors/tests/rig-nodes.js'
import { rigMoney } from '../../../../main/payments/executors/tests/rig-money.js'
import { rigSign, rigSource } from '../../../../main/payments/executors/tests/rig-signer.js'
import { sendOver } from '../../../../main/payments/executors/tests/send-over.js'
import type { Facilitator } from '../../../../payments/facilitator.js'
import type { EthFees } from '../../../../payments/fees.js'
import type { PayeeJudge } from '../../../../payments/types.js'
import { PAYEES } from '../../../../main/payments/tests/payees.js'
import { TRANSFER_DECLARATION } from '../declaration.js'
import { createTransferRow } from '../transfer-row.js'

export const TRANSFER_ORIGIN = 'https://wallet.orivon.eth'
export const TRANSFER_ID = `${TRANSFER_ORIGIN}#transfer`
const PRINCIPAL = `integration:${TRANSFER_ID}`

export const TRANSFER_ENTRY_ROW = { id: TRANSFER_ID, type: 'payment', key: 'payment', origin: TRANSFER_ORIGIN, principal: PRINCIPAL, state: 'on', builtIn: false, name: 'Orivon direct transfer', scope: 'browser', order: 0, installedAt: 0, declaration: TRANSFER_DECLARATION } as unknown as IntegrationEntry

export interface TransferReads {
  readonly now: () => number
  readonly testNetworks: () => boolean
  readonly receiptsProvable: () => boolean
  readonly ethereumChain: () => Promise<number | null>
  readonly ethereumFees: () => Promise<EthFees | null>
  readonly bitcoinFeeRate: () => Promise<number | null>
  /** Who says whether a payee can be paid; the wallet package's own Cryptos when left out. */
  readonly payee?: PayeeJudge
}

export function transferFacilitator (reads: TransferReads, origin = 'https://shop.eth'): Facilitator {
  const row = createTransferRow(reads.now)
  const context = { use: async () => ({ chainId: async () => await reads.ethereumChain() }) } as unknown as IntegrationCallContext
  const callInternal = (async (_who: unknown, _code: unknown, fn: string, args: readonly unknown[]) => await (row[fn] as (...given: unknown[]) => Promise<unknown>)(context, ...args)) as unknown as NonNullable<ReturnType<ChannelFacilitatorsDeps['callInternal']>>
  const made = createChannelFacilitators({
    entries: () => [TRANSFER_ENTRY_ROW],
    callInternal: () => callInternal,
    strike: (_principal, reason) => { throw new Error(`the transfer integration was struck: ${reason}`) },
    now: reads.now,
    receiptsProvable: reads.receiptsProvable,
    testNetworks: reads.testNetworks,
    ethereumFees: async () => await reads.ethereumFees(),
    bitcoinFeeRate: async () => await reads.bitcoinFeeRate(),
    payee: () => reads.payee ?? PAYEES
  }).create(TRANSFER_ENTRY_ROW, origin)
  if (made === undefined) throw new Error('the transfer integration offers nothing')
  return made
}

/** The executor that runs this integration's legs, the one a plain transfer goes through. A transfer is followed on the chain alone: the integration is asked nothing. */
export function directExecutor (deps: Omit<ChannelExecutorDeps, 'portsFor' | 'stepsOf' | 'statusOf' | 'send' | 'money' | 'source' | 'sign'> & { readonly portsFor: (origin: string) => RigPorts } & Partial<Pick<ChannelExecutorDeps, 'send' | 'money' | 'source' | 'sign'>>): LegExecutor {
  return createChannelExecutor({ send: sendOver(deps.portsFor), money: rigMoney(deps.portsFor), source: rigSource(deps.portsFor), sign: rigSign((origin) => deps.portsFor(origin).sign), ...deps, stepsOf: () => undefined, statusOf: async () => { throw new Error('a transfer asks its integration nothing') } }, TRANSFER_ID)
}
