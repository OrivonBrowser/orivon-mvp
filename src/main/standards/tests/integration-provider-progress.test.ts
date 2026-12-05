import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson } from '../../../standards/tests/module-fixture.js'
import { nested } from '../../../standards/call-context.js'
import type { InboundCall, IntegrationChannel } from '../../integration-host/channel.js'
import { callsOf, NET, NODE, rig, SITE } from '../../integration-host/tests/channel-fakes.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { createStandardRouter } from '../standard-router.js'
import type { ProviderContext, StandardRouter } from '../standard-router.js'

beforeEach(() => { vi.useFakeTimers({ now: 1_000_000 }) })
afterEach(() => { vi.useRealTimers() })

const settle = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

function setup () {
  const page = rig()
  const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
  let router: StandardRouter | undefined
  const provider = createIntegrationProvider({
    principal: NODE, name: 'Fixture node', where: 'a hidden page', codes: [NET],
    channelFor: async () => page.channel,
    partiesOf: (context: ProviderContext) => router?.partiesOf(context),
    registry: view,
    strike: () => {}
  })
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
  return { router, page }
}

describe('the lines of an installed integration for the load a call serves', () => {
  it('reach the sink of the internal call the integration answers, and the document is told nothing of the load', async () => {
    const { router, page } = setup()
    const lines: Array<[string, number | undefined]> = []
    const asked = router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', progress: (detail, fraction) => { lines.push([detail, fraction]) } })
    await settle()
    const sent = callsOf(page.sent)
    expect(sent).toHaveLength(1)
    expect(sent[0]).not.toHaveProperty('progress')
    expect(JSON.stringify(page.sent)).not.toContain('bisq.eth')
    expect(JSON.stringify(page.sent)).not.toContain('load of')
    page.channel.receive({ type: 'progress', id: sent[0]?.id, detail: '3 of 5 chunks', fraction: 0.6 })
    page.channel.receive({ type: 'reply', id: sent[0]?.id, ok: true, value: 812 })
    await expect(asked).resolves.toBe(812)
    expect(lines).toEqual([['3 of 5 chunks', 0.6]])
  })

  it('go nowhere when a page made the call: the document sends the same lines and they are dropped', async () => {
    const { router, page } = setup()
    const asked = router.forBroker.call({ caller: SITE, depth: 1, deadlineAt: Date.now() + 10_000, code: NET, fn: 'getBlockHeight', args: [] }, new AbortController().signal)
    await settle()
    const sent = callsOf(page.sent)
    expect(sent[0]).not.toHaveProperty('progress')
    page.channel.receive({ type: 'progress', id: sent[0]?.id, detail: 'nobody is looking' })
    page.channel.receive({ type: 'reply', id: sent[0]?.id, ok: true, value: 1 })
    await expect(asked).resolves.toBe(1)
  })
})

describe('the chain\'s step in the calls an integration makes inside the call it answers', () => {
  it('is carried as the chain\'s sink, and a call made inside is handed it under the integration\'s own name, with no fraction', async () => {
    const calls: InboundCall[] = []
    const channel: IntegrationChannel = { call: async (call) => { calls.push(call); return 7 }, receive: () => {}, close: () => {}, forget: () => true, provided: () => [NET], leftOut: async () => new Set() }
    const view = createStandardRegistry([moduleJson() as StandardModule]).asView()
    let router: StandardRouter | undefined
    const provider = createIntegrationProvider({ principal: NODE, name: 'Fixture node', where: 'a hidden page', codes: [NET], channelFor: async () => channel, partiesOf: (context) => router?.partiesOf(context), registry: view, strike: () => {} })
    router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider], coreFor: () => [] }, now: () => Date.now() })
    const lines: Array<[string, number | undefined]> = []
    const sink = (detail: string, fraction?: number): void => { lines.push([detail, fraction]) }
    await router.callInternal('internal:verifier', NET, 'getBlockHeight', [], { onBehalfOf: 'load of bisq.eth', progress: sink })
    const outer = calls[0] as InboundCall
    expect(outer.progress).toBe(sink)
    expect(outer.serves.lines).toBe(sink)
    const inside = nested(outer.serves, NODE, Date.now())
    if (!inside.ok) throw new Error('the call cannot be nested')
    await router.forBroker.call({ ...inside.context, code: NET, fn: 'getBlockHeight', args: [] }, new AbortController().signal)
    const deeper = calls[1] as InboundCall
    deeper.progress?.('3 of 5 chunks', 0.6)
    expect(lines).toEqual([['Fixture node: 3 of 5 chunks', undefined]])
    expect(deeper.serves.lines).toBe(sink)
  })
})
