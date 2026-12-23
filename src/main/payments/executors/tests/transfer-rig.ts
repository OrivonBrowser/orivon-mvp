// The executor of an installed facilitator over the direct transfer's fakes, for the plain transfers it sends: what it asks the service is counted, since a transfer asks nothing.
import { createChannelExecutor } from '../facilitator-channel.js'
import type { ChannelExecutorDeps } from '../facilitator-channel.js'
import type { LegExecutor } from '../executor.js'
import type { Rig } from './rig.js'
import { rigSign, rigSource } from './rig-signer.js'
import { rigMoney } from './rig-money.js'
import { sendOver } from './send-over.js'

export function transferExecutor (r: Rig, facilitator: string, asked: string[] = [], over: Partial<ChannelExecutorDeps> = {}): LegExecutor {
  return createChannelExecutor({
    now: () => r.clock.now,
    monotonic: () => r.clock.now - r.clock.skew,
    receiptsProvable: () => r.settings.receiptsProvable,
    testNetworks: () => r.settings.testNetworks,
    portsFor: () => ({ eth: r.eth.port, btc: r.btc.port, sign: { ...r.eth.sign, ...r.btc.sign } }),
    send: sendOver(() => ({ eth: r.eth.port, btc: r.btc.port })),
    source: rigSource(() => ({ eth: r.eth.port, btc: r.btc.port })),
    sign: rigSign(() => ({ ...r.eth.sign, ...r.btc.sign })),
    money: rigMoney(() => ({ eth: r.eth.port, btc: r.btc.port })),
    stepsOf: () => undefined,
    // A service that says a transfer was paid, or lost, whatever the chain shows.
    statusOf: async (_facilitator, _origin, transaction) => { asked.push(transaction); return { state: 'returned' } },
    ...over
  }, facilitator)
}
