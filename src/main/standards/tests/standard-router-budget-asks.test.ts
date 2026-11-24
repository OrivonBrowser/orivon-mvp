// What the router does when a site's metered call is refused for a figure the site has spent: it asks the person (a fake asker here, which the shell question
// answers in main) and goes on, or refuses as it always did. Over the real broker half and a fixture module that meters tokens.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import { fail } from '../../../broker/errors.js'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import { untilEnded } from '../../../broker/transport/dispatch/use.js'
import { extensionPrincipal, integrationPrincipal } from '../../../broker/policy/principal.js'
import type { CodeGrantAnswer } from '../../../broker/use-contracts.js'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { AskSpentSite, SpentSiteAsk } from '../router-types.js'
import { createStandardRouter, type CodeProvider, type ProviderTable } from '../standard-router.js'
import { ASK_MARGIN_MS } from '../use-metering.js'

const CODE = 'TOKENS_0_1@tokens.eth'
const SITE = 'https://bisq.eth'
const ROOT = 'https://a.eth'
const OTHER_ROOT = extensionPrincipal('b'.repeat(32)) ?? ''
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const ASKED = 'BTC_NET_0_1'
const TAB = 7
const REQUEST = { prompt: 'hi', maxOutputTokens: 500 }
const never = new AbortController().signal

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date(2026, 10, 6, 10).getTime()) })
afterEach(() => { vi.useRealTimers() })

const flush = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

async function outcome (promise: Promise<unknown>): Promise<unknown> {
  try {
    return await promise
  } catch (error) {
    const refusal = error as { code?: string, platformCode?: string }
    return { code: refusal.code, platformCode: refusal.platformCode }
  }
}

const REFUSED = { code: 'limit', platformCode: BUDGET_REASON }

function provider (): CodeProvider & { asked: number } {
  const made = {
    id: 'p',
    name: 'p',
    where: 'this computer',
    codes: [CODE],
    asked: 0,
    async call () {
      made.asked += 1
      return { text: 'ok', usage: { inputTokens: 5, outputTokens: 5 } }
    }
  }
  return made
}

const answer = (budget: number): CodeGrantAnswer => ({ decision: 'remembered', groups: [{ code: CODE, groups: ['spend'], budgets: { spend: budget } }] })

/** The browser half with the site holding `budget`, its integration holding `integrationBudget`, a site `ROOT` held to `figure` through it, and a router asking `ask`. */
function build (ask: AskSpentSite | undefined, { budget = 100, integrationBudget = 1000, figure = 50 } = {}) {
  const meter = new MeterLedger({ now: Date.now })
  const grants = new CodeGrantLedger({ now: Date.now, onForget: (principal) => { meter.forget(principal) } })
  const registry = createStandardRegistry([meteredModuleJson() as StandardModule, moduleJson() as StandardModule])
  const use = createUseCapability({ ledger: grants, standards: registry, now: Date.now, canonical: (origin) => origin, meter })
  use.grant(SITE, use.plan(SITE, [CODE]), answer(budget))
  use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), answer(integrationBudget), { askedAtInstall: true })
  use.grant(ROOT, use.plan(ROOT, [ASKED]), { decision: 'remembered', groups: [{ code: ASKED, groups: ['read'], through: { read: { code: CODE, group: 'spend', dailyBudget: figure } } }] })
  const answering = provider()
  const table: ProviderTable = { providersFor: (code) => code === CODE ? [answering] : [], coreFor: () => [] }
  const router = createStandardRouter({ registry: registry.asView(), providers: table, now: Date.now, budgets: () => use.budgets, ...(ask === undefined ? {} : { askSpent: () => ask }) })
  return { router, use, meter, answering }
}

/** A call a page made; `null` for `sender` is a call that no tab started. */
const page = (caller: string, sender: number | null = TAB, root?: string) => ({ ...topLevel(caller, Date.now(), 20_000, root, sender ?? undefined), code: CODE, fn: 'answer', args: [REQUEST] })
const streamCall = (caller: string) => ({ ...topLevel(caller, Date.now(), 20_000, undefined, TAB), code: CODE, fn: 'respond', args: [REQUEST] })

/** The asker the test drives: records what it was asked and settles it by hand, or when the call stops waiting. */
function asker (honoursSignal = true) {
  const asks: SpentSiteAsk[] = []
  const settles: Array<(raised: boolean) => void> = []
  const ask: AskSpentSite = async (request) => await new Promise<boolean>((resolve) => {
    asks.push(request)
    settles.push(resolve)
    if (honoursSignal) request.signal.addEventListener('abort', () => { resolve(false) }, { once: true })
  })
  return { ask, asks, answer: (raised: boolean, index = 0) => { settles[index]?.(raised) } }
}

describe('a site\'s own budget, spent', () => {
  it('waits for the person and goes on to the provider when they raised the figure', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const pending = outcome(built.router.forBroker.call(page(SITE), never))
    await flush()
    expect(asked.asks).toHaveLength(1)
    expect(asked.asks[0]).toMatchObject({ sender: TAB, spent: { kind: 'own', site: SITE, code: CODE, group: 'spend', budget: 100, used: 100 } })
    expect(built.answering.asked, 'the provider waits for the answer too').toBe(0)
    built.use.budgets.change(SITE, CODE, 'spend', 400)
    asked.answer(true)
    expect(await pending).toEqual({ text: 'ok', usage: { inputTokens: 5, outputTokens: 5 } })
    expect(built.answering.asked).toBe(1)
    expect(built.meter.used(SITE, CODE, 'spend'), 'the call counted as one never refused').toBe(110)
    expect(built.meter.refused(SITE, CODE, 'spend'), 'and is not among the calls refused for the limit').toBe(0)
  })

  it('is refused as it always was when the person kept the limit, and no provider is asked', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const pending = outcome(built.router.forBroker.call(page(SITE), never))
    await flush()
    asked.answer(false)
    expect(await pending).toEqual(REFUSED)
    expect(built.answering.asked).toBe(0)
    expect(built.meter.refused(SITE, CODE, 'spend')).toBe(1)
  })

  it('is refused at once when nothing is wired to ask, as it was before a question existed', async () => {
    const built = build(undefined)
    built.meter.add(SITE, CODE, 'spend', 100)
    expect(await outcome(built.router.forBroker.call(page(SITE), never))).toEqual(REFUSED)
  })

  it('is refused at once with no question when the call has no tab to draw it over', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    expect(await outcome(built.router.forBroker.call(page(SITE, null), never))).toEqual(REFUSED)
    expect(asked.asks).toHaveLength(0)
  })

  it('ends the wait a little before the call\'s own deadline, and the call is then refused as ever', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const pending = outcome(built.router.forBroker.call(page(SITE), never))
    await flush()
    await vi.advanceTimersByTimeAsync(20_000 - ASK_MARGIN_MS - 1)
    expect(asked.asks[0]?.signal.aborted, 'the call still has its time to wait').toBe(false)
    await vi.advanceTimersByTimeAsync(2)
    expect(asked.asks[0]?.signal.aborted, 'the question is told the call stopped waiting').toBe(true)
    expect(await pending).toEqual(REFUSED)
    expect(built.answering.asked).toBe(0)
  })

  it('rejects limit with the budget reason, never timeout, when nobody answers before the transport\'s own timer for the same deadline', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const routed = page(SITE)
    // What the broker's door does with every call: a timer of its own at the deadline, raced against the router.
    const pending = outcome(untilEnded(routed.deadlineAt - Date.now(), [], async (stop) => await built.router.forBroker.call(routed, stop)))
    await flush()
    await vi.advanceTimersByTimeAsync(routed.deadlineAt - Date.now() + 1)
    expect(await pending).toEqual(REFUSED)
    expect(built.answering.asked).toBe(0)
  })

  it('refuses at once, drawing nothing, a call with less time left than the wait needs', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const shortCall = { ...topLevel(SITE, Date.now(), ASK_MARGIN_MS - 1, undefined, TAB), code: CODE, fn: 'answer', args: [REQUEST] }
    expect(await outcome(built.router.forBroker.call(shortCall, never))).toEqual(REFUSED)
    expect(asked.asks).toHaveLength(0)
  })

  it('waits for the person as long as they take when the call has no deadline: only their answer or the asker leaving ends the question', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const unbounded = { ...topLevel(SITE, Date.now(), undefined, undefined, TAB), code: CODE, fn: 'answer', args: [REQUEST] }
    const pending = outcome(built.router.forBroker.call(unbounded, never))
    await flush()
    await vi.advanceTimersByTimeAsync(3 * 60 * 60_000)
    expect(asked.asks[0]?.signal.aborted, 'no deadline ended the wait').toBe(false)
    built.use.budgets.change(SITE, CODE, 'spend', 400)
    asked.answer(true)
    expect(await pending).toEqual({ text: 'ok', usage: { inputTokens: 5, outputTokens: 5 } })
  })

  it('ends the wait when the asker leaves', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const leaving = new AbortController()
    const pending = outcome(built.router.forBroker.call(page(SITE), leaving.signal))
    await flush()
    leaving.abort()
    expect(asked.asks[0]?.signal.aborted).toBe(true)
    expect(await pending).toEqual(REFUSED)
  })

  it('does not go on after a raise that came when the asker had already left', async () => {
    const asked = asker(false)
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const leaving = new AbortController()
    const pending = outcome(built.router.forBroker.call(page(SITE), leaving.signal))
    await flush()
    built.use.budgets.change(SITE, CODE, 'spend', 400)
    leaving.abort()
    asked.answer(true)
    expect(await pending).toEqual({ code: 'closed', platformCode: undefined })
    expect(built.answering.asked).toBe(0)
  })

  it('asks for a streamed call as well, and the stream goes on after a raise', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(SITE, CODE, 'spend', 100)
    const answeringStream = built.answering
    answeringStream.call = async () => {
      answeringStream.asked += 1
      return (async function * () { return { stopReason: 'end', usage: { inputTokens: 1, outputTokens: 1 } } })() as never
    }
    const pending = built.router.forBroker.stream(streamCall(SITE), never)
    await flush()
    expect(asked.asks).toHaveLength(1)
    built.use.budgets.change(SITE, CODE, 'spend', 400)
    asked.answer(true)
    const stream = await pending
    expect(await stream.next()).toMatchObject({ done: true })
    expect(answeringStream.asked).toBe(1)
  })
})

describe('what is not a site\'s figure', () => {
  it('is never asked about: an integration\'s own budget, spent, is refused with no question', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(ASSISTANT, CODE, 'spend', 1000)
    const call = { ...topLevel(ASSISTANT, Date.now(), 20_000, ROOT, TAB), code: CODE, fn: 'answer', args: [REQUEST] }
    expect(await outcome(built.router.forBroker.call(call, never))).toEqual(REFUSED)
    expect(asked.asks).toHaveLength(0)
  })

  it('is never asked about: an extension\'s budget, or a call an extension started through an integration', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.meter.add(ASSISTANT, CODE, 'spend', 1000)
    const viaExtension = { ...topLevel(ASSISTANT, Date.now(), 20_000, OTHER_ROOT, TAB), code: CODE, fn: 'answer', args: [REQUEST] }
    expect(await outcome(built.router.forBroker.call(viaExtension, never))).toEqual(REFUSED)
    expect(asked.asks).toHaveLength(0)
  })

  it('is a refusal that is no budget\'s: a provider that fails with limit is not put to the person', async () => {
    const asked = asker()
    const built = build(asked.ask)
    built.answering.call = async () => { throw fail('limit', 'too many') }
    expect(await outcome(built.router.forBroker.call(page(SITE), never))).toMatchObject({ code: 'limit' })
    expect(asked.asks).toHaveLength(0)
  })
})

describe('a site held to a figure through an integration', () => {
  it('is asked about the figure it is held to, and goes on when the person raised it', async () => {
    const asked = asker()
    const built = build(asked.ask, { figure: 50 })
    built.use.budgets.open(ASSISTANT, CODE, 'spend', ROOT).count(50)
    const call = { ...topLevel(ASSISTANT, Date.now(), 20_000, ROOT, TAB), code: CODE, fn: 'answer', args: [REQUEST] }
    const pending = outcome(built.router.forBroker.call(call, never))
    await flush()
    expect(asked.asks[0]).toMatchObject({ sender: TAB, caller: ASSISTANT, spent: { kind: 'through', site: ROOT, code: CODE, group: 'spend', budget: 50, used: 50 } })
    built.use.budgets.changeThrough(ROOT, CODE, 'spend', 300)
    asked.answer(true)
    expect(await pending).toMatchObject({ text: 'ok' })
  })

  it('is refused when the person kept the figure', async () => {
    const asked = asker()
    const built = build(asked.ask, { figure: 50 })
    built.use.budgets.open(ASSISTANT, CODE, 'spend', ROOT).count(50)
    const call = { ...topLevel(ASSISTANT, Date.now(), 20_000, ROOT, TAB), code: CODE, fn: 'answer', args: [REQUEST] }
    const pending = outcome(built.router.forBroker.call(call, never))
    await flush()
    asked.answer(false)
    expect(await pending).toEqual(REFUSED)
  })
})
