import { describe, expect, it, vi } from 'vitest'
import type { CodeGrantAnswer, CodeGrantCaller, CodeGrantPlan, PlanCode } from '../../../broker/use-contracts.js'
import { createCodeGrantAsker } from '../code-grant-request.js'
import type { CodeGrantShow } from '../code-grant-request.js'

const ORIGIN = 'https://bisq.eth'
const OTHER = 'https://other.eth'
const caller: CodeGrantCaller = { window: () => undefined, stillOn: () => true }
const entry = (code: string, groups: string[], extra: Partial<PlanCode> = {}): PlanCode => ({ code, known: groups.length > 0, groups: groups.map((id) => ({ id, words: id, risk: 2, section: 'read', alreadyGranted: false })), declined: false, ...extra })
const planOf = (origin: string, codes: PlanCode[], unasked = true): CodeGrantPlan => ({ origin, codes, unasked })
const allow: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] }
const tick = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 0) }) }

function deferred<T> (): { promise: Promise<T>, resolve: (value: T) => void, reject: (error: unknown) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, failed) => { resolve = done; reject = failed })
  return { promise, resolve, reject }
}

const asked = planOf(ORIGIN, [entry('ETH_NET_0_1', ['read', 'broadcast']), entry('XMR_0_1', [])])

describe('createCodeGrantAsker', () => {
  it('puts the plan, looked at again, to the person in the asking tab and answers what they said', async () => {
    const plan = vi.fn((origin: string): CodeGrantPlan => planOf(origin, [entry('ETH_NET_0_1', ['read', 'broadcast']), entry('XMR_0_1', [])]))
    const show = vi.fn<CodeGrantShow>(async () => allow)
    const ask = createCodeGrantAsker({ plan, show })
    const abandoned = new AbortController()

    expect(await ask(ORIGIN, asked, caller, abandoned.signal)).toBe(allow)
    expect(plan).toHaveBeenCalledWith(ORIGIN, ['ETH_NET_0_1', 'XMR_0_1'], ['read', 'broadcast'])
    expect(show.mock.calls[0]?.[0]).toBe(ORIGIN)
    expect(show.mock.calls[0]?.[2]).toBe(caller)
  })

  it('records which kind of source the page was loaded from beside what the person allowed, read before the question is shown', async () => {
    const order: string[] = []
    const loadedUnder = vi.fn(async () => { order.push('read'); return 'unchecked-https' as const })
    const show = vi.fn<CodeGrantShow>(async () => { order.push('show'); return allow })
    const answer = await createCodeGrantAsker({ plan: (origin) => planOf(origin, [entry('ETH_NET_0_1', ['read'])]), show, loadedUnder })(ORIGIN, asked, caller, new AbortController().signal)
    expect(answer).toEqual({ ...allow, givenUnder: 'unchecked-https' })
    expect(order).toEqual(['read', 'show'])
    expect(loadedUnder).toHaveBeenCalledWith(ORIGIN, caller)
  })

  it('reads the load of the tab the question is drawn in, which is the site\'s own tab for a page nobody sees', async () => {
    const hidden: CodeGrantCaller = { window: () => undefined, stillOn: () => true }
    const sitesTab: CodeGrantCaller = { window: () => undefined, stillOn: () => true, id: 'tab' }
    const loadedUnder = vi.fn(async (_origin: string, _caller: CodeGrantCaller) => 'unchecked-http' as const)
    const answer = await createCodeGrantAsker({ plan: (origin) => planOf(origin, [entry('ETH_NET_0_1', ['read'])]), show: async () => allow, inTab: () => sitesTab, loadedUnder })(ORIGIN, asked, hidden, new AbortController().signal)
    expect(loadedUnder).toHaveBeenCalledWith(ORIGIN, sitesTab)
    expect(answer).toEqual({ ...allow, givenUnder: 'unchecked-http' })
  })

  it('records nothing when the source of the page is not known, or cannot be read', async () => {
    const plan = (origin: string): CodeGrantPlan => planOf(origin, [entry('ETH_NET_0_1', ['read'])])
    const unknown = await createCodeGrantAsker({ plan, show: async () => allow, loadedUnder: async () => undefined })(ORIGIN, asked, caller, new AbortController().signal)
    const broken = await createCodeGrantAsker({ plan, show: async () => allow, loadedUnder: async () => { throw new Error('gone') } })(ORIGIN, asked, caller, new AbortController().signal)
    expect(unknown).toBe(allow)
    expect(broken).toBe(allow)
  })

  it('re-plans with no group at all when none was offered, so a narrowed request never grows', async () => {
    const plan = vi.fn((origin: string): CodeGrantPlan => planOf(origin, [entry('XMR_0_1', [])]))
    await createCodeGrantAsker({ plan, show: async () => allow })(ORIGIN, planOf(ORIGIN, [entry('XMR_0_1', [])]), caller, new AbortController().signal)
    expect(plan).toHaveBeenCalledWith(ORIGIN, ['XMR_0_1'], [])
  })

  it('shows what is still unasked at its turn, not the plan it was given', async () => {
    const stale = planOf(ORIGIN, [entry('ETH_NET_0_1', ['read']), entry('WEB3_SCORE_0_1', ['read'])])
    const fresh = planOf(ORIGIN, [entry('ETH_NET_0_1', ['read'], { declined: true }), entry('WEB3_SCORE_0_1', ['read'])])
    const show = vi.fn<CodeGrantShow>(async () => allow)
    await createCodeGrantAsker({ plan: () => fresh, show })(ORIGIN, stale, caller, new AbortController().signal)
    expect(show.mock.calls[0]?.[1]).toBe(fresh)
  })

  it('shows two queued questions of one site one at a time, and never shows the second after a Not now answered it', async () => {
    let declined = false
    const first = deferred<CodeGrantAnswer>()
    const show = vi.fn<CodeGrantShow>(async () => await first.promise)
    const plan = (origin: string): CodeGrantPlan => planOf(origin, [entry('ETH_NET_0_1', ['read'], { declined })], !declined)
    const ask = createCodeGrantAsker({ plan, show })

    const one = ask(ORIGIN, asked, caller, new AbortController().signal)
    const two = ask(ORIGIN, asked, { ...caller }, new AbortController().signal)
    await tick()
    expect(show).toHaveBeenCalledTimes(1)

    declined = true
    first.resolve({ decision: 'not-now', groups: [] })
    expect(await one).toEqual({ decision: 'not-now', groups: [] })
    expect(await two).toEqual({ decision: 'this-time', groups: [] })
    expect(show).toHaveBeenCalledTimes(1)
  })

  it('does not make one site wait for another', async () => {
    const open = deferred<CodeGrantAnswer>()
    const show = vi.fn<CodeGrantShow>(async (origin) => origin === ORIGIN ? await open.promise : allow)
    const ask = createCodeGrantAsker({ plan: (origin) => planOf(origin, [entry('ETH_NET_0_1', ['read'])]), show })
    void ask(ORIGIN, asked, caller, new AbortController().signal)
    expect(await ask(OTHER, planOf(OTHER, [entry('ETH_NET_0_1', ['read'])]), caller, new AbortController().signal)).toBe(allow)
    open.resolve(allow)
  })

  it('settles closed the moment the request stops waiting, even while it waits for the turns ahead, and the turn behind it still comes', async () => {
    const open = deferred<CodeGrantAnswer>()
    const show = vi.fn<CodeGrantShow>(async () => await open.promise)
    const ask = createCodeGrantAsker({ plan: (origin) => planOf(origin, [entry('ETH_NET_0_1', ['read'])]), show })
    const head = ask(ORIGIN, asked, caller, new AbortController().signal)
    const giveUp = new AbortController()
    const queued = ask(ORIGIN, asked, caller, giveUp.signal)
    const behind = ask(ORIGIN, asked, caller, new AbortController().signal)
    await tick()

    giveUp.abort()
    await expect(queued).rejects.toMatchObject({ code: 'closed' })
    expect(show).toHaveBeenCalledTimes(1)

    open.resolve(allow)
    await head
    expect(await behind).toBe(allow)
    expect(show).toHaveBeenCalledTimes(2)
  })

  it('settles closed when the page leaves, while it waits and while it is shown, and stops watching the tab each time', async () => {
    const watches: Array<{ controller: AbortController, dispose: ReturnType<typeof vi.fn> }> = []
    const watch = (): { signal: AbortSignal, dispose: () => void } => {
      const controller = new AbortController()
      const dispose = vi.fn()
      watches.push({ controller, dispose })
      return { signal: controller.signal, dispose }
    }
    const open = deferred<CodeGrantAnswer>()
    const show = vi.fn<CodeGrantShow>(async (_origin, _plan, _caller, signal) => await new Promise<CodeGrantAnswer>((resolve, reject) => {
      signal.addEventListener('abort', () => { reject(new Error('withdrawn')) })
      void open.promise.then(resolve)
    }))
    const ask = createCodeGrantAsker({ plan: (origin) => planOf(origin, [entry('ETH_NET_0_1', ['read'])]), show, watch })

    const shown = ask(ORIGIN, asked, caller, new AbortController().signal)
    const waiting = ask(ORIGIN, asked, caller, new AbortController().signal)
    await tick()
    watches[1]?.controller.abort()
    await expect(waiting).rejects.toMatchObject({ code: 'closed' })
    watches[0]?.controller.abort()
    await expect(shown).rejects.toMatchObject({ code: 'closed' })
    expect(watches.map((one) => one.dispose.mock.calls.length)).toEqual([1, 1])
  })

  it('refuses at once when the page had left before its turn came, without asking the broker anything', async () => {
    const plan = vi.fn()
    const gone = new AbortController()
    gone.abort()
    const ask = createCodeGrantAsker({ plan, show: async () => allow, watch: () => ({ signal: gone.signal, dispose: () => {} }) })
    await expect(ask(ORIGIN, asked, caller, new AbortController().signal)).rejects.toMatchObject({ code: 'closed' })
    expect(plan).not.toHaveBeenCalled()
  })

  it('passes the failure of the question on as it is, or as unavailable when it was no failure of ours', async () => {
    const closed = Object.assign(new Error('closed'), { code: 'closed' })
    const plan = (origin: string): CodeGrantPlan => planOf(origin, [entry('ETH_NET_0_1', ['read'])])
    await expect(createCodeGrantAsker({ plan, show: async () => { throw closed } })(ORIGIN, asked, caller, new AbortController().signal)).rejects.toMatchObject({ code: 'closed' })
    await expect(createCodeGrantAsker({ plan, show: async () => { throw new Error('window gone') } })(ORIGIN, asked, caller, new AbortController().signal)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('lets a later question run after one that failed', async () => {
    let calls = 0
    const show: CodeGrantShow = async () => { calls += 1; if (calls === 1) throw new Error('boom'); return allow }
    const ask = createCodeGrantAsker({ plan: (origin) => planOf(origin, [entry('ETH_NET_0_1', ['read'])]), show })
    await expect(ask(ORIGIN, asked, caller, new AbortController().signal)).rejects.toBeInstanceOf(Error)
    expect(await ask(ORIGIN, asked, caller, new AbortController().signal)).toBe(allow)
  })
})

describe('createCodeGrantAsker: a question from a page nobody sees', () => {
  const plan = (origin: string): CodeGrantPlan => planOf(origin, [entry('ETH_NET_0_1', ['read'])])
  const hidden: CodeGrantCaller = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 'forked child' }) }
  const appTab: CodeGrantCaller = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 'app tab' }) }

  it('is shown in the tab of the site that asked, and that tab is a page it watches, with the hidden page, so it ends with either', async () => {
    const show = vi.fn<CodeGrantShow>(async () => allow)
    const watched: CodeGrantCaller[] = []
    const watch = (one: CodeGrantCaller): { signal: AbortSignal, dispose: () => void } => { watched.push(one); return { signal: new AbortController().signal, dispose: () => {} } }
    const inTab = vi.fn((_origin: string, one: CodeGrantCaller): CodeGrantCaller | undefined => one === hidden ? appTab : one)

    await createCodeGrantAsker({ plan, show, watch, inTab })(ORIGIN, asked, hidden, new AbortController().signal)

    expect(inTab).toHaveBeenCalledWith(ORIGIN, hidden)
    expect(show.mock.calls[0]?.[2]).toBe(appTab)
    expect(watched).toEqual([appTab, hidden])
  })

  it('withdraws the question when the hidden page that asked dies while the app\'s tab stays', async () => {
    const hostGone = new AbortController()
    const watch = (one: CodeGrantCaller): { signal: AbortSignal, dispose: () => void } => ({ signal: one === hidden ? hostGone.signal : new AbortController().signal, dispose: () => {} })
    const show: CodeGrantShow = (_origin, _plan, _caller, signal) => new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('withdrawn')) }) })
    const pending = createCodeGrantAsker({ plan, show, watch, inTab: () => appTab })(ORIGIN, asked, hidden, new AbortController().signal)
    await tick()
    hostGone.abort()
    await expect(pending).rejects.toMatchObject({ code: 'closed' })
  })

  it('hands the sheet that follows an allow the same tab', async () => {
    const afterAllow = vi.fn()
    await createCodeGrantAsker({ plan, show: async () => allow, afterAllow, inTab: () => appTab, defer: (run) => { run() } })(ORIGIN, asked, hidden, new AbortController().signal)
    await tick()
    expect(afterAllow).toHaveBeenCalledExactlyOnceWith(ORIGIN, ['ETH_NET_0_1'], appTab)
  })

  it('is refused closed, with nothing shown, planned or watched, when the site has no tab open', async () => {
    const show = vi.fn<CodeGrantShow>(async () => allow)
    const planned = vi.fn(plan)
    const watch = vi.fn()
    const ask = createCodeGrantAsker({ plan: planned, show, watch, inTab: () => undefined })
    await expect(ask(ORIGIN, asked, hidden, new AbortController().signal)).rejects.toMatchObject({ code: 'closed' })
    expect(show).not.toHaveBeenCalled()
    expect(planned).not.toHaveBeenCalled()
    expect(watch).not.toHaveBeenCalled()
  })

  it('leaves a caller that is a tab as it is', async () => {
    const show = vi.fn<CodeGrantShow>(async () => allow)
    await createCodeGrantAsker({ plan, show, inTab: (_origin, one) => one })(ORIGIN, asked, appTab, new AbortController().signal)
    expect(show.mock.calls[0]?.[2]).toBe(appTab)
  })
})

describe('createCodeGrantAsker: after an allow', () => {
  const plan = (origin: string): CodeGrantPlan => planOf(origin, [entry('ETH_NET_0_1', ['read'])])
  const waiting: Array<() => void> = []
  const defer = (run: () => void): void => { waiting.push(run) }

  it('hands the answer back first, and runs the hook only when what was queued has run, for the codes allowed', async () => {
    const afterAllow = vi.fn()
    waiting.length = 0
    const given: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }, { code: 'XMR_0_1', groups: [] }] }
    const answer = await createCodeGrantAsker({ plan, show: async () => given, afterAllow, defer })(ORIGIN, asked, caller, new AbortController().signal)

    expect(answer).toBe(given)
    expect(afterAllow).not.toHaveBeenCalled()
    expect(waiting).toHaveLength(1)
    waiting[0]?.()
    await tick()
    expect(afterAllow).toHaveBeenCalledExactlyOnceWith(ORIGIN, ['ETH_NET_0_1'], caller)
  })

  it('runs after the turn of the site is free, so the sheet never holds the next question back', async () => {
    waiting.length = 0
    const hook = vi.fn(async () => await new Promise<void>(() => {}))
    const ask = createCodeGrantAsker({ plan, show: async () => allow, afterAllow: hook, defer })
    await ask(ORIGIN, asked, caller, new AbortController().signal)
    waiting[0]?.()
    expect(await ask(ORIGIN, asked, caller, new AbortController().signal)).toBe(allow)
  })

  it('runs for no answer that allowed nothing: Not now, a question with nothing left, and no group left on', async () => {
    const afterAllow = vi.fn()
    waiting.length = 0
    const notNow = createCodeGrantAsker({ plan, show: async () => ({ decision: 'not-now', groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] }), afterAllow, defer })
    const nothingLeft = createCodeGrantAsker({ plan: (origin) => planOf(origin, [entry('ETH_NET_0_1', ['read'])], false), show: async () => allow, afterAllow, defer })
    const noneOn = createCodeGrantAsker({ plan, show: async () => ({ decision: 'remembered', groups: [{ code: 'ETH_NET_0_1', groups: [] }] }), afterAllow, defer })
    for (const ask of [notNow, nothingLeft, noneOn]) await ask(ORIGIN, asked, caller, new AbortController().signal)
    expect(waiting).toHaveLength(0)
    expect(afterAllow).not.toHaveBeenCalled()
  })

  it('does not run for a question that was withdrawn', async () => {
    const afterAllow = vi.fn()
    waiting.length = 0
    const gone = new AbortController()
    gone.abort()
    const ask = createCodeGrantAsker({ plan, show: async () => allow, afterAllow, defer, watch: () => ({ signal: gone.signal, dispose: () => {} }) })
    await expect(ask(ORIGIN, asked, caller, new AbortController().signal)).rejects.toMatchObject({ code: 'closed' })
    expect(waiting).toHaveLength(0)
  })

  it('does not let a failing hook reach the page: the answer is already its own', async () => {
    waiting.length = 0
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ask = createCodeGrantAsker({ plan, show: async () => allow, afterAllow: () => { throw new Error('sheet failed') }, defer })
    expect(await ask(ORIGIN, asked, caller, new AbortController().signal)).toBe(allow)
    waiting[0]?.()
    await tick()
    expect(logged).toHaveBeenCalledOnce()
    logged.mockRestore()
  })

  it('runs after the next macrotask when nothing else defers it', async () => {
    const afterAllow = vi.fn()
    await createCodeGrantAsker({ plan, show: async () => allow, afterAllow })(ORIGIN, asked, caller, new AbortController().signal)
    expect(afterAllow).not.toHaveBeenCalled()
    await tick()
    await tick()
    expect(afterAllow).toHaveBeenCalledOnce()
  })
})
