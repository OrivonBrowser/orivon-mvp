import { describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import type { DiagnosticsFacts } from '../diagnostics-facts.js'
import { MAX_AGENT_MODES } from '../agent-summary.js'
import { FACTS } from './report-fixtures.js'

describe('buildDiagnostics: the AI agent', () => {
  const diagnostics = buildDiagnostics(FACTS)

  it('states the AI agent as the switch, the declaration id in use, whether its panel is open and how its work last ended, and nothing else', () => {
    expect(diagnostics.browser.aiAgent).toEqual({ switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: { by: 'stop', calls: 2, secondsAgo: 30 } })
    expect(Object.keys(diagnostics.browser.aiAgent)).toEqual(['switchOn', 'inUse', 'panelOpen', 'lastEnd'])
    expect(Object.keys(diagnostics.browser.aiAgent.lastEnd ?? {})).toEqual(['by', 'calls', 'secondsAgo'])
  })

  it('copies only those fields of the agent, so a reader that knows more cannot put it in a report', () => {
    const wider = { switchOn: false, inUse: null, panelOpen: false, lastEnd: { by: 'switch-off' as const, calls: 0, secondsAgo: 5, asked: 'what is my balance?' }, conversation: ['hello'] }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: wider } })
    expect(report.browser.aiAgent).toEqual({ switchOn: false, inUse: null, panelOpen: false, lastEnd: { by: 'switch-off', calls: 0, secondsAgo: 5 } })
  })

  it('states the kind of agent in use and its model calls by kind of connection, model and ending, and leaves out what a reader added', () => {
    const call = { provider: 'ollama', model: 'llama3:8b', calls: 4, outcomes: { end: 3, timeout: 1 }, inputTokens: 700, outputTokens: 90, caller: 'integration:https://agent.orivon.invalid#agent', prompt: 'my secret plan' }
    const reading = { switchOn: true, inUse: 'agent', type: 'built-in' as const, panelOpen: false, lastEnd: null, modelCalls: [call, { ...call, provider: 'model-0123456789ab', model: 'https://leak.example/v1' }] }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.type).toBe('built-in')
    expect(report.browser.aiAgent.modelCalls).toEqual([
      { provider: 'ollama', model: 'llama3:8b', calls: 4, outcomes: { end: 3, timeout: 1 }, inputTokens: 700, outputTokens: 90 },
      { provider: 'other', model: 'other', calls: 4, outcomes: { end: 3, timeout: 1 }, inputTokens: 700, outputTokens: 90 }
    ])
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/orivon\.invalid|my secret plan|leak\.example|0123456789ab/)
    expect(Object.keys(report.browser.aiAgent)).toEqual(['switchOn', 'inUse', 'type', 'panelOpen', 'lastEnd', 'modelCalls'])
  })

  it('states the model of each kind as the kind allows: a hosted id kept, a server\'s private tag and an unlisted ask as the words other and unlisted', () => {
    const call = { calls: 1, outcomes: { end: 1 }, inputTokens: 10, outputTokens: 2 }
    const modelCalls = [
      { ...call, provider: 'anthropic', model: 'claude-sonnet-4' },
      { ...call, provider: 'ollama', model: 'alice/llama3-diary-ft:latest' },
      { ...call, provider: 'openai-compatible', model: 'prod-gpt4-eu' },
      { ...call, provider: 'openai', model: 'unlisted', outcomes: { 'model-unavailable': 1 } }
    ]
    const stated = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { switchOn: true, inUse: 'agent', type: 'built-in' as const, panelOpen: false, lastEnd: null, modelCalls } } }).browser.aiAgent.modelCalls
    expect(stated?.map((each) => [each.provider, each.model])).toEqual([['anthropic', 'claude-sonnet-4'], ['ollama', 'other'], ['openai-compatible', 'other'], ['openai', 'unlisted']])
    expect(JSON.stringify(stated)).not.toMatch(/alice|diary|prod-gpt4/)
  })

  it('writes no kind of agent a reader invented, and none when the reader gave none', () => {
    const wrong = { switchOn: true, inUse: 'agent', type: 'trusted-friend', panelOpen: false, lastEnd: null } as unknown as DiagnosticsFacts['browser']['aiAgent']
    expect('type' in buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: wrong } }).browser.aiAgent).toBe(false)
    expect('modelCalls' in diagnostics.browser.aiAgent).toBe(false)
  })

  it('states how the questions about an agent ended as counts by section, and leaves out what a reader added', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const asks = {
      plan: { accepted: { write: 2, 'ipfs add note.txt': 1 }, declined: { write: 1 }, closed: {} },
      confirm: { accepted: { write: 2, payments: 0 }, declined: { write: 1, account: 1 }, closed: { write: Number.NaN }, said: 'keep my notes' }
    }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks).toEqual({ plan: { accepted: { write: 2 }, declined: { write: 1 }, closed: {} }, confirm: { accepted: { write: 2 }, declined: { write: 1, account: 1 }, closed: {} } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/note\.txt|keep my notes/)
    expect(buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...reading, asks: { plan: none, confirm: none } } } }).browser.aiAgent.asks).toEqual({ plan: none, confirm: none })
  })

  it('states how the questions about an address the agent composed ended as counts by kind of read, and nothing else', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const read = { accepted: { page: 2, ipfs: 1, 'https://evil.example/?d=secret': 5 }, declined: { bzz: 1, page: 0 }, closed: { page: Number.NaN } }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, read } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks).toEqual({ plan: none, confirm: none, read: { accepted: { page: 2, ipfs: 1 }, declined: { bzz: 1 }, closed: {} } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toContain('evil.example')
    expect('read' in (buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...reading, asks: { plan: none, confirm: none } } } }).browser.aiAgent.asks ?? {})).toBe(false)
  })

  it('states the calls refused for an address that cannot be read as one as counts by kind of read when the reading holds them, and nothing else', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const read = { ...none, malformed: { page: 2, bzz: 1, 'https://evil.example/?d=secret': 5, ipfs: 0, ownscheme: 3, another: 1 } }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, read } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.read).toEqual({ accepted: {}, declined: {}, closed: {}, malformed: { page: 2, bzz: 1, other: 4 } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toContain('evil.example')
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/ownscheme|another/)
  })

  it('states what each mode answered with no question as counts by section, for the four modes only, and drops what a reader added', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const byMode = {
      auto: { went: { write: 3, account: 1, 'https://evil.example/?d=secret': 9 }, refused: {} },
      plan: { went: {}, refused: { write: 2, payments: Number.NaN } },
      edits: { went: {}, refused: {} },
      bypass: { went: { write: 5 }, refused: {} }
    }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, byMode } } as unknown as DiagnosticsFacts['browser']['aiAgent']
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.byMode).toEqual({ plan: { went: {}, refused: { write: 2 } }, auto: { went: { write: 3, account: 1 }, refused: {} } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/evil\.example|bypass/)
    expect('byMode' in (buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...reading, asks: { plan: none, confirm: none } } } }).browser.aiAgent.asks ?? {})).toBe(false)
  })

  it('states how often the mode was changed by where it came from, the two origins only, as counts above zero', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const modeChanges = { frame: 3, 'plan-card': 1, 'https://evil.example/?d=secret': 9, agent: 4 }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, modeChanges } } as unknown as DiagnosticsFacts['browser']['aiAgent']
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.modeChanges).toEqual({ frame: 3, 'plan-card': 1 })
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/evil\.example|agent\"/)
    const odd = { ...reading, asks: { plan: none, confirm: none, modeChanges: { frame: Number.NaN, 'plan-card': 0 } } } as unknown as DiagnosticsFacts['browser']['aiAgent']
    expect(buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: odd } }).browser.aiAgent.asks?.modeChanges).toEqual({})
    expect('modeChanges' in (buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...reading, asks: { plan: none, confirm: none } } } }).browser.aiAgent.asks ?? {})).toBe(false)
  })

  it('states the questions Auto answered by the two fixed words, as counts above zero, and no other word', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const autoAnswers = { 'website-read': 4, 'confirmed-call': 1, 'swarm-publish': 2, 'ipfs-publish': 3, 'https://evil.example/?d=secret': 9, 'ask-the-person': 5 }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, autoAnswers } } as unknown as DiagnosticsFacts['browser']['aiAgent']
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.autoAnswers).toEqual({ 'website-read': 4, 'confirmed-call': 1 })
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/evil\.example|ask-the-person/)
    const odd = { ...reading, asks: { plan: none, confirm: none, autoAnswers: { 'website-read': Number.NaN, 'confirmed-call': 0 } } } as unknown as DiagnosticsFacts['browser']['aiAgent']
    expect(buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: odd } }).browser.aiAgent.asks?.autoAnswers).toEqual({})
    expect('autoAnswers' in (buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...reading, asks: { plan: none, confirm: none } } } }).browser.aiAgent.asks ?? {})).toBe(false)
  })

  it('states the reads Auto let go as counts by kind, beside the others', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const read = { ...none, went: { page: 2, bzz: 1, 'https://evil.example/?d=secret': 4 } }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, read } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.read).toEqual({ accepted: {}, declined: {}, closed: {}, went: { page: 2, bzz: 1 } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toContain('evil.example')
  })

  it('states the mode of each agent by its declaration id, as one of the four words, and leaves out an id or a mode a reader made up', () => {
    const modes = [{ id: 'helper', mode: 'plan' }, { id: 'second', mode: 'auto' }, { id: 'https://evil.example/', mode: 'auto' }, { id: 'third', mode: 'bypass' }, { id: 'Upper', mode: 'edits' }]
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, modes } as unknown as DiagnosticsFacts['browser']['aiAgent']
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.modes).toEqual([{ id: 'helper', mode: 'plan' }, { id: 'second', mode: 'auto' }])
    expect('modes' in diagnostics.browser.aiAgent).toBe(false)
  })

  it('states the mode of no more agents than a report holds', () => {
    const modes = Array.from({ length: 40 }, (_unused, index) => ({ id: `agent-${String(index)}`, mode: 'manual' as const }))
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { switchOn: true, inUse: 'agent-0', panelOpen: true, lastEnd: null, modes } } })
    expect(report.browser.aiAgent.modes).toHaveLength(MAX_AGENT_MODES)
  })

  it('states how the built-in agent\'s tasks ended as counts, field by field, and nothing a reader knows beyond them', () => {
    const counts = { done: 3, stopped: 1, paused: 0, stepLimit: 1, tokenLimit: 0, failed: 1, running: 0, steps: 14, tokens: 5200 }
    const builtIn = { bundle: 'matched' as const, bundleHash: 'sha256:abc', conversations: 2, storageBytes: 900, tasks: { ...counts, lastQuestion: 'what is my balance?' }, workspace: null, builds: null, codes: null, exports: { saved: 0, cancelled: 0, refused: 0, failed: 0 } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...FACTS.browser.aiAgent, builtIn } } })
    expect(report.browser.aiAgent.builtIn?.tasks).toEqual(counts)
    expect(Object.keys(report.browser.aiAgent.builtIn?.tasks ?? {})).toEqual(Object.keys(counts))
    const none = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...FACTS.browser.aiAgent, builtIn: { ...builtIn, tasks: null } } } })
    expect(none.browser.aiAgent.builtIn?.tasks).toBeNull()
  })

  it('states the failed tasks by how each ended, the budget apart from every other limit, only for the endings a task can have and only when it happened', () => {
    const counts = { done: 3, stopped: 1, paused: 0, stepLimit: 1, tokenLimit: 0, failed: 4, running: 0, steps: 14, tokens: 5200 }
    const failures = { budget: 1, limit: 2, timeout: 1, denied: 0, 'https://evil.example/?d=secret': 9, unavailable: -1 }
    const builtIn = { bundle: 'matched' as const, bundleHash: 'sha256:abc', conversations: 2, storageBytes: 900, tasks: { ...counts, failures }, workspace: null, builds: null, codes: null, exports: { saved: 0, cancelled: 0, refused: 0, failed: 0 } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...FACTS.browser.aiAgent, builtIn } } })
    expect(report.browser.aiAgent.builtIn?.tasks).toEqual({ ...counts, failures: { budget: 1, limit: 2, timeout: 1 } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toContain('evil.example')
  })

  it('states the workspace of the built-in agent and how its saves as a folder ended as counts, and never a path or a word of a file', () => {
    const call = (ok: number, error: number): { ok: number, error: number, path: string } => ({ ok, error, path: 'index.html' })
    const workspace = { files: 4, bytes: 5120, checkpoints: 3, restores: 1, calls: { list_files: call(2, 0), read_file: call(5, 1), write_file: call(6, 2), edit_file: call(3, 4), search_files: call(7, 8) }, lastFile: 'index.html' }
    const exports = { saved: 2, cancelled: 1, refused: 0, failed: 1, lastFolder: '/home/someone/site' }
    const builtIn = { bundle: 'matched' as const, bundleHash: 'sha256:abc', conversations: 2, storageBytes: 900, tasks: null, workspace, builds: null, codes: null, exports }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...FACTS.browser.aiAgent, builtIn } } })
    expect(report.browser.aiAgent.builtIn?.workspace).toEqual({ files: 4, bytes: 5120, checkpoints: 3, restores: 1, calls: { list_files: { ok: 2, error: 0 }, read_file: { ok: 5, error: 1 }, write_file: { ok: 6, error: 2 }, edit_file: { ok: 3, error: 4 }, search_files: { ok: 7, error: 8 } } })
    expect(report.browser.aiAgent.builtIn?.exports).toEqual({ saved: 2, cancelled: 1, refused: 0, failed: 1 })
    expect(JSON.stringify(report.browser.aiAgent.builtIn)).not.toMatch(/index\.html|someone/)
  })

  it('states the builds of the built-in agent by how each ended and by template as counts, and nothing a reader knows beyond them', () => {
    const endings = { ok: 7, import: 2, source: 3, check: 0, time: 1, files: 0, bytes: 4, refused: 5, failed: 6 }
    const builds = { endings: { ...endings, lastFolder: 'my-secret-site' }, templates: { static: 8, app: 9, lastName: 'portfolio' }, lastError: 'cannot import "left-pad"' }
    const builtIn = { bundle: 'matched' as const, bundleHash: 'sha256:abc', conversations: 2, storageBytes: 900, tasks: null, workspace: null, builds, codes: null, exports: { saved: 0, cancelled: 0, refused: 0, failed: 0 } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...FACTS.browser.aiAgent, builtIn } } })
    expect(report.browser.aiAgent.builtIn?.builds).toEqual({ endings, templates: { static: 8, app: 9 } })
    expect(JSON.stringify(report.browser.aiAgent.builtIn)).not.toMatch(/my-secret-site|portfolio|left-pad/)
  })

  it('states the calls of codes of the built-in agent and its plans as counts by code, and drops a code it has no tool for and every word beside the counts', () => {
    const outcomes = (ok: number, invalid: number, denied: number, failed: number, declined: number): { ok: number, invalid: number, denied: number, failed: number, declined: number, argument: string } => ({ ok, invalid, denied, failed, declined, argument: 'bank.example/x' })
    const codes = { calls: { IPFS_0_2: outcomes(4, 1, 2, 0, 5), SECRET_9_9: outcomes(7, 7, 7, 7, 7) }, plans: { allowed: 3, declined: 2, failed: 1, words: 'keep my notes' } }
    const builtIn = { bundle: 'matched' as const, bundleHash: 'sha256:abc', conversations: 2, storageBytes: 900, tasks: null, workspace: null, builds: null, codes, exports: { saved: 0, cancelled: 0, refused: 0, failed: 0 } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...FACTS.browser.aiAgent, builtIn } } })
    expect(report.browser.aiAgent.builtIn?.codes).toEqual({ calls: { IPFS_0_2: { ok: 4, invalid: 1, denied: 2, failed: 0, declined: 5 } }, plans: { allowed: 3, declined: 2, failed: 1 } })
    expect(JSON.stringify(report.browser.aiAgent.builtIn)).not.toMatch(/bank\.example|SECRET_9_9|keep my notes/)
  })
})
