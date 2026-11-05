import { describe, expect, it } from 'vitest'
import { integrationPrincipal, type Principal } from '../../../broker/policy/principal.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const NODE = integrationPrincipal('https://node.example', 'node') as Principal
const never = new AbortController().signal

/** An integration provider whose channel answers every call with `answer`, first in the order, and a plain provider after it. */
function rig (answer: unknown) {
  const view = createStandardRegistry([streamModuleJson() as StandardModule]).asView()
  const strikes: string[] = []
  let router: ReturnType<typeof createStandardRouter> | undefined
  const provider = createIntegrationProvider({
    principal: NODE,
    name: 'Fixture node',
    where: 'a hidden page',
    codes: [NET],
    channelFor: async () => ({ call: async () => answer }) as unknown as IntegrationChannel,
    partiesOf: (context) => router?.partiesOf(context),
    registry: view,
    strike: (_principal, reason) => { strikes.push(reason) }
  })
  const spare: CodeProvider = { id: 'spare', name: 'spare', where: 'here', codes: [NET], call: async () => (async function * () { yield 1; return { sent: 1 } })() }
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider, spare], coreFor: () => [] }, now: Date.now })
  return { router, strikes }
}

const watch = { caller: 'https://bisq.eth', depth: 1, deadlineAt: Date.now() + 10_000, code: NET, fn: 'watchBlocks', args: [5] }

describe('the provider of an integration, for a function that streams', () => {
  it('hands the router the stream its channel gave, which the router then reads and checks', async () => {
    const { router, strikes } = rig((async function * () { yield 6; yield 7; return { sent: 2 } })())
    const stream = await router.forBroker.stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect(await stream.next()).toEqual({ done: false, value: 7 })
    expect(await stream.next()).toEqual({ done: true, value: { sent: 2 } })
    expect(strikes).toEqual([])
  })

  it('counts a plain answer as a strike and lets the router walk on to the next provider', async () => {
    const { router, strikes } = rig({ sent: 0 })
    const stream = await router.forBroker.stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 1 })
    expect(strikes).toHaveLength(1)
  })
})
