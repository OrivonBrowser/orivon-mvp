// A page's call that finds no provider of its code while the providers of that code are still being decided waits once for that to end, as far as its own deadline.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { moduleJson, streamModuleJson } from '../../../standards/tests/module-fixture.js'
import { createStandardRouter, type CodeProvider, type ProviderTable } from '../standard-router.js'

const NET = 'BTC_NET_0_1'
const SITE = 'https://bisq.eth'
const BROWSER = 'internal:browser'
const never = new AbortController().signal

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const answering: CodeProvider = { id: 'node', name: 'node', where: 'this computer', codes: [NET], call: async () => 812345 }

/** A table whose providers come when the test says, and whose providers are being decided until it says they are not. */
function deciding () {
  const rows: CodeProvider[] = []
  const state = { pending: undefined as Promise<void> | undefined, asked: [] as string[], end: (): void => {} }
  const table: ProviderTable = {
    providersFor: (code) => code === NET ? rows : [],
    coreFor: () => [],
    settling: (code) => { state.asked.push(code); return state.pending }
  }
  const begin = (): void => { state.pending = new Promise<void>((resolve) => { state.end = () => { state.pending = undefined; resolve() } }) }
  return { table, rows, state, begin }
}

function build (table: ProviderTable, module: Record<string, unknown> = moduleJson(), say?: (line: string) => void) {
  return createStandardRouter({ registry: createStandardRegistry([module as unknown as StandardModule]).asView(), providers: table, now: Date.now, say })
}

const height = (deadlineMs = 10_000, depth = 1) => ({ ...topLevel(SITE, Date.now(), deadlineMs), depth, code: NET, fn: 'getBlockHeight', args: [] as unknown[] })
const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }
const codeOf = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}
function watching (promise: Promise<unknown>): { readonly ended: boolean } {
  const state = { ended: false }
  promise.then(() => { state.ended = true }, () => { state.ended = true })
  return state
}

describe('a call that finds no provider while the providers of its code are being decided', () => {
  it('is admitted once a provider arrives, and asks that provider', async () => {
    const { table, rows, state, begin } = deciding()
    begin()
    const router = build(table)
    const call = router.forBroker.call(height(), never)
    const ended = watching(call)
    await flush()
    expect(ended.ended, 'it waits, and is not refused at once').toBe(false)
    rows.push(answering)
    state.end()
    expect(await call).toBe(812345)
    expect(state.asked, 'the settlement is asked for the code the call lacked').toEqual([NET])
  })

  it('says, for the report, that it waited and how the wait ended, naming its code and no site', async () => {
    const { table, rows, state, begin } = deciding()
    begin()
    const said: string[] = []
    const call = build(table, moduleJson(), (line) => { said.push(line) }).forBroker.call(height(), never)
    await flush()
    await vi.advanceTimersByTimeAsync(250)
    rows.push(answering)
    state.end()
    await call
    expect(said).toEqual([`[standards] a call of ${NET} found no provider while its providers were being decided, and waited 250 ms: they were decided`])
    expect(said.join('')).not.toContain(SITE)
  })

  it('is refused unavailable when the providers are decided and none came', async () => {
    const { table, state, begin } = deciding()
    begin()
    const call = build(table).forBroker.call(height(), never)
    const refused = codeOf(call)
    await flush()
    state.end()
    expect(await refused).toBe('unavailable')
  })

  it('is refused at once when nothing is being decided', async () => {
    const { table } = deciding()
    const call = build(table).forBroker.call(height(), never)
    expect(await codeOf(call)).toBe('unavailable')
    expect(vi.getTimerCount(), 'it armed no wait').toBe(0)
  })

  it('stops waiting at its own deadline and is refused timeout, with no time of its own added', async () => {
    const { table, begin } = deciding()
    begin()
    const call = build(table).forBroker.call(height(2_000), never)
    const refused = codeOf(call)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(watching(call).ended).toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(await refused).toBe('timeout')
  })

  it('waits for the settlement alone when the function declares no deadline, and leaves no timer behind', async () => {
    const { table, rows, state, begin } = deciding()
    begin()
    const module = moduleJson()
    module.functions.getBlockHeight.effect = 'account'
    delete module.functions.getBlockHeight.deadlineMs
    const call = build(table, module).forBroker.call({ ...topLevel(SITE, Date.now(), undefined), code: NET, fn: 'getBlockHeight', args: [] as unknown[] }, never)
    const ended = watching(call)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(ended.ended).toBe(false)
    expect(vi.getTimerCount(), 'no timer is armed for a call with no deadline').toBe(0)
    rows.push(answering)
    state.end()
    expect(await call).toBe(812345)
  })

  it('is refused closed when its asker leaves while it waits, and does not wait on', async () => {
    const { table, begin } = deciding()
    begin()
    const asker = new AbortController()
    const call = build(table).forBroker.call(height(), asker.signal)
    const refused = codeOf(call)
    await flush()
    asker.abort()
    expect(await refused).toBe('closed')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is refused closed at once when its asker had left before it was admitted for the last time', async () => {
    const { table, rows, state, begin } = deciding()
    begin()
    const asker = new AbortController()
    const call = build(table).forBroker.call(height(), asker.signal)
    const refused = codeOf(call)
    await flush()
    rows.push(answering)
    asker.abort()
    state.end()
    expect(await refused).toBe('closed')
  })

  it('waits only once: a provider that is gone again at the end refuses the call', async () => {
    const { table, rows, state, begin } = deciding()
    begin()
    const call = build(table).forBroker.call(height(), never)
    const refused = codeOf(call)
    await flush()
    rows.push(answering)
    rows.length = 0
    state.end()
    begin()
    expect(await refused).toBe('unavailable')
  })

  it('does not wait for a code the settlement is not deciding: the table is asked for the code the call lacked', async () => {
    const { table, state, begin } = deciding()
    begin()
    const other: ProviderTable = { ...table, settling: (code) => code === 'OTHER_0_1' ? state.pending : undefined }
    expect(await codeOf(build(other).forBroker.call(height(1_000), never))).toBe('unavailable')
  })

  it('is not waited for by a call of the browser itself, which may be part of what is being decided', async () => {
    const { table, begin } = deciding()
    begin()
    const call = build(table).callInternal(BROWSER, NET, 'getBlockHeight', [], {})
    expect(await codeOf(call)).toBe('unavailable')
  })

  it('is not waited for by a call made inside another, which may be part of what is being decided', async () => {
    const { table, begin } = deciding()
    begin()
    const call = build(table).forBroker.call(height(10_000, 2), never)
    expect(await codeOf(call)).toBe('unavailable')
  })

  it('is not waited for when the providers of the code are there and only the tunnel excludes them', async () => {
    const { table, rows, begin } = deciding()
    begin()
    rows.push(answering)
    const call = build(table).forBroker.call({ ...height(), tunnel: 'nym' as const }, never)
    expect(await codeOf(call)).toBe('unavailable')
  })
})

describe('a stream that finds no provider while the providers of its code are being decided', () => {
  it('waits as a call does, and opens with the provider that arrives', async () => {
    const { table, rows, state, begin } = deciding()
    begin()
    const router = build(table, streamModuleJson())
    const opening = router.stream({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'watchBlocks', args: [5] }, never)
    const ended = watching(opening)
    await flush()
    expect(ended.ended).toBe(false)
    rows.push({ ...answering, id: 'watcher', call: async () => (async function * () { yield 6; return { sent: 1 } })() })
    state.end()
    const stream = await opening
    expect(await stream.next()).toEqual({ done: false, value: 6 })
  })

  it('is refused unavailable when none came', async () => {
    const { table, state, begin } = deciding()
    begin()
    const opening = build(table, streamModuleJson()).stream({ ...topLevel(SITE, Date.now(), 10_000), code: NET, fn: 'watchBlocks', args: [5] }, never)
    const refused = codeOf(opening)
    await flush()
    state.end()
    expect(await refused).toBe('unavailable')
  })
})

describe('the page-facing door says what is being decided', () => {
  it('hands a request the settlement of a code the registry defines, and nothing for a code it does not', async () => {
    const { table, state, begin } = deciding()
    const router = build(table)
    expect(router.forBroker.settling?.(NET), 'nothing is being decided').toBeUndefined()
    begin()
    expect(router.forBroker.settling?.(NET)).toBe(state.pending)
    expect(router.forBroker.settling?.('XMR_0_1'), 'a code nobody defines has no providers to decide').toBeUndefined()
    expect(state.asked).toEqual([NET, NET])
  })
})
