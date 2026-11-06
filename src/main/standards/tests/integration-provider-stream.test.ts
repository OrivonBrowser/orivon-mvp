import { describe, expect, it } from 'vitest'
import { integrationPrincipal, type Principal } from '../../../broker/policy/principal.js'
import type { OrivonErrorCode } from '../../../contracts/index.js'
import type { ToIntegration } from '../../../integrations/host-protocol.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { streamModuleJson } from '../../../standards/tests/module-fixture.js'
import type { IntegrationChannel } from '../../integration-host/channel.js'
import { createInboundStream, type InboundStream } from '../../integration-host/channel-streams.js'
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

/** The stream the host's channel hands the router, with its reads answered by `steps`, one for each `pull`, and what the channel sent the host. */
function hostStream (steps: ReadonlyArray<{ readonly done: boolean, readonly value: unknown } | { readonly code: OrivonErrorCode }>) {
  const sent: ToIntegration[] = []
  let pulls = 0
  const inbound: InboundStream = createInboundStream({
    id: 1,
    send: (message) => {
      sent.push(message)
      if (message.type !== 'pull') return true
      const step = steps[pulls++]
      if (step !== undefined) queueMicrotask(() => { inbound.step('code' in step ? { type: 'step', id: 1, ok: false, code: step.code } : { type: 'step', id: 1, ok: true, ...step }) })
      return true
    },
    release: () => {},
    strike: () => {}
  })
  return { stream: inbound.stream, sent }
}

/** A router asking an integration provider first and a spare second; `asked` counts the calls the spare was handed. */
function walk (answer: unknown, module: Record<string, any> = streamModuleJson()) {
  const view = createStandardRegistry([module as StandardModule]).asView()
  const strikes: string[] = []
  const asked = { spare: 0 }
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
  const spare: CodeProvider = { id: 'spare', name: 'spare', where: 'here', codes: [NET], call: async () => { asked.spare += 1; return (async function * () { yield 1; return { sent: 1 } })() } }
  router = createStandardRouter({ registry: view, providers: { providersFor: () => [provider, spare], coreFor: () => [] }, now: Date.now })
  return { router, strikes, asked }
}

const writing = (): Record<string, any> => {
  const module = streamModuleJson()
  module.functions.watchBlocks.group = 'broadcast'
  return module
}

const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

const tick = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 0)) }

const HONEST_CODES: OrivonErrorCode[] = ['invalid', 'timeout', 'limit', 'denied', 'closed', 'unavailable']

describe('an integration\'s stream that fails, as the router reads it', () => {
  it.each(HONEST_CODES)('walks on to the next provider when the integration fails %s before its first item', async (code) => {
    const { router, asked, strikes } = walk(hostStream([{ code }]).stream)
    const stream = await router.forBroker.stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 1 })
    expect(asked.spare).toBe(1)
    expect(strikes, 'an honest failure is no strike').toEqual([])
  })

  it('walks on when the integration\'s stream throws something that is no OrivonError, or cannot be started', async () => {
    const thrown = walk((async function * () { throw new Error('boom') })())
    expect(await (await thrown.router.forBroker.stream(watch, never)).next()).toEqual({ done: false, value: 1 })
    const unstartable = walk({ [Symbol.asyncIterator]: () => { throw Object.assign(new Error('refused'), { code: 'invalid' }) } })
    expect(await (await unstartable.router.forBroker.stream(watch, never)).next()).toEqual({ done: false, value: 1 })
    const unreadable = walk({ [Symbol.asyncIterator]: () => ({ next: () => { throw Object.assign(new Error('refused'), { code: 'limit' }) } }) })
    expect(await (await unreadable.router.forBroker.stream(watch, never)).next()).toEqual({ done: false, value: 1 })
    expect(thrown.asked.spare + unstartable.asked.spare + unreadable.asked.spare).toBe(3)
  })

  it.each(HONEST_CODES)('ends the walk with timeout when a function that writes fails %s before its first item, and asks no later provider', async (code) => {
    const { router, asked } = walk(hostStream([{ code }]).stream, writing())
    expect(await codeOf(router.forBroker.stream(watch, never))).toBe('timeout')
    expect(asked.spare).toBe(0)
  })

  it.each(HONEST_CODES)('tells the asker unavailable when the integration fails %s after an item, and asks no later provider', async (code) => {
    const { router, asked } = walk(hostStream([{ done: false, value: 6 }, { code }]).stream)
    const stream = await router.forBroker.stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect(await codeOf(stream.next())).toBe('unavailable')
    expect(asked.spare).toBe(0)
  })

  it.each(HONEST_CODES)('tells the asker timeout when a function that writes fails %s after an item', async (code) => {
    const { router } = walk(hostStream([{ done: false, value: 6 }, { code }]).stream, writing())
    const stream = await router.forBroker.stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect(await codeOf(stream.next())).toBe('timeout')
  })

  it('tells the integration when the asker cancels, in a read that waits and between reads', async () => {
    const waiting = hostStream([{ done: false, value: 6 }])
    const { router } = walk(waiting.stream)
    const stream = await router.forBroker.stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    const read = stream.next()
    await tick()
    expect(waiting.sent.filter((message) => message.type === 'pull')).toHaveLength(2)
    stream.cancel()
    expect(await read).toEqual({ done: true, value: undefined })
    expect(waiting.sent.filter((message) => message.type === 'cancel')).toEqual([{ type: 'cancel', id: 1 }])

    const between = hostStream([{ done: false, value: 6 }])
    const second = await walk(between.stream).router.forBroker.stream(watch, never)
    expect(await second.next()).toEqual({ done: false, value: 6 })
    second.cancel()
    await Promise.resolve()
    expect(between.sent.filter((message) => message.type === 'cancel')).toEqual([{ type: 'cancel', id: 1 }])
  })

  it('still ends the stream denied when the asker\'s grant is taken back while a read waits', async () => {
    const held = hostStream([{ done: false, value: 6 }])
    const { router } = walk(held.stream)
    const revoked = new AbortController()
    const stream = await router.forBroker.stream(watch, revoked.signal)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    const read = stream.next()
    await tick()
    revoked.abort(Object.assign(new Error('taken back'), { code: 'denied' }))
    expect(await codeOf(read)).toBe('denied')
    expect(held.sent.filter((message) => message.type === 'cancel')).toEqual([{ type: 'cancel', id: 1 }])
  })

  it('passes an item and the final value through as the integration sent them', async () => {
    const { router, strikes } = walk(hostStream([{ done: false, value: 6 }, { done: true, value: { sent: 1 } }]).stream)
    const stream = await router.forBroker.stream(watch, never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect(await stream.next()).toEqual({ done: true, value: { sent: 1 } })
    expect(strikes).toEqual([])
  })
})
