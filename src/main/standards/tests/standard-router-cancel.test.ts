import { describe, expect, it } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson, streamModuleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const AGENT = 'integration:https://agent.example#helper'
const OTHER = 'https://bisq.eth'
const never = new AbortController().signal

/** A provider that holds every call it is given until it is told it is no longer wanted. */
function holding (): CodeProvider & { readonly contexts: ProviderContext[] } {
  const contexts: ProviderContext[] = []
  return {
    id: 'holding',
    name: 'holding',
    where: 'this computer',
    codes: [NET],
    contexts,
    async call (_code, _fn, _args, ctx) {
      contexts.push(ctx)
      return await new Promise<never>(() => {})
    }
  }
}

function build (provider: CodeProvider, module: unknown = moduleJson()): ReturnType<typeof createStandardRouter> {
  return createStandardRouter({ registry: createStandardRegistry([module as StandardModule]).asView(), providers: { providersFor: () => [provider], coreFor: () => [] }, now: Date.now })
}

const callOf = (caller: string) => ({ ...topLevel(caller, Date.now(), 10_000), code: NET, fn: 'getBlockHeight', args: [] as readonly unknown[] })
const watchOf = (caller: string) => ({ ...topLevel(caller, Date.now(), 10_000), code: NET, fn: 'watchBlocks', args: [5] as readonly unknown[] })
const flush = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('ending the calls a principal has in flight', () => {
  it('answers each of its calls closed, tells the providers working on them, and says how many it ended', async () => {
    const only = holding()
    const router = build(only)
    const first = router.call(callOf(AGENT), never)
    const second = router.call(callOf(AGENT), never)
    await flush()
    expect(only.contexts).toHaveLength(2)

    expect(router.cancelCallsOf(AGENT)).toBe(2)
    expect(await codeOf(first)).toBe('closed')
    expect(await codeOf(second)).toBe('closed')
    expect(only.contexts.every((ctx) => ctx.signal.aborted)).toBe(true)
  })

  it('leaves the calls of every other principal alone, and a call made afterwards', async () => {
    const only = holding()
    const router = build(only)
    const other = router.call(callOf(OTHER), never)
    const agent = router.call(callOf(AGENT), never)
    await flush()

    expect(router.cancelCallsOf(AGENT)).toBe(1)
    expect(await codeOf(agent)).toBe('closed')
    expect(only.contexts[0]?.signal.aborted).toBe(false)

    const later = router.call(callOf(AGENT), new AbortController().signal)
    await flush()
    expect(only.contexts[2]?.signal.aborted).toBe(false)
    expect(router.cancelCallsOf(AGENT)).toBe(1)
    expect(await codeOf(later)).toBe('closed')
    expect(router.cancelCallsOf(OTHER)).toBe(1)
    expect(await codeOf(other)).toBe('closed')
  })

  it('counts nothing for a principal with no call in flight, and not a call that has answered', async () => {
    const answering: CodeProvider = { id: 'answering', name: 'answering', where: 'this computer', codes: [NET], async call () { return 3 } }
    const router = build(answering)
    expect(router.cancelCallsOf(AGENT)).toBe(0)
    await router.call(callOf(AGENT), never)
    expect(router.cancelCallsOf(AGENT)).toBe(0)
  })

  it('does not count a call whose asker had already left, once it is over', async () => {
    const only = holding()
    const router = build(only)
    const asker = new AbortController()
    const call = router.call(callOf(AGENT), asker.signal)
    await flush()
    asker.abort()
    expect(await codeOf(call)).toBe('closed')
    expect(router.cancelCallsOf(AGENT)).toBe(0)
  })

  it('ends a stream that is open, so the next item it was waiting for reads closed', async () => {
    const items = (async function * () { yield 6; await new Promise<never>(() => {}) })()
    const streaming: CodeProvider = { id: 'streaming', name: 'streaming', where: 'this computer', codes: [NET], async call () { return items as never } }
    const router = build(streaming, streamModuleJson())
    const stream = await router.stream(watchOf(AGENT), never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    const waiting = stream.next()
    const outcome = codeOf(waiting)
    await flush()

    expect(router.cancelCallsOf(AGENT)).toBe(1)
    expect(await outcome).toBe('closed')
    expect(router.cancelCallsOf(AGENT)).toBe(0)
  })

  it('stops counting a stream once it has ended on its own', async () => {
    const streaming: CodeProvider = { id: 'streaming', name: 'streaming', where: 'this computer', codes: [NET], async call () { return (async function * () { yield 6; return { sent: 1 } })() as never } }
    const router = build(streaming, streamModuleJson())
    const stream = await router.stream(watchOf(AGENT), never)
    expect(await stream.next()).toEqual({ done: false, value: 6 })
    expect(await stream.next()).toEqual({ done: true, value: { sent: 1 } })
    await flush()
    expect(router.cancelCallsOf(AGENT)).toBe(0)
  })
})
