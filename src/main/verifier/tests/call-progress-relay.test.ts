import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CallProgressMessage, FromHost } from '../../../protocols/verifier-host/protocol.js'
import { createCodeCallAnswerer } from '../code-call-answerer.js'
import type { CodeCall } from '../code-call-answerer.js'
import { createGatherAnswerer } from '../gather-answerer.js'
import { isFromHost } from '../host-messages.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { createStandardRouter } from '../../standards/standard-router.js'
import type { CodeProvider, InternalCallOptions, ProviderContext } from '../../standards/standard-router.js'

const RESOLVER = 'integration:https://fixture.example#names'
const ROW = 'https://arweave.example#arw-source'
const PRINCIPAL = 'integration:https://arweave.example#arw-source'

const resolve = (change: Partial<CodeCall> = {}): CodeCall => ({ id: 1, code: 'NAMES_0_1', fn: 'resolve', args: ['bisq.fixturens'], deadlineMs: 20_000, onBehalfOf: 'load of bisq.fixturens', provider: 'r1', ...change })
const mountMessage = (change: Partial<Extract<FromHost, { type: 'gather-call' }>> = {}): Extract<FromHost, { type: 'gather-call' }> =>
  ({ type: 'gather-call', id: 7, row: ROW, onBehalfOf: 'load of bisq.eth', partition: 'space-a', deadlineMs: 1000, call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: 'space-a' }, ...change })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })
const settled = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

/** A router whose call stays open until `finish` and hands the test the sink it was given. */
function holdingRouter () {
  let options: InternalCallOptions | undefined
  let finish: (value: unknown) => void = () => {}
  const callInternal = vi.fn(async (_principal: string, _code: string, _fn: string, _args: readonly unknown[], given: InternalCallOptions) => {
    options = given
    return await new Promise<unknown>((resolveCall) => { finish = resolveCall })
  })
  return { router: { callInternal }, callInternal, sink: () => options?.progress, finish: (value: unknown) => { finish(value) } }
}

describe('the lines of an installed name resolver, sent to the host that asked for them', () => {
  function code () {
    const held = holdingRouter()
    const lines: CallProgressMessage[] = []
    const answerer = createCodeCallAnswerer({
      router: () => held.router as never,
      resolverOf: (handle) => handle === 'r1' ? { provider: RESOLVER, namespace: '.fixturens', code: 'NAMES_0_1' as const } : undefined,
      handleOf: () => 'n0',
      hasGroup: () => false,
      reply: () => {},
      line: (message) => { lines.push(message) }
    })
    return { held, lines, answerer }
  }

  it('gives the router a sink only for a call the host asked the lines of, and relays each line as a call-progress of that call', async () => {
    const { held, lines, answerer } = code()
    answerer.answer(resolve({ progress: true }))
    await settled()
    held.sink()?.('asking the registry', 0.5)
    held.sink()?.('reading the record')
    expect(lines).toEqual([
      { type: 'call-progress', kind: 'code', id: 1, detail: 'asking the registry', fraction: 0.5 },
      { type: 'call-progress', kind: 'code', id: 1, detail: 'reading the record' }
    ])
  })

  it('gives the router no sink for a call the host did not ask the lines of', async () => {
    const { held, answerer } = code()
    answerer.answer(resolve())
    await settled()
    expect(held.callInternal).toHaveBeenCalled()
    expect(held.sink()).toBeUndefined()
  })

  it('drops a line that comes after the call was answered or cancelled', async () => {
    const { held, lines, answerer } = code()
    answerer.answer(resolve({ progress: true }))
    await settled()
    const sink = held.sink()
    held.finish([])
    await settled()
    sink?.('too late')
    answerer.answer(resolve({ id: 2, progress: true }))
    await settled()
    const second = held.sink()
    answerer.cancel(2)
    second?.('after the cancel')
    expect(lines).toEqual([])
  })
})

describe('the lines of an installed source, sent to the host that asked for them', () => {
  function gather () {
    const held = holdingRouter()
    const lines: CallProgressMessage[] = []
    const answerer = createGatherAnswerer({
      call: async (principal, codeName, fn, args, options) => await held.callInternal(principal, codeName, fn, args, options),
      sourceOf: (row) => row === ROW ? { provider: PRINCIPAL, record: 'arw', state: 'on' } : undefined
    })
    return { held, lines, answerer, answer: async (message: ReturnType<typeof mountMessage>) => await answerer.answer(message, 1, (line) => { lines.push(line) }) }
  }

  it('relays the lines of a call the host asked for as call-progress of that call, and only while it is open', async () => {
    const { held, lines, answer } = gather()
    const answered = answer(mountMessage({ progress: true }))
    await settled()
    held.sink()?.('3 of 5 chunks', 0.6)
    expect(lines).toEqual([{ type: 'call-progress', kind: 'gather', id: 7, detail: '3 of 5 chunks', fraction: 0.6 }])
    const sink = held.sink()
    held.finish({ mountId: 'm1' })
    await answered
    sink?.('too late')
    expect(lines).toHaveLength(1)
  })

  it('gives the router no sink for a call the host did not ask the lines of', async () => {
    const { held, answer } = gather()
    const answered = answer(mountMessage())
    await settled()
    expect(held.sink()).toBeUndefined()
    held.finish({ mountId: 'm1' })
    await answered
  })
})

describe('the lines of a provider that answers a call made inside the call the host asked the lines of', () => {
  const ETH = 'ETH_NET_0_1'
  const NAMES = 'NAMES_0_1'
  /** A chain of providers through the real router: the first resolves the name the host asks of it after reading `blockNumber` of the next inside its call, and each of those answers a `blockNumber` after making the same call inside its own, to the next. */
  function chain (names: readonly string[]) {
    const contexts: Record<string, ProviderContext> = {}
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const providers: CodeProvider[] = names.map((name, depth) => ({
      id: name, name, where: 'this computer', codes: depth === 0 ? [NAMES, ETH] : [ETH],
      async call (_code, _fn, _args, context) {
        contexts[name] = context
        const next = names[depth + 1]
        if (next !== undefined) await router.callInternal('internal:verifier', ETH, 'blockNumber', [], { parent: context, provider: next })
        await held
        return 7
      }
    }))
    const router = createStandardRouter({ registry: createStandardRegistry(OFFICIAL_MODULES).asView(), providers: { providersFor: () => providers, coreFor: () => [] }, now: Date.now })
    const lines: CallProgressMessage[] = []
    const answerer = createCodeCallAnswerer({ router: () => router, resolverOf: (handle) => handle === 'r1' ? { provider: names[0] as string, namespace: '.eth', code: NAMES } : undefined, handleOf: () => 'n0', hasGroup: () => false, reply: () => {}, line: (message) => { lines.push(message) } })
    const say = (name: string, detail: string, fraction?: number): void => { router.partiesOf(contexts[name] as ProviderContext)?.progress?.(detail, fraction) }
    return { answerer, lines, say, release: () => { release() } }
  }
  const quiet = { id: 3, code: NAMES, fn: 'resolve', args: ['bisq.eth'], deadlineMs: 20_000, onBehalfOf: 'load of bisq.eth', provider: 'r1' } as const
  const read = { ...quiet, progress: true } as const

  it('relays them as call-progress of that call under the nested provider\'s own name, never the outer one\'s', async () => {
    const { answerer, lines, say, release } = chain(['Outer row', 'Helios'])
    answerer.answer(read)
    await settled()
    say('Outer row', 'asking Helios')
    say('Helios', 'syncing with the Ethereum network', 0.5)
    expect(lines).toEqual([
      { type: 'call-progress', kind: 'code', id: 3, detail: 'asking Helios' },
      { type: 'call-progress', kind: 'code', id: 3, detail: 'Helios: syncing with the Ethereum network' }
    ])
    release()
  })

  it('does the same two deep, each provider named for itself', async () => {
    const { answerer, lines, say, release } = chain(['Outer row', 'Helios', 'A server'])
    answerer.answer(read)
    await settled()
    say('A server', 'waiting for an answer')
    say('Helios', 'asking a server')
    expect(lines.map((line) => line.detail)).toEqual(['A server: waiting for an answer', 'Helios: asking a server'])
    release()
  })

  it('relays none of them for a call the host did not ask the lines of', async () => {
    const { answerer, lines, say, release } = chain(['Outer row', 'Helios'])
    answerer.answer(quiet)
    await settled()
    say('Helios', 'syncing')
    expect(lines).toEqual([])
    release()
  })
})

describe('the host\'s call messages that ask for the lines', () => {
  const KEY = 'k'.repeat(43)
  const codeCall = { type: 'code-call', id: 1, code: 'NAMES_0_1', fn: 'resolve', args: ['vitalik.eth'], deadlineMs: 20_000, onBehalfOf: 'load of vitalik.eth', provider: 'r1' }
  const gatherCall = { type: 'gather-call', id: 4, row: 'https://source.example#arw', onBehalfOf: 'load of bisq.eth', partition: KEY, deadlineMs: 5_000, call: { fn: 'mount', recordType: 'arw', value: 'A'.repeat(43), partition: KEY } }

  it('are accepted with progress: true and refused with any other value', () => {
    for (const message of [codeCall, gatherCall]) {
      expect(isFromHost({ ...message, progress: true })).toBe(true)
      for (const progress of [false, 1, 'yes', null]) expect(isFromHost({ ...message, progress }), `${message.type} ${String(progress)}`).toBe(false)
    }
  })
})
