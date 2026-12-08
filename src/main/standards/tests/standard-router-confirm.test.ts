import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { topLevel, nested } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { confirmedModuleJson } from '../../../standards/tests/module-fixture.js'
import type { AskConfirmEachCall, ConfirmEachCallAsk, ConfirmVerdict } from '../router-types.js'
import { createStandardRouter, type CodeProvider, type ProviderTable } from '../standard-router.js'

const SITE = 'https://alpha.eth'
const CODE = 'FIXTURE_PUBLISH_0_1'
const TOOL = integrationPrincipal('https://tool.eth', 'tool') as string
const never = new AbortController().signal

function module (change: (json: Record<string, any>) => void = () => {}): StandardModule {
  const json = confirmedModuleJson()
  change(json)
  return json as StandardModule
}

function provider (): CodeProvider & { calls: string[] } {
  const calls: string[] = []
  return {
    id: 'node',
    name: 'node',
    where: 'this computer',
    codes: [CODE],
    calls,
    async call (_code, fn) {
      calls.push(fn)
      return fn === 'listed' ? [] : true
    }
  }
}

function build (modules: StandardModule[], node: CodeProvider, ask: (() => AskConfirmEachCall | undefined) | undefined, core = false) {
  const providers: ProviderTable = { providersFor: () => core ? [] : [node], coreFor: () => core ? [node] : [] }
  return createStandardRouter({ registry: createStandardRegistry(modules).asView(), providers, now: Date.now, ...(ask === undefined ? {} : { confirmEach: ask }) })
}

const callOf = (fn: string, args: readonly unknown[], caller = SITE, deadlineMs = 10_000) => ({ ...topLevel(caller, Date.now(), deadlineMs, undefined, 7), code: CODE, fn, args })

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('a call of a function its group marks confirmEachCall', () => {
  it('is put to the person before any provider is asked, every time, and goes on only when they let it', async () => {
    const node = provider()
    const asked: ConfirmEachCallAsk[] = []
    const router = build([module()], node, () => async (ask) => { asked.push(ask); return 'go' })
    await expect(router.call(callOf('announce', ['bafy-one']), never)).resolves.toBe(true)
    await expect(router.call(callOf('announce', ['bafy-one']), never)).resolves.toBe(true)
    expect(asked).toHaveLength(2)
    expect(node.calls).toEqual(['announce', 'announce'])
  })

  it('tells the asker who called, the tab, the function and what the standard says of the call', async () => {
    const asked: ConfirmEachCallAsk[] = []
    const router = build([module()], provider(), () => async (ask) => { asked.push(ask); return 'go' })
    await router.call(callOf('announce', ['bafy-one']), never)
    expect(asked[0]).toMatchObject({ fn: 'announce', caller: SITE, sender: 7, confirmed: { moduleCode: CODE, group: 'publish', address: 'bafy-one', scan: true, title: 'Fixture publishing' } })
    expect(asked[0]?.root).toBeUndefined()
    expect(asked[0]?.signal.aborted).toBe(false)
  })

  it('names the site a chain serves as its root, when an integration makes the call inside it', async () => {
    const asked: ConfirmEachCallAsk[] = []
    const router = build([module()], provider(), () => async (ask) => { asked.push(ask); return 'go' })
    const first = callOf('listed', [])
    const inside = nested(first, TOOL, Date.now())
    if (!inside.ok) throw new Error('the chain is too deep')
    await router.call({ ...inside.context, code: CODE, fn: 'announce', args: ['bafy-one'] }, never)
    expect(asked[0]).toMatchObject({ caller: TOOL, root: SITE, sender: 7 })
  })

  it.each([
    ['declined', 'denied'],
    ['unscanned', 'unavailable']
  ] as Array<[ConfirmVerdict, string]>)('is refused %s with %s, and the integration is sent nothing', async (verdict, refusal) => {
    const node = provider()
    const router = build([module()], node, () => async () => verdict)
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe(refusal)
    expect(node.calls).toEqual([])
  })

  it('is refused unavailable, with nothing sent, when nothing is installed to ask the person', async () => {
    const node = provider()
    expect(await codeOf(build([module()], node, undefined).call(callOf('announce', ['bafy-one']), never))).toBe('unavailable')
    expect(await codeOf(build([module()], node, () => undefined).call(callOf('announce', ['bafy-one']), never))).toBe('unavailable')
    expect(node.calls).toEqual([])
  })

  it('is refused unavailable, with nothing sent, when the asker fails', async () => {
    const node = provider()
    const router = build([module()], node, () => async () => { throw new Error('no window') })
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('unavailable')
    expect(node.calls).toEqual([])
  })

  it('asks nothing about a function of the group the mark does not list', async () => {
    const node = provider()
    const ask = vi.fn(async () => 'declined' as ConfirmVerdict)
    const router = build([module()], node, () => ask)
    await expect(router.call(callOf('listed', []), never)).resolves.toEqual([])
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks nothing of the browser\'s own code, which has its own screens', async () => {
    const node = provider()
    const ask = vi.fn(async () => 'declined' as ConfirmVerdict)
    const router = build([module()], node, () => ask)
    await expect(router.callInternal('internal:browser', CODE, 'announce', ['bafy-one'], {})).resolves.toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks nothing of a group the core answers itself, which asks once in its own answer', async () => {
    const node = provider()
    const ask = vi.fn(async () => 'declined' as ConfirmVerdict)
    const router = build([module((json) => { json.groups.publish.coreAnswered = true })], node, () => ask, true)
    await expect(router.call(callOf('announce', ['bafy-one']), never)).resolves.toBe(true)
    expect(ask).not.toHaveBeenCalled()
  })

  it('is not asked when no provider could answer it, so the person is never asked for a call that goes nowhere', async () => {
    const ask = vi.fn(async () => 'go' as ConfirmVerdict)
    const router = createStandardRouter({ registry: createStandardRegistry([module()]).asView(), providers: { providersFor: () => [], coreFor: () => [] }, now: Date.now, confirmEach: () => ask })
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('unavailable')
    expect(ask).not.toHaveBeenCalled()
  })
})

describe('the wait for the person', () => {
  it('ends with the call\'s own time: the call times out, the provider is asked nothing and the question is told to close', async () => {
    const node = provider()
    let seen: AbortSignal | undefined
    const router = build([module()], node, () => async (ask) => { seen = ask.signal; return await new Promise<ConfirmVerdict>(() => {}) })
    const result = codeOf(router.call(callOf('announce', ['bafy-one'], SITE, 5_000), never))
    await vi.advanceTimersByTimeAsync(5_001)
    expect(await result).toBe('timeout')
    expect(seen?.aborted).toBe(true)
    expect(node.calls).toEqual([])
  })

  it('ends with its asker: a call whose page left is closed and the question is told to close', async () => {
    const node = provider()
    let seen: AbortSignal | undefined
    const router = build([module()], node, () => async (ask) => { seen = ask.signal; return await new Promise<ConfirmVerdict>(() => {}) })
    const left = new AbortController()
    const result = codeOf(router.call(callOf('announce', ['bafy-one']), left.signal))
    await vi.advanceTimersByTimeAsync(10)
    left.abort()
    expect(await result).toBe('closed')
    expect(seen?.aborted).toBe(true)
    expect(node.calls).toEqual([])
  })
})
