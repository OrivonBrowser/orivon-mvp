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
    expect(asked[0]).toMatchObject({ fn: 'announce', caller: SITE, sender: 7, confirmed: { moduleCode: CODE, group: 'publish', address: 'bafy-one', title: 'Fixture publishing' } })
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

  it('is refused denied when the person says no, and the integration is sent nothing', async () => {
    const node = provider()
    const router = build([module()], node, () => async () => 'declined')
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('denied')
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
  const FIVE_MINUTES = 5 * 60_000

  it('is not the call\'s time: a page\'s call the person lets go on after minutes has the whole time its function declares, and is ended when that is over', async () => {
    const handed: number[] = []
    const node: CodeProvider = { ...provider(), call: async (_code, _fn, _args, context) => { handed.push(context.deadlineAt); return await new Promise(() => {}) } }
    const router = build([module()], node, () => async () => await new Promise<ConfirmVerdict>((resolve) => { setTimeout(() => { resolve('go') }, FIVE_MINUTES) }))
    const began = Date.now()
    let ended = ''
    // The broker gives a page's call of such a function no deadline: its time starts at the yes.
    void codeOf(router.call({ ...topLevel(SITE, began, undefined, undefined, 7), code: CODE, fn: 'announce', args: ['bafy-one'] }, never)).then((code) => { ended = code })
    await vi.advanceTimersByTimeAsync(FIVE_MINUTES + 29_000)
    expect(handed).toEqual([began + FIVE_MINUTES + 30_000])
    expect(ended).toBe('')
    await vi.advanceTimersByTimeAsync(1_500)
    expect(ended).toBe('timeout')
  })

  it('leaves a call made inside another what is left of that call\'s time', async () => {
    const handed: number[] = []
    const node: CodeProvider = { ...provider(), call: async (_code, _fn, _args, context) => { handed.push(context.deadlineAt); return true } }
    const router = build([module()], node, () => async () => await new Promise<ConfirmVerdict>((resolve) => { setTimeout(() => { resolve('go') }, 4_000) }))
    const inside = nested(topLevel(SITE, Date.now(), 10_000), TOOL, Date.now())
    if (!inside.ok) throw new Error('the fixture call has time left')
    const result = router.call({ ...inside.context, code: CODE, fn: 'announce', args: ['bafy-one'] }, never)
    await vi.advanceTimersByTimeAsync(4_001)
    await expect(result).resolves.toBe(true)
    expect(handed).toEqual([inside.context.deadlineAt])
  })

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

describe('a call the floors confirm, of a code no sheet of the browser asks about', () => {
  const spending = (): StandardModule => module((json) => { delete json.groups.publish.confirmEachCall; json.groups.publish.section = 'account' })

  it('is put to the person every time with no mark, and nothing is sent when they say no', async () => {
    const node = provider()
    const asked: ConfirmEachCallAsk[] = []
    const router = build([spending()], node, () => async (ask) => { asked.push(ask); return asked.length === 1 ? 'go' : 'declined' })
    await expect(router.call(callOf('announce', ['bafy-one']), never)).resolves.toBe(true)
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('denied')
    expect(asked.map((ask) => ask.confirmed)).toMatchObject([{ floor: true, address: undefined }, { floor: true }])
    expect(node.calls).toEqual(['announce'])
  })

  it('is put to the person for a function that reaches an Account, whatever its section', async () => {
    const node = provider()
    const router = build([module((json) => { delete json.groups.publish.confirmEachCall; json.functions.listed.effect = 'account' })], node, () => async () => 'declined')
    expect(await codeOf(router.call(callOf('listed', []), never))).toBe('denied')
    await expect(router.call(callOf('announce', ['bafy-one']), never)).resolves.toBe(true)
  })

  it('is not put to the person when all that could answer it only reads, so its answer comes at once', async () => {
    const reader = { ...provider(), onlyReads: true as const, call: async () => { throw Object.assign(new Error('it only reads'), { code: 'unavailable' }) } }
    const ask = vi.fn(async () => 'go' as ConfirmVerdict)
    const router = build([spending()], reader, () => ask)
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('unavailable')
    expect(ask).not.toHaveBeenCalled()
  })

  it('is put to the person when one of those that could answer it does more than read, wherever it stands', async () => {
    const reader = { ...provider(), onlyReads: true as const }
    const signer = { ...provider(), id: 'signer' }
    for (const list of [[reader, signer], [signer, reader]]) {
      const ask = vi.fn(async () => 'declined' as ConfirmVerdict)
      const router = createStandardRouter({ registry: createStandardRegistry([spending()]).asView(), providers: { providersFor: () => list, coreFor: () => [] }, now: Date.now, confirmEach: () => ask })
      expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('denied')
      expect(ask).toHaveBeenCalledOnce()
    }
    expect([...reader.calls, ...signer.calls]).toEqual([])
  })

  it('is put to the person all the same when its standard marks it, whoever could answer it', async () => {
    const ask = vi.fn(async () => 'declined' as ConfirmVerdict)
    const router = build([module()], { ...provider(), onlyReads: true }, () => ask)
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('denied')
    expect(ask).toHaveBeenCalledOnce()
  })

  it('is refused when nothing can ask, a stream of it included', async () => {
    const node = provider()
    const router = build([spending()], node, undefined)
    expect(await codeOf(router.call(callOf('announce', ['bafy-one']), never))).toBe('unavailable')
    expect(await codeOf(router.stream(callOf('watch', []), never))).toBe('unavailable')
    expect(node.calls).toEqual([])
  })
})
