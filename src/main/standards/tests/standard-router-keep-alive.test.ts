// What the router does with the usage items a provider of `LLM_0_1` sends while its model is at work and nothing else is ready (`model-providers/keep-alive.ts`):
// each is an item like any other, so the wait for the next one starts again, and a model that sends an item at least once in the idle time is never ended
// `timeout`; one that sends nothing for the idle time still is. Read over the official module, with the clock the test moves.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import type { CodeGrantStorage, PersistedCodeGrant } from '../../../broker/grants/code-grant-storage.js'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import type { MeterRow, MeterStorage } from '../../../broker/grants/meter-storage.js'
import { USE_LIMITS } from '../../../contracts/index.js'
import { topLevel } from '../../../standards/call-context.js'
import { createOfficialRegistry } from '../../../standards/official/index.js'
import { KEEP_ALIVE_MS } from '../../../standards/llm/keep-alive.js'
import { createStandardRouter } from '../standard-router.js'
import type { CodeProvider } from '../standard-router.js'

const CODE = 'LLM_0_1'
const SITE = 'https://bisq.eth'
const never = new AbortController().signal
const asking = { maxOutputTokens: 100, input: [{ role: 'user', parts: [{ type: 'text', text: 'think hard' }] }] }
const FINAL = { stopReason: 'end', usage: { inputTokens: 5, outputTokens: 7 } }

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const pause = async (ms: number): Promise<void> => await new Promise((resolve) => setTimeout(resolve, ms))

const memory = <Row>() => {
  const files = new Map<string, readonly Row[]>()
  return { read: (principal: string) => files.get(principal), write: (principal: string, rows: readonly Row[]) => { files.set(principal, rows) }, delete: (principal: string) => { files.delete(principal) }, listPrincipals: () => [...files.keys()] }
}

/** A router over the official module, a budget no call here can spend and one provider whose answer is `answer`; opening a stream of it, and the signals the provider was given. */
function routerOf (answer: () => AsyncGenerator<unknown, unknown>, signals: AbortSignal[] = []) {
  const meter = new MeterLedger({ storage: memory<MeterRow>() as MeterStorage, now: Date.now })
  const grants = new CodeGrantLedger({ storage: memory<PersistedCodeGrant>() as CodeGrantStorage, now: Date.now, onForget: (principal) => { meter.forget(principal) } })
  const registry = createOfficialRegistry()
  const use = createUseCapability({ ledger: grants, standards: registry, now: Date.now, canonical: (origin) => origin, meter })
  use.grant(SITE, use.plan(SITE, [CODE]), { decision: 'remembered', groups: [{ code: CODE, groups: ['respond'], budgets: { respond: 100_000_000 } }] })
  const provider: CodeProvider = { id: 'p', name: 'p', where: 'this computer', codes: [CODE], async call (_code, _fn, _args, context) { signals.push(context.signal); return answer() as never } }
  const router = createStandardRouter({ registry: registry.asView(), providers: { providersFor: (code) => code === CODE ? [provider] : [], coreFor: () => [] }, now: Date.now, budgets: () => use.budgets })
  return async () => await router.forBroker.stream({ ...topLevel(SITE, Date.now(), 60_000), code: CODE, fn: 'respond', args: [asking] }, never)
}

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

/** Reads a stream to its end, or to its failure, as the page does. */
async function readAll (open: ReturnType<typeof routerOf>): Promise<{ items: unknown[], final: unknown, code: string }> {
  const items: unknown[] = []
  try {
    const stream = await open()
    for (;;) {
      const step = await stream.next()
      if (step.done === true) return { items, final: step.value, code: 'resolved' }
      items.push(step.value)
    }
  } catch (error) {
    return { items, final: undefined, code: (error as { code?: string }).code ?? String(error) }
  }
}

const usageAt = (output: number): unknown => ({ type: 'usage', usage: { inputTokens: 5, outputTokens: output } })

describe('a model at work that sends only usage items for longer than the idle time', () => {
  it('is not ended timeout, and its answer comes through to the end', async () => {
    const quietFor = USE_LIMITS.streamIdleMs * 2 + 10_000
    const open = routerOf(async function * () {
      for (let spent = 0; spent < quietFor; spent += KEEP_ALIVE_MS) {
        await pause(KEEP_ALIVE_MS)
        yield usageAt(1)
      }
      yield { type: 'text', text: 'Done.' }
      return FINAL
    })
    const reading = readAll(open)
    await vi.advanceTimersByTimeAsync(quietFor + 1000)
    const { items, final, code } = await reading
    expect(code).toBe('resolved')
    expect(items.at(-1)).toEqual({ type: 'text', text: 'Done.' })
    expect(items.length).toBe(quietFor / KEEP_ALIVE_MS + 1)
    expect(final).toEqual(FINAL)
  })

  it('is read as the router reads any item, so the page sees each usage item and the count is the one the provider said', async () => {
    const open = routerOf(async function * () {
      await pause(KEEP_ALIVE_MS)
      yield usageAt(1)
      await pause(KEEP_ALIVE_MS)
      yield usageAt(3)
      return FINAL
    })
    const reading = readAll(open)
    await vi.advanceTimersByTimeAsync(2 * KEEP_ALIVE_MS)
    expect((await reading).items).toEqual([usageAt(1), usageAt(3)])
  })
})

describe('a model that sends nothing', () => {
  it('is ended timeout after the idle time when it has sent nothing at all, and its provider is cut off', async () => {
    const signals: AbortSignal[] = []
    const open = routerOf(async function * () {
      await pause(10 * USE_LIMITS.streamIdleMs)
      return FINAL
    }, signals)
    const outcome = codeOf(open())
    await vi.advanceTimersByTimeAsync(USE_LIMITS.streamIdleMs - 1)
    expect(signals[0]?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await outcome).toBe('timeout')
    expect(signals[0]?.aborted).toBe(true)
  })

  it('is ended timeout after the idle time that follows its last usage item', async () => {
    const open = routerOf(async function * () {
      await pause(KEEP_ALIVE_MS)
      yield usageAt(1)
      await pause(10 * USE_LIMITS.streamIdleMs)
      return FINAL
    })
    const reading = readAll(open)
    await vi.advanceTimersByTimeAsync(KEEP_ALIVE_MS + USE_LIMITS.streamIdleMs - 1)
    await vi.advanceTimersByTimeAsync(1)
    const { items, code } = await reading
    expect(items).toEqual([usageAt(1)])
    expect(code).toBe('timeout')
  })
})
