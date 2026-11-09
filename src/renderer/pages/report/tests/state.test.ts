import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrivonInternal } from '../../shared/bridge.js'
import type { AdapterProbe } from '../../shared/webgpu-probe.js'
import { PREVIEW_DELAY_MS, ReportState } from '../state.js'
import type { DraftStore } from '../state.js'

interface Call { type: string, choices?: Record<string, unknown>, adapter?: unknown }

function bridge (info: Record<string, unknown>, previews: Array<() => Promise<unknown>>): { bridge: OrivonInternal, calls: Call[] } {
  const calls: Call[] = []
  let index = 0
  return {
    calls,
    bridge: {
      page: 'report',
      platform: 'linux',
      onEvent: () => () => {},
      request: async (_domain, command) => {
        const { type, choices, adapter } = command as Call
        calls.push({ type, ...(choices === undefined ? {} : { choices: JSON.parse(JSON.stringify(choices)) as Record<string, unknown> }), ...(adapter === undefined ? {} : { adapter }) })
        if (type === 'state') return info
        if (type === 'preview') { const next = previews[Math.min(index, previews.length - 1)]; index += 1; return await next?.() }
        return undefined
      }
    }
  }
}

const CRASH_ROW = { id: '0123456789abcdef', kind: 'renderer', at: '2026-10-07T11:00:00Z', process: 'tab', reason: 'crashed', hasPage: true, dumpBytes: 4, reported: false }
const PROBLEM_ROW = { id: '89abcdef01234567', area: 'ipfs-node', summary: 'The IPFS node did not start.', at: '2026-10-07T10:30:00Z', lastAt: '2026-10-07T10:45:00Z', count: 3 }
const INFO = { private: false, limits: { description: 100, contact: 10 }, crashes: [], problems: [], sent: [] }
const WITH_BOTH = { ...INFO, crashes: [CRASH_ROW], problems: [PROBLEM_ROW] }
const READY = async (): Promise<unknown> => ({ text: '{}', sendable: true, bytes: 2 })

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the WebGPU reading', () => {
  const load = async (probe: AdapterProbe): Promise<Call | undefined> => {
    const { bridge: b, calls } = bridge(INFO, [READY])
    await new ReportState(b, undefined, async () => probe).load(null)
    return calls.find((call) => call.type === 'state')
  }

  it('is asked for by the form and sent with the request for the facts, as the outcome and nothing of the adapter', async () => {
    expect(await load({ kind: 'adapter', vendor: 'intel', architecture: 'xe' })).toEqual({ type: 'state', adapter: { kind: 'adapter' } })
    expect(await load({ kind: 'none' })).toEqual({ type: 'state', adapter: { kind: 'none' } })
    expect(await load({ kind: 'no-api' })).toEqual({ type: 'state', adapter: { kind: 'no-api' } })
  })

  it('is left out when the browser did not answer in time, and the form still loads', async () => {
    expect(await load({ kind: 'unread' })).toEqual({ type: 'state' })
  })
})

describe('a private session', () => {
  it('starts with the log unticked, and a normal one with it ticked', async () => {
    const priv = new ReportState(bridge({ ...INFO, private: true }, [READY]).bridge)
    await priv.load(null)
    expect(priv.choices.log).toBe(false)
    const open = new ReportState(bridge(INFO, [READY]).bridge)
    await open.load(null)
    expect(open.choices.log).toBe(true)
  })

  it('keeps the person\'s own tick when the form loads again', async () => {
    const state = new ReportState(bridge({ ...INFO, private: true }, [READY]).bridge)
    await state.load(null)
    state.choices.log = true
    await state.load(null)
    expect(state.choices.log).toBe(true)
  })
})

describe('Send', () => {
  it('waits for the preview of the present choices: not while the delay runs, not while it is being asked', async () => {
    let answer: (value: unknown) => void = () => {}
    const slow = async (): Promise<unknown> => await new Promise((resolve) => { answer = resolve })
    const state = new ReportState(bridge(INFO, [READY, slow]).bridge)
    await state.load(null)
    expect(state.canSend).toBe(true)
    state.set({ description: 'x' })
    expect(state.canSend).toBe(false)
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS)
    expect(state.canSend).toBe(false)
    answer({ text: '{"x":1}', sendable: true, bytes: 7 })
    await vi.advanceTimersByTimeAsync(0)
    expect(state.canSend).toBe(true)
    expect(state.preview?.bytes).toBe(7)
  })

  it('does not go while a preview is pending, even when called directly', async () => {
    const harness = bridge(INFO, [READY])
    const state = new ReportState(harness.bridge)
    await state.load(null)
    state.set({ description: 'x' })
    await state.send()
    expect(harness.calls.some((call) => call.type === 'send')).toBe(false)
  })
})

describe('the address of the page', () => {
  it('names a crash or a problem to start on, and nothing else', () => {
    expect(ReportState.chosenOfPath('/crash/0123456789abcdef')).toEqual({ kind: 'crash', id: '0123456789abcdef' })
    expect(ReportState.chosenOfPath('/problem/89abcdef01234567/')).toEqual({ kind: 'problem', id: '89abcdef01234567' })
    for (const path of ['/', '', '/crash', '/problem/', '/problems/89abcdef01234567', '/sent/89abcdef01234567']) expect(ReportState.chosenOfPath(path), path).toBeNull()
  })
})

describe('a crash or a problem to start on', () => {
  it('chooses the crash the address names, and leaves the problem unchosen', async () => {
    const state = new ReportState(bridge(WITH_BOTH, [READY]).bridge)
    await state.load({ kind: 'crash', id: CRASH_ROW.id })
    expect(state.choices).toMatchObject({ crashId: CRASH_ROW.id, problemId: null })
    expect(state.crash?.id).toBe(CRASH_ROW.id)
    expect(state.problem).toBeUndefined()
  })

  it('chooses the problem the address names, and leaves the crash unchosen', async () => {
    const state = new ReportState(bridge(WITH_BOTH, [READY]).bridge)
    await state.load({ kind: 'problem', id: PROBLEM_ROW.id })
    expect(state.choices).toMatchObject({ crashId: null, problemId: PROBLEM_ROW.id })
    expect(state.problem?.summary).toBe('The IPFS node did not start.')
    expect(state.crash).toBeUndefined()
  })

  it('opens with nothing chosen when the address names one the page was not told of, or one of the other kind', async () => {
    for (const preselect of [{ kind: 'problem', id: 'ffffffffffffffff' }, { kind: 'crash', id: PROBLEM_ROW.id }, { kind: 'problem', id: CRASH_ROW.id }] as const) {
      const state = new ReportState(bridge(WITH_BOTH, [READY]).bridge)
      await state.load(preselect)
      expect(state.choices, preselect.id).toMatchObject({ crashId: null, problemId: null })
    }
  })

  it('asks for the preview of the problem chosen', async () => {
    const harness = bridge(WITH_BOTH, [READY])
    const state = new ReportState(harness.bridge)
    await state.load({ kind: 'problem', id: PROBLEM_ROW.id })
    expect(harness.calls.filter((call) => call.type === 'preview').at(-1)?.choices).toMatchObject({ crashId: null, problemId: PROBLEM_ROW.id })
  })
})

describe('the problem list', () => {
  it('has choosing a problem clear the crash, and choosing a crash clear the problem', async () => {
    const state = new ReportState(bridge(WITH_BOTH, [READY]).bridge)
    await state.load(null)
    state.set({ crashId: CRASH_ROW.id })
    state.set({ problemId: PROBLEM_ROW.id })
    expect(state.choices).toMatchObject({ crashId: null, problemId: PROBLEM_ROW.id })
    state.set({ crashId: CRASH_ROW.id })
    expect(state.choices).toMatchObject({ crashId: CRASH_ROW.id, problemId: null })
  })

  it('has choosing nothing clear both, and leaves a change of another box alone', async () => {
    const state = new ReportState(bridge(WITH_BOTH, [READY]).bridge)
    await state.load({ kind: 'problem', id: PROBLEM_ROW.id })
    state.set({ description: 'x' })
    expect(state.choices.problemId).toBe(PROBLEM_ROW.id)
    state.set({ crashId: null, problemId: null })
    expect(state.choices).toMatchObject({ crashId: null, problemId: null })
  })

  it('unticks the boxes only a crash has when a problem is chosen in its place', async () => {
    const state = new ReportState(bridge(WITH_BOTH, [READY]).bridge)
    await state.load(null)
    state.set({ crashId: CRASH_ROW.id, page: true, dump: true })
    expect(state.choices).toMatchObject({ page: true, dump: true })
    state.set({ problemId: PROBLEM_ROW.id })
    expect(state.choices).toMatchObject({ page: false, dump: false })
  })
})

describe('the words typed into the form', () => {
  function store (): DraftStore & { items: Map<string, string> } {
    const items = new Map<string, string>()
    return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) }, removeItem: (key) => { items.delete(key) } }
  }

  it('come back when the page loads again in the same tab, at another failure', async () => {
    const kept = store()
    const before = new ReportState(bridge(WITH_BOTH, [READY]).bridge, kept)
    await before.load(null)
    before.set({ description: 'It froze when I opened the wallet.', contact: 'me@x' })
    const after = new ReportState(bridge(WITH_BOTH, [READY]).bridge, kept)
    await after.load({ kind: 'problem', id: PROBLEM_ROW.id })
    expect(after.choices).toMatchObject({ description: 'It froze when I opened the wallet.', contact: 'me@x', problemId: PROBLEM_ROW.id })
  })

  it('go once the report is sent, and the contact stays', async () => {
    const kept = store()
    const { bridge: sending } = bridge(INFO, [READY])
    const report = new ReportState({ ...sending, request: async (domain, command) => (command as Call).type === 'send' ? { ok: true, reportId: 'r1', sent: [] } : await sending.request(domain, command) }, kept)
    await report.load(null)
    report.set({ description: 'words', contact: 'me@x' })
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS)
    await report.send()
    expect(new ReportState(sending, kept).choices).toMatchObject({ description: '', contact: 'me@x' })
  })

  it('leave nothing kept once both boxes are empty, and a store holding something else is read as empty', () => {
    const kept = store()
    const report = new ReportState(bridge(INFO, [READY]).bridge, kept)
    report.set({ description: 'x' })
    report.set({ description: '' })
    expect(kept.items.size).toBe(0)
    kept.items.set('report-draft', '{"description":7')
    expect(new ReportState(bridge(INFO, [READY]).bridge, kept).choices.description).toBe('')
    kept.items.set('report-draft', '{"description":7}')
    expect(new ReportState(bridge(INFO, [READY]).bridge, kept).choices.description).toBe('')
  })
})

describe('the AI agent\'s last task', () => {
  const KEPT = { ...INFO, agent: { installed: false, task: true } }

  it('starts unticked, whatever the agent kept', async () => {
    const state = new ReportState(bridge(KEPT, [READY]).bridge)
    await state.load(null)
    expect(state.choices.agentTask).toBe(false)
  })

  it('is sent to main as a choice and asked for again in each preview', async () => {
    const { bridge: b, calls } = bridge(KEPT, [READY])
    const state = new ReportState(b)
    await state.load(null)
    state.set({ agentTask: true })
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS + 1)
    expect(calls.filter((call) => call.type === 'preview').at(-1)?.choices?.['agentTask']).toBe(true)
  })

  it('shows what main said would be added, as main said it', async () => {
    const state = new ReportState(bridge(KEPT, [async () => ({ text: '{}', sendable: true, bytes: 2, agentTask: '--- AI agent task, included by you ---' })]).bridge)
    await state.load(null)
    expect(state.preview?.agentTask).toBe('--- AI agent task, included by you ---')
  })

  it('cannot stay ticked when the agent kept no task, or when the form could not be loaded', async () => {
    const none = new ReportState(bridge({ ...INFO, agent: { installed: false, task: false } }, [READY]).bridge)
    none.set({ agentTask: true })
    await none.load(null)
    expect(none.choices.agentTask).toBe(false)
    const missing = new ReportState(bridge(INFO, [READY]).bridge)
    missing.set({ agentTask: true })
    await missing.load(null)
    expect(missing.choices.agentTask).toBe(false)
  })

  it('is unticked again once the report is sent: each report is its own consent', async () => {
    const { bridge: b } = bridge(KEPT, [READY])
    const sending: OrivonInternal = { ...b, request: async (domain, command) => (command as Call).type === 'send' ? { ok: true, reportId: 'a'.repeat(32), sent: [] } : await b.request(domain, command) }
    const state = new ReportState(sending)
    await state.load(null)
    state.set({ agentTask: true, description: 'It broke' })
    await vi.advanceTimersByTimeAsync(PREVIEW_DELAY_MS + 1)
    await state.send()
    expect(state.outcome).toEqual({ kind: 'sent', reportId: 'a'.repeat(32) })
    expect(state.choices.agentTask).toBe(false)
  })

  it('is not kept in the draft that survives a reload', async () => {
    const store = new Map<string, string>()
    const drafts: DraftStore = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, value) }, removeItem: (key) => { store.delete(key) } }
    const state = new ReportState(bridge(KEPT, [READY]).bridge, drafts)
    await state.load(null)
    state.set({ agentTask: true, description: 'words' })
    const again = new ReportState(bridge(KEPT, [READY]).bridge, drafts)
    expect(again.choices).toMatchObject({ description: 'words', agentTask: false })
  })
})
