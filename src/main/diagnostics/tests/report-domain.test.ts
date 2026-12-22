import type { WebContents } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import type { CrashRecord } from '../crash-records.js'
import type { LastTask } from '../../../packages/agent/integration/last-task.js'
import { TASK_BEGIN } from '../agent-task-text.js'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { wireBody } from '../report-payload.js'
import { reportDomain } from '../report-domain.js'
import { forgetSecrets, noteSecret } from '../secret-scrub.js'
import type { ReportDeps, TestKind } from '../report-domain.js'
import type { SentReport } from '../sent-reports.js'
import { CRASH, FACTS, OTHER_PROBLEM, PROBLEM } from './report-fixtures.js'

const caller = (id = 5): { page: 'report', contents: WebContents } => ({ page: 'report', contents: { id } as WebContents })
const PINNED = `2026-10-07T10:45:00.000Z WARN [problem ${PROBLEM.id}] ipfs-node: The IPFS node did not start. (exit-1)`
const DUMP = { path: '/x/a.dmp', mtimeMs: Date.parse('2026-10-07T11:00:10Z'), bytes: 4 }

interface Harness {
  deps: ReportDeps
  posts: Array<{ url: string, body: string }>
  copied: string[]
  sent: SentReport[]
  reported: Array<[string, string | undefined]>
  tests: Array<[TestKind, number]>
  ids: string[]
  dumpReads: number
  taskReads: number
  task: LastTask | null
  status: { code: number | 'throw' }
  handle: (command: unknown, id?: number) => Promise<Record<string, unknown>>
}

function setup (overrides: Partial<ReportDeps> = {}): Harness {
  const harness = { posts: [], copied: [], sent: [], reported: [], tests: [], ids: [], dumpReads: 0, taskReads: 0, task: null, status: { code: 204 } } as unknown as Harness
  let counter = 0
  const records: CrashRecord[] = [CRASH]
  harness.deps = {
    isPrivate: false,
    version: '0.1.0',
    home: '/home/ann',
    ignoreCase: false,
    crashes: {
      crashes: () => records,
      crash: (id) => records.find((record) => record.id === id),
      dumpOf: (record) => record.id === CRASH.id ? DUMP : undefined,
      markReported: (id, reportId) => { harness.reported.push([id, reportId]) }
    },
    sent: {
      all: () => [...harness.sent].reverse(),
      add: (entry) => { harness.sent.push(entry) },
      remove: (reportId) => { harness.sent = harness.sent.filter((entry) => entry.reportId !== reportId) }
    },
    diagnostics: async (adapter) => buildDiagnostics(FACTS, adapter),
    problemLine: (id) => id === PROBLEM.id ? PINNED : undefined,
    logSource: (crash) => crash === undefined ? 'current' : 'previous',
    logLines: (source) => source === 'current' ? ['line one'] : ['line one', 'crash log'],
    readDump: () => { harness.dumpReads += 1; return 'AAECAw==' },
    agentTask: async () => { harness.taskReads += 1; return harness.task },
    isFoundHost: () => false,
    integrationDetails: () => [],
    newReportId: () => { counter += 1; const id = counter.toString(16).padStart(32, '0'); harness.ids.push(id); return id },
    post: async (url, body) => {
      harness.posts.push({ url, body })
      if (harness.status.code === 'throw') throw new Error('offline')
      return { status: harness.status.code }
    },
    base: () => 'http://127.0.0.1:1/v1/',
    now: () => Date.parse('2026-10-07T12:00:00Z'),
    copy: (text) => { harness.copied.push(text) },
    openNotice: vi.fn(),
    runTest: (kind, page) => { harness.tests.push([kind, page.id]) },
    ...overrides
  }
  const domain = reportDomain(harness.deps)
  harness.handle = async (command, id) => await domain.handle(command, caller(id)) as Record<string, unknown>
  return harness
}

const CHOICES = { crashId: CRASH.id, problemId: null, description: 'It crashed', contact: '', diagnostics: true, log: true, page: false, dump: false, agentTask: false }

describe('the report domain', () => {
  it('is for the report page only', () => {
    expect(reportDomain(setup().deps).pages).toEqual(['report'])
  })

  it('answers its state with the crashes, what each can carry, and the sent list', async () => {
    const h = setup()
    h.sent.push({ reportId: 'a'.repeat(32), at: '2026-10-06T10:00:00Z', summary: 'before' })
    const state = await h.handle({ type: 'state' })
    expect(state).toMatchObject({ private: false, limits: { description: 10_000, contact: 254 } })
    expect(state['crashes']).toEqual([{ id: CRASH.id, kind: 'renderer', at: CRASH.at, process: 'tab', reason: 'crashed', hasPage: true, dumpBytes: 4, reported: false }])
    expect(state['sent']).toHaveLength(1)
  })

  it('lists the problems noted in this run, newest first, with the words shown and how often, and nothing else about them', async () => {
    const state = await setup().handle({ type: 'state' })
    expect(state['problems']).toEqual([
      { id: PROBLEM.id, area: 'ipfs-node', summary: 'The IPFS node did not start.', at: PROBLEM.at, lastAt: PROBLEM.lastAt, count: 3 },
      { id: OTHER_PROBLEM.id, area: 'update', summary: 'The update could not be checked.', at: OTHER_PROBLEM.at, lastAt: OTHER_PROBLEM.lastAt, count: 1 }
    ])
  })

  it('previews the literal report, which is what is then sent', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const preview = await h.handle({ type: 'preview', choices: CHOICES })
    expect(preview['sendable']).toBe(true)
    expect(JSON.parse(preview['text'] as string)).toMatchObject({ schema: 1, description: 'It crashed', crash: { kind: 'renderer' }, log: ['line one', 'crash log'], page: null, dump: null })
    const sent = await h.handle({ type: 'send', choices: CHOICES })
    expect(sent['ok']).toBe(true)
    expect(JSON.parse(h.posts[0]?.body ?? '')).toEqual(JSON.parse(preview['text'] as string))
    expect(h.posts[0]?.url).toBe('http://127.0.0.1:1/v1/report')
  })

  it('shows the dump as its size in the preview, and puts its bytes on the wire only when ticked', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const withDump = { ...CHOICES, dump: true }
    expect((await h.handle({ type: 'preview', choices: withDump }))['text']).toContain('<4 bytes of binary>')
    await h.handle({ type: 'send', choices: withDump })
    expect(JSON.parse(h.posts[0]?.body ?? '').dump).toEqual({ base64: 'AAECAw==', bytes: 4 })
  })

  it('keeps the domain of an address under one found for a proxy in the log, as the browser holds the record when the report is made', async () => {
    const line = 'could not open http://key.a-found-domain-longer-than-any-kind-of-site/forum?id=7'
    const log = async (isFoundHost: (host: string) => boolean): Promise<unknown> => {
      const h = setup({ logLines: () => [line], isFoundHost })
      await h.handle({ type: 'state' })
      return JSON.parse((await h.handle({ type: 'preview', choices: CHOICES }))['text'] as string).log
    }
    expect(await log((host) => host.endsWith('.a-found-domain-longer-than-any-kind-of-site'))).toEqual(['could not open http://••••.a-found-domain-longer-than-any-kind-of-site/••••'])
    expect(await log(() => false)).toEqual(['could not open http://••••/••••'])
  })

  it('uses the facts and the log of the moment the page asked for its state, not later ones', async () => {
    let lines = ['first']
    const h = setup({ logLines: () => lines })
    await h.handle({ type: 'state' })
    expect(JSON.parse((await h.handle({ type: 'preview', choices: CHOICES }))['text'] as string).log).toEqual(['first'])
    lines = ['first', 'later']
    expect(JSON.parse((await h.handle({ type: 'preview', choices: CHOICES }))['text'] as string).log).toEqual(['first'])
    await h.handle({ type: 'state' })
    expect(JSON.parse((await h.handle({ type: 'preview', choices: CHOICES }))['text'] as string).log).toEqual(['first', 'later'])
  })

  it('refuses to send without a description, and sends nothing', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    expect(await h.handle({ type: 'send', choices: { ...CHOICES, description: '  ' } })).toMatchObject({ ok: false, why: 'empty' })
    expect(h.posts).toEqual([])
  })

  it('ignores a crash id it does not hold', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const preview = await h.handle({ type: 'preview', choices: { ...CHOICES, crashId: 'ffffffffffffffff' } })
    expect(JSON.parse(preview['text'] as string).crash).toBeNull()
  })

  it('records the sent report, marks the crash as reported, and starts the next report on a new id', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const first = await h.handle({ type: 'send', choices: CHOICES })
    expect(h.sent).toEqual([{ reportId: first['reportId'], at: '2026-10-07T12:00:00Z', crashId: CRASH.id, summary: 'It crashed' }])
    expect(h.reported).toEqual([[CRASH.id, first['reportId']]])
    await h.handle({ type: 'state' })
    const second = await h.handle({ type: 'send', choices: CHOICES })
    expect(second['reportId']).not.toBe(first['reportId'])
  })

  it('keeps the report id across a failed send of the same text, so the server counts it once', async () => {
    const h = setup()
    h.status.code = 'throw'
    await h.handle({ type: 'state' })
    expect(await h.handle({ type: 'send', choices: CHOICES })).toMatchObject({ ok: false, why: 'offline' })
    h.status.code = 204
    const retry = await h.handle({ type: 'send', choices: CHOICES })
    expect(JSON.parse(h.posts[0]?.body ?? '').reportId).toBe(JSON.parse(h.posts[1]?.body ?? '').reportId)
    expect(retry['ok']).toBe(true)
    expect(h.sent).toHaveLength(1)
  })

  it('uses a new report id when the text changed after a failure, since the server would drop the edit as a repeat', async () => {
    const h = setup()
    h.status.code = 503
    await h.handle({ type: 'state' })
    expect(await h.handle({ type: 'send', choices: CHOICES })).toMatchObject({ ok: false, why: 'server-full' })
    h.status.code = 204
    await h.handle({ type: 'send', choices: { ...CHOICES, description: 'It crashed, and then it hung' } })
    expect(JSON.parse(h.posts[0]?.body ?? '').reportId).not.toBe(JSON.parse(h.posts[1]?.body ?? '').reportId)
  })

  it('tells the person why a send failed, in words, and keeps nothing as sent', async () => {
    const h = setup()
    h.status.code = 413
    await h.handle({ type: 'state' })
    const reply = await h.handle({ type: 'send', choices: CHOICES })
    expect(reply).toMatchObject({ ok: false, why: 'too-large' })
    expect(String(reply['text'])).toContain('without the crash dump')
    expect(h.sent).toEqual([])
    expect(h.reported).toEqual([])
  })

  it('deletes a sent report from the server and from the list, and unmarks its crash', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const sent = await h.handle({ type: 'send', choices: CHOICES })
    const reply = await h.handle({ type: 'erase', reportId: sent['reportId'] })
    expect(reply).toMatchObject({ ok: true, sent: [] })
    expect(h.posts.at(-1)?.url).toBe('http://127.0.0.1:1/v1/report-erase')
    expect(JSON.parse(h.posts.at(-1)?.body ?? '')).toEqual({ schema: 1, reportId: sent['reportId'] })
    expect(h.reported.at(-1)).toEqual([CRASH.id, undefined])
  })

  it('keeps a sent report in the list when the server could not be reached for its deletion', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const sent = await h.handle({ type: 'send', choices: CHOICES })
    h.status.code = 'throw'
    expect(await h.handle({ type: 'erase', reportId: sent['reportId'] })).toMatchObject({ ok: false })
    expect(h.sent).toHaveLength(1)
  })

  it('refuses to erase an id that is not 32 hex characters, without a request', async () => {
    const h = setup()
    expect(await h.handle({ type: 'erase', reportId: '../x' })).toEqual({ ok: false })
    expect(h.posts).toEqual([])
  })

  it('copies the report as text to the clipboard, minus the contact', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    await h.handle({ type: 'copy', choices: { ...CHOICES, contact: 'ann@example.org' } })
    expect(h.copied).toHaveLength(1)
    expect(h.copied[0]).toContain('It crashed')
    expect(h.copied[0]).not.toContain('ann@example.org')
  })

  it('copies the ID of a report that was sent, and nothing else the page names', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const sent = await h.handle({ type: 'send', choices: CHOICES })
    expect(await h.handle({ type: 'copyId', reportId: sent['reportId'] })).toEqual({ ok: true })
    expect(h.copied).toEqual([sent['reportId']])
    expect(await h.handle({ type: 'copyId', reportId: 'rm -rf' })).toEqual({ ok: false })
    expect(h.copied).toHaveLength(1)
  })

  it('runs only the three tests it knows, for the page that asked', async () => {
    const h = setup()
    for (const kind of ['renderer', 'main-error', 'main-native']) expect(await h.handle({ type: 'test', kind }, 9)).toEqual({ ok: true })
    expect(await h.handle({ type: 'test', kind: 'format-disk' }, 9)).toBeUndefined()
    expect(h.tests).toEqual([['renderer', 9], ['main-error', 9], ['main-native', 9]])
  })

  it('opens the notice, and answers nothing to an unknown request', async () => {
    const h = setup()
    expect(await h.handle({ type: 'notice' }, 3)).toEqual({ ok: true })
    expect(vi.mocked(h.deps.openNotice).mock.calls[0]?.[0].id).toBe(3)
    expect(await h.handle({ type: 'nope' })).toBeUndefined()
    expect(await h.handle('text')).toBeUndefined()
  })
})

describe('what a preview costs', () => {
  it('never reads the dump to preview or copy, and its size is what the sent body measures', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const withDump = { ...CHOICES, dump: true }
    const preview = await h.handle({ type: 'preview', choices: withDump })
    await h.handle({ type: 'copy', choices: withDump })
    expect(h.dumpReads).toBe(0)
    await h.handle({ type: 'send', choices: withDump })
    expect(h.dumpReads).toBe(1)
    expect(preview['bytes']).toBe(Buffer.byteLength(h.posts[0]?.body ?? ''))
  })

  it('measures the base64 of a dump whose size is not a multiple of three', async () => {
    for (const bytes of [1, 2, 3, 4, 5, 1000]) {
      const dumpOf = { path: '/x/a.dmp', mtimeMs: DUMP.mtimeMs, bytes }
      const h = setup()
      h.deps = { ...h.deps, crashes: { ...h.deps.crashes, dumpOf: () => dumpOf }, readDump: () => Buffer.alloc(bytes, 7).toString('base64') }
      const domain = reportDomain(h.deps)
      const handle = async (command: unknown): Promise<Record<string, unknown>> => await domain.handle(command, caller()) as Record<string, unknown>
      await handle({ type: 'state' })
      const preview = await handle({ type: 'preview', choices: { ...CHOICES, dump: true } })
      await handle({ type: 'send', choices: { ...CHOICES, dump: true } })
      expect(preview['bytes']).toBe(Buffer.byteLength(wireBody(JSON.parse(h.posts[0]?.body ?? ''))))
    }
  })
})

describe('the facts of a page', () => {
  it('are asked for once when two requests arrive together', async () => {
    let asked = 0
    const h = setup({ diagnostics: async () => { asked += 1; await new Promise((resolve) => setTimeout(resolve, 5)); return buildDiagnostics(FACTS) } })
    await Promise.all([h.handle({ type: 'preview', choices: CHOICES }, 8), h.handle({ type: 'preview', choices: CHOICES }, 8), h.handle({ type: 'copy', choices: CHOICES }, 8)])
    expect(asked).toBe(1)
  })
})

describe('the WebGPU reading of a page', () => {
  const WORKING = { ...FACTS, gpuStatus: { webgpu: 'enabled', webgpu_on_vk_via_gl_interop: 'enabled', gpu_compositing: 'enabled' } }
  const webgpuOf = async (h: ReturnType<typeof setup>, id: number): Promise<unknown> => {
    const { text } = await h.handle({ type: 'preview', choices: CHOICES }, id) as { text: string }
    return (JSON.parse(text) as { diagnostics: { gpu: { webgpu: unknown } } }).diagnostics.gpu.webgpu
  }

  it('is taken with the request for the state, and puts what the page saw into the report', async () => {
    const h = setup({ diagnostics: async (adapter) => buildDiagnostics(WORKING, adapter) })
    await h.handle({ type: 'state', adapter: { kind: 'adapter', vendor: 'ignored' } }, 3)
    expect(await webgpuOf(h, 3)).toEqual({ state: 'available', reason: 'adapter' })
  })

  it('is believed only when it is one of the three outcomes', async () => {
    const h = setup({ diagnostics: async (adapter) => buildDiagnostics(WORKING, adapter) })
    await h.handle({ type: 'state', adapter: { kind: 'working' } }, 3)
    expect(await webgpuOf(h, 3)).toEqual({ state: 'unknown', reason: 'unknown' })
  })

  it('is kept for the facts taken again after a send, and replaced by the next request for the state', async () => {
    const h = setup({ diagnostics: async (adapter) => buildDiagnostics(WORKING, adapter) })
    await h.handle({ type: 'state', adapter: { kind: 'none' } }, 3)
    await h.handle({ type: 'send', choices: CHOICES }, 3)
    expect(await webgpuOf(h, 3)).toEqual({ state: 'unavailable', reason: 'no-adapter' })
    await h.handle({ type: 'state' }, 3)
    expect(await webgpuOf(h, 3)).toEqual({ state: 'unknown', reason: 'unknown' })
  })
})

describe('the logs of a page', () => {
  it('are kept by where they come from, not by the crash, and read once each', async () => {
    const reads: string[] = []
    const other = { ...CRASH, id: 'fedcba9876543210' }
    const h = setup({ logSource: () => 'previous', logLines: (source) => { reads.push(source); return ['x'] } })
    const records = [CRASH, other]
    h.deps = { ...h.deps, crashes: { ...h.deps.crashes, crash: (id) => records.find((record) => record.id === id), crashes: () => records } }
    const domain = reportDomain(h.deps)
    const handle = async (command: unknown): Promise<Record<string, unknown>> => await domain.handle(command, caller()) as Record<string, unknown>
    await handle({ type: 'state' })
    await handle({ type: 'preview', choices: CHOICES })
    await handle({ type: 'preview', choices: { ...CHOICES, crashId: other.id } })
    await handle({ type: 'preview', choices: { ...CHOICES, crashId: null } })
    expect(reads).toEqual(['previous'])
  })

  it('belong to the pages used most lately: the one opened first survives while it is being used', async () => {
    let reads = 0
    const h = setup({ logLines: () => { reads += 1; return ['x'] } })
    await h.handle({ type: 'state' }, 1)
    await h.handle({ type: 'preview', choices: CHOICES }, 1)
    for (const id of [2, 3, 4]) await h.handle({ type: 'state' }, id)
    await h.handle({ type: 'preview', choices: CHOICES }, 1)
    await h.handle({ type: 'state' }, 5)
    await h.handle({ type: 'preview', choices: CHOICES }, 1)
    expect(reads).toBe(1)
    await h.handle({ type: 'preview', choices: CHOICES }, 2)
    expect(reads).toBe(2)
  })
})

describe('a report about a problem', () => {
  const ABOUT = { ...CHOICES, crashId: null, problemId: PROBLEM.id }
  interface Previewed { crash: unknown, diagnostics: { problem?: unknown, problems: unknown[] } | null, log: string[] | null, page: unknown, dump: unknown }
  const reportOf = async (h: Harness, choices: unknown): Promise<Previewed> => JSON.parse((await h.handle({ type: 'preview', choices }))['text'] as string) as Previewed

  it('carries the problems of this run and the chosen one in the technical details, and no crash', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const report = await reportOf(h, ABOUT)
    expect(report.crash).toBeNull()
    expect(report.diagnostics?.problem).toEqual(PROBLEM)
    expect(report.diagnostics?.problems).toEqual([PROBLEM, OTHER_PROBLEM])
    expect(report.page).toBeNull()
    expect(report.dump).toBeNull()
  })

  it('names the problem only when the technical details are ticked', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    expect((await reportOf(h, { ...ABOUT, diagnostics: false })).diagnostics).toBeNull()
  })

  it('starts the log with the line of the problem when the log has lost it, and leaves the log alone when it holds it', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    expect((await reportOf(h, ABOUT)).log).toEqual([PINNED, 'line one'])
    const holding = setup({ logLines: () => ['line one', `2026-10-07T10:46:00.000Z WARN [problem ${PROBLEM.id}] ipfs-node: again`] })
    await holding.handle({ type: 'state' })
    expect((await reportOf(holding, ABOUT)).log).toEqual(['line one', `2026-10-07T10:46:00.000Z WARN [problem ${PROBLEM.id}] ipfs-node: again`])
  })

  it('ignores a problem id it was not told of, as it does a crash id', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const report = await reportOf(h, { ...ABOUT, problemId: 'ffffffffffffffff' })
    expect(report.diagnostics).not.toHaveProperty('problem')
    expect(report.log).toEqual(['line one'])
    expect((await reportOf(h, { ...ABOUT, problemId: 7 })).diagnostics).not.toHaveProperty('problem')
  })

  it('is about the crash when both are named, and about no problem the page was not told of', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const report = await reportOf(h, { ...ABOUT, crashId: CRASH.id })
    expect(report.crash).toMatchObject({ kind: 'renderer' })
    expect(report.diagnostics).not.toHaveProperty('problem')
  })

  it('knows the problems of the moment the page asked, as it does the log', async () => {
    let list = [PROBLEM]
    const h = setup({ diagnostics: async () => buildDiagnostics({ ...FACTS, problems: list }) })
    await h.handle({ type: 'state' })
    list = [OTHER_PROBLEM, PROBLEM]
    expect((await reportOf(h, { ...ABOUT, problemId: OTHER_PROBLEM.id })).diagnostics).not.toHaveProperty('problem')
    expect((await h.handle({ type: 'state' }))['problems']).toHaveLength(2)
    expect((await reportOf(h, { ...ABOUT, problemId: OTHER_PROBLEM.id })).diagnostics?.problem).toEqual(OTHER_PROBLEM)
  })

  it('is sent as previewed, and records no crash as reported', async () => {
    const h = setup()
    await h.handle({ type: 'state' })
    const preview = await h.handle({ type: 'preview', choices: ABOUT })
    expect((await h.handle({ type: 'send', choices: ABOUT }))['ok']).toBe(true)
    expect(JSON.parse(h.posts[0]?.body ?? '')).toEqual(JSON.parse(preview['text'] as string))
    expect(h.sent[0]).not.toHaveProperty('crashId')
    expect(h.reported).toEqual([])
  })
})

describe('the built-in AI agent\'s last task', () => {
  const TASK: LastTask = { state: 'done', message: 'Keep my notes private', answer: 'Kept in /home/ann/notes.', tokens: 900, steps: [{ tokens: 900, calls: [{ label: 'IPFS_0_2 add', outcome: 'error' }] }] }
  const TICKED = { ...CHOICES, agentTask: true }
  const kept = { ...FACTS.browser.aiAgent, builtIn: { bundle: 'matched' as const, bundleHash: 'sha256:abc', conversations: 1, storageBytes: 90, tasks: { done: 1, stopped: 0, paused: 0, stepLimit: 0, tokenLimit: 0, failed: 0, running: 0, steps: 1, tokens: 900 }, workspace: null, builds: null, codes: null, exports: { saved: 0, cancelled: 0, refused: 0, failed: 0 } } }
  const withAgent = (aiAgent: typeof kept): Partial<ReportDeps> => ({ diagnostics: async (adapter) => buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent } }, adapter) })

  it('is not read, not previewed and not sent unless the person ticked it, whatever the agent kept', async () => {
    const h = setup(withAgent(kept))
    h.task = TASK
    await h.handle({ type: 'state' })
    const preview = await h.handle({ type: 'preview', choices: CHOICES })
    expect(preview['agentTask']).toBeNull()
    await h.handle({ type: 'copy', choices: CHOICES })
    await h.handle({ type: 'send', choices: CHOICES })
    expect(h.taskReads).toBe(0)
    expect(preview['text']).not.toMatch(/Keep my notes|IPFS_0_2/)
    expect(h.posts[0]?.body).not.toMatch(/Keep my notes|IPFS_0_2/)
    expect(h.copied[0]).not.toMatch(/Keep my notes|IPFS_0_2/)
  })

  it('is read once for the page, shown in full by the preview under its marks, and sent as previewed with the home directory out of it', async () => {
    const h = setup(withAgent(kept))
    h.task = TASK
    await h.handle({ type: 'state' })
    const preview = await h.handle({ type: 'preview', choices: TICKED })
    const shown = preview['agentTask'] as string
    expect(shown.startsWith(TASK_BEGIN)).toBe(true)
    expect(shown).toContain('> Keep my notes private')
    expect(shown).toContain('> Kept in ~/notes.')
    expect(shown).toContain('IPFS_0_2 add: failed')
    expect(JSON.parse(preview['text'] as string).description).toContain(shown)
    await h.handle({ type: 'copy', choices: TICKED })
    expect(h.copied[0]).toContain('> Keep my notes private')
    await h.handle({ type: 'send', choices: TICKED })
    expect(JSON.parse(h.posts[0]?.body ?? '')).toEqual(JSON.parse(preview['text'] as string))
    expect(h.taskReads).toBe(1)
  })

  it('has a noted key and the home directory out of the words before they are cut, so neither is left as its first part at the cut', async () => {
    const KEY = 'https://eth.example.test/v2/' + 'k'.repeat(300)
    noteSecret(KEY)
    try {
      const h = setup(withAgent(kept))
      h.task = { ...TASK, message: `${'é'.repeat(500)} ${KEY} ${'é'.repeat(1000)}`, answer: `${'é'.repeat(790)}/home/ann/docs ${'é'.repeat(500)}` }
      await h.handle({ type: 'state' })
      const shown = (await h.handle({ type: 'preview', choices: TICKED }))['agentTask'] as string
      expect(shown).not.toMatch(/kkkkkkkk|eth\.example|\/ho/)
      expect(shown).toContain('é~/docs')
      expect(Buffer.byteLength(shown)).toBeLessThanOrEqual(4096)
      await h.handle({ type: 'send', choices: TICKED })
      expect(h.posts[0]?.body).not.toMatch(/kkkkkkkk|eth\.example|\/ho/)
    } finally {
      forgetSecrets()
    }
  })

  it('reads the task again for a page that asks for its state again', async () => {
    const h = setup(withAgent(kept))
    h.task = TASK
    await h.handle({ type: 'state' })
    await h.handle({ type: 'preview', choices: TICKED })
    h.task = { ...TASK, message: 'A newer question' }
    expect(JSON.parse((await h.handle({ type: 'preview', choices: TICKED }))['text'] as string).description).not.toContain('A newer question')
    await h.handle({ type: 'state' })
    expect(JSON.parse((await h.handle({ type: 'preview', choices: TICKED }))['text'] as string).description).toContain('A newer question')
  })

  it('adds nothing when the agent has no task to give or cannot be read', async () => {
    const h = setup(withAgent(kept))
    await h.handle({ type: 'state' })
    expect((await h.handle({ type: 'preview', choices: TICKED }))['agentTask']).toBeNull()
    const failing = setup({ ...withAgent(kept), agentTask: async () => { throw new Error('the session is gone') } })
    await failing.handle({ type: 'state' })
    expect(await failing.handle({ type: 'preview', choices: TICKED })).toMatchObject({ agentTask: null, sendable: true })
  })

  it('is not enough to send without the person\'s words', async () => {
    const h = setup(withAgent(kept))
    h.task = TASK
    await h.handle({ type: 'state' })
    const empty = { ...TICKED, description: '   ' }
    expect(await h.handle({ type: 'preview', choices: empty })).toMatchObject({ sendable: false })
    expect(await h.handle({ type: 'send', choices: empty })).toMatchObject({ ok: false, why: 'empty' })
    expect(await h.handle({ type: 'copy', choices: empty })).toEqual({ ok: false })
    expect(h.posts).toEqual([])
  })

  it('tells the form whether a task is kept and whether the agent in use is one the browser never reads', async () => {
    expect((await setup().handle({ type: 'state' }))['agent']).toEqual({ installed: false, task: false })
    expect((await setup(withAgent(kept)).handle({ type: 'state' }))['agent']).toEqual({ installed: false, task: true })
    expect((await setup(withAgent({ ...kept, inUse: 'helper', type: 'installed' })).handle({ type: 'state' }))['agent']).toEqual({ installed: true, task: true })
  })

  it('takes only a yes for the box: anything else the page sends is off', async () => {
    const h = setup(withAgent(kept))
    h.task = TASK
    await h.handle({ type: 'state' })
    for (const value of ['true', 1, 'yes', {}, null]) await h.handle({ type: 'preview', choices: { ...CHOICES, agentTask: value } })
    expect(h.taskReads).toBe(0)
  })
})

describe('what integrations say of themselves', () => {
  const offered = [{ id: '1', name: 'Example', detail: 'Private words from /home/ann/x' }, { id: '2', name: 'Other', detail: 'Other words' }]
  const withDetails = (): Harness => setup({ integrationDetails: () => offered })

  it('states the facts under each name with the technical details, and offers the words without showing them', async () => {
    const h = withDetails()
    expect((await h.handle({ type: 'state' }))['details']).toEqual([{ id: '1', name: 'Example' }, { id: '2', name: 'Other' }])
    const preview = await h.handle({ type: 'preview', choices: CHOICES })
    expect(JSON.parse(preview['text'] as string).diagnostics.integrationReports).toEqual(FACTS.integrationReports)
    expect(preview['plain']).toContainEqual({ title: 'Example integration', lines: ['calls.answered: 3', 'ready: true', 'route: own'] })
    expect(preview['details']).toEqual([])
    expect(preview['text']).not.toContain('Private words')
  })

  it('adds the words of a ticked box only, between its marks, redacted, shown as sent', async () => {
    const h = withDetails()
    await h.handle({ type: 'state' })
    const choices = { ...CHOICES, details: ['1', 'nothing', 3] }
    const preview = await h.handle({ type: 'preview', choices })
    const shown = (preview['details'] as Array<{ id: string, text: string }>)
    expect(shown.map((each) => each.id)).toEqual(['1'])
    expect(shown[0]?.text).toContain('> Private words from ~/x')
    const description = JSON.parse(preview['text'] as string).description as string
    expect(description).toContain(shown[0]?.text ?? 'missing')
    expect(description).not.toContain('Other words')
    await h.handle({ type: 'send', choices })
    expect(JSON.parse(h.posts[0]?.body ?? '')).toEqual(JSON.parse(preview['text'] as string))
    await h.handle({ type: 'send', choices: CHOICES })
    expect(h.posts[1]?.body).not.toContain('Private words')
  })

  it('is not enough to send without the person\'s words', async () => {
    const h = withDetails()
    await h.handle({ type: 'state' })
    expect(await h.handle({ type: 'send', choices: { ...CHOICES, description: ' ', details: ['1'] } })).toMatchObject({ ok: false, why: 'empty' })
  })
})
