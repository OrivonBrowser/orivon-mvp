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

  it('states the model calls of the agents by kind of connection, model and ending, and leaves out what a reader added', () => {
    const call = { provider: 'ollama', model: 'llama3:8b', calls: 4, outcomes: { end: 3, timeout: 1 }, inputTokens: 700, outputTokens: 90, caller: 'integration:https://agent.orivon.invalid#agent', prompt: 'my secret plan' }
    const reading = { switchOn: true, inUse: 'agent', panelOpen: false, lastEnd: null, modelCalls: [call, { ...call, provider: 'model-0123456789ab', model: 'https://leak.example/v1' }] }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.modelCalls).toEqual([
      { provider: 'ollama', model: 'llama3:8b', calls: 4, outcomes: { end: 3, timeout: 1 }, inputTokens: 700, outputTokens: 90 },
      { provider: 'other', model: 'other', calls: 4, outcomes: { end: 3, timeout: 1 }, inputTokens: 700, outputTokens: 90 }
    ])
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/orivon\.invalid|my secret plan|leak\.example|0123456789ab/)
    expect(Object.keys(report.browser.aiAgent)).toEqual(['switchOn', 'inUse', 'panelOpen', 'lastEnd', 'modelCalls'])
  })

  it('states the model of each kind as the kind allows: a hosted id kept, a server\'s private tag and an unlisted ask as the words other and unlisted', () => {
    const call = { calls: 1, outcomes: { end: 1 }, inputTokens: 10, outputTokens: 2 }
    const modelCalls = [
      { ...call, provider: 'anthropic', model: 'claude-sonnet-4' },
      { ...call, provider: 'ollama', model: 'alice/llama3-diary-ft:latest' },
      { ...call, provider: 'openai-compatible', model: 'prod-gpt4-eu' },
      { ...call, provider: 'openai', model: 'unlisted', outcomes: { 'model-unavailable': 1 } }
    ]
    const stated = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { switchOn: true, inUse: 'agent', panelOpen: false, lastEnd: null, modelCalls } } }).browser.aiAgent.modelCalls
    expect(stated?.map((each) => [each.provider, each.model])).toEqual([['anthropic', 'claude-sonnet-4'], ['ollama', 'other'], ['openai-compatible', 'other'], ['openai', 'unlisted']])
    expect(JSON.stringify(stated)).not.toMatch(/alice|diary|prod-gpt4/)
  })

  it('writes no model calls a reader did not give', () => {
    expect('modelCalls' in diagnostics.browser.aiAgent).toBe(false)
  })

  it('states how the saves of an agent\'s files as a folder ended as counts, field by field, and never a folder', () => {
    const exports = { saved: 2, cancelled: 1, refused: 0, failed: 1, lastFolder: '/home/someone/site' }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...FACTS.browser.aiAgent, exports } } })
    expect(report.browser.aiAgent.exports).toEqual({ saved: 2, cancelled: 1, refused: 0, failed: 1 })
    expect(JSON.stringify(report.browser.aiAgent)).not.toContain('someone')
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

})
