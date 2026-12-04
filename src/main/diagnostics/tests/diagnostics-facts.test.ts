import { describe, expect, it } from 'vitest'
import { buildDiagnostics, REPORTED_SETTINGS, reportedSettings, siteAnswerCounts } from '../diagnostics-facts.js'
import { NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import { appSocketReadings, budgetChangeReadings, meteredReadings, REPORTED_APPS, REPORTED_METERED, REPORTED_TLS_LISTENERS, tlsListenerReadings } from '../metered-readings.js'
import type { DiagnosticsFacts } from '../diagnostics-facts.js'
import type { CrashRecord } from '../crash-records.js'
import { MAX_AGENT_MODES } from '../agent-summary.js'
import { CRASH, FACTS, STARTUP } from './report-fixtures.js'

describe('buildDiagnostics', () => {
  const diagnostics = buildDiagnostics(FACTS)

  it('has the groups the notice describes, in order, and nothing else', () => {
    expect(Object.keys(diagnostics)).toEqual(['app', 'system', 'gpu', 'displays', 'processes', 'browser', 'networks', 'integrationScores', 'integrationHosts', 'models', 'webFetch', 'hostedRoads', 'publishScan', 'publishing', 'swarmPublishing', 'swarmNode', 'loads', 'startup', 'recentCrashes', 'problems'])
    expect(Object.keys(diagnostics.app)).toEqual(['commit', 'channel', 'electron', 'chromium', 'node', 'v8', 'packaged', 'uptimeSec'])
    expect(Object.keys(diagnostics.system)).toEqual(['platform', 'release', 'arch', 'cpus', 'cpuModel', 'memoryMb', 'freeMemoryMb', 'locale', 'session', 'desktop', 'ozone'])
    expect(Object.keys(diagnostics.browser)).toEqual(['windows', 'tabs', 'privateSession', 'tunnels', 'networkService', 'mainStalls', 'systemProxy', 'nameRelay', 'nameRouter', 'signIns', 'extensions', 'appSockets', 'metered', 'budgetChanges', 'siteLimits', 'aiAgent', 'tlsListeners', 'settings', 'ownServers', 'logReads', 'nameChanges', 'nameJudgements', 'nameLookups', 'walletSends', 'promptApi'])
  })

  it('lists the problems noted in the run as they were noted: the words shown, the code, the times and the count, and nothing else', () => {
    expect(diagnostics.problems).toEqual(FACTS.problems)
    expect(Object.keys(diagnostics.problems[0] ?? {})).toEqual(['id', 'area', 'summary', 'code', 'at', 'lastAt', 'count'])
  })

  it('states where each node Orivon runs stood: its id, the word on its card, its tone and its switch, and nothing else', () => {
    expect(diagnostics.networks).toEqual(FACTS.networks)
    for (const reading of diagnostics.networks) expect(Object.keys(reading)).toEqual(['id', 'status', 'tone', 'on'])
  })

  it('states what the providers said of each integration: the row for a built-in and none for an installed one, the type, what it is filed under, the outcome, and the lead, level and time when judged', () => {
    expect(diagnostics.integrationScores).toEqual(FACTS.integrationScores)
    expect(Object.keys(diagnostics.integrationScores[0] ?? {})).toEqual(['row', 'type', 'filedBy', 'outcome', 'lead', 'level', 'at'])
    expect(Object.keys(diagnostics.integrationScores[1] ?? {})).toEqual(['row', 'type', 'filedBy', 'outcome', 'at'])
  })

  it('copies only those fields of an integration\'s reading, so a reader that knows more cannot put a site, a name or an identifier in a report', () => {
    const wider = { row: 'installed', type: 'catalogue', filedBy: 'declaration', outcome: 'no-score', origin: 'https://private.example', name: 'My feed', id: `integration:decl:${'ab'.repeat(32)}`, by: 'My provider' }
    expect(buildDiagnostics({ ...FACTS, integrationScores: [wider] }).integrationScores).toEqual([{ row: 'installed', type: 'catalogue', filedBy: 'declaration', outcome: 'no-score' }])
  })

  it('states the hosts integrations run in by kind, pool and cost against each pool\'s budget, with the last refusal and the last host put to sleep for room', () => {
    expect(diagnostics.integrationHosts).toEqual(FACTS.integrationHosts)
    expect(Object.keys(diagnostics.integrationHosts.pools)).toEqual(['background', 'on-demand'])
    expect(Object.keys(diagnostics.integrationHosts.pools.background.hosts[0] ?? {})).toEqual(['kind', 'costMb', 'source', 'state'])
    expect(Object.keys(diagnostics.integrationHosts.lastSlept ?? {})).toEqual(['pool', 'kind', 'costMb', 'usedMb', 'budgetMb', 'forKind', 'forCostMb'])
    const none = buildDiagnostics({ ...FACTS, integrationHosts: { pools: FACTS.integrationHosts.pools } }).integrationHosts
    expect(Object.keys(none)).toEqual(['pools'])
  })

  it('copies only those fields of a host and of a room decision, so a reader that knows more cannot put a principal, a site or a name in a report', () => {
    const host = { kind: 'page', costMb: 24, source: 'installed', state: 'live', principal: 'integration:https://private.example#node', origin: 'https://private.example', name: 'My node' }
    const room = { pool: 'on-demand', kind: 'page', costMb: 24, usedMb: 160, budgetMb: 160, principal: 'integration:https://private.example#node' }
    const stated = buildDiagnostics({ ...FACTS, integrationHosts: { pools: { background: { budgetMb: 256, usedMb: 0, hosts: [] }, 'on-demand': { budgetMb: 160, usedMb: 24, hosts: [host] } }, lastRefused: room, lastSlept: room } }).integrationHosts
    expect(stated.pools['on-demand'].hosts).toEqual([{ kind: 'page', costMb: 24, source: 'installed', state: 'live' }])
    expect(stated.lastRefused).toEqual({ pool: 'on-demand', kind: 'page', costMb: 24, usedMb: 160, budgetMb: 160 })
    expect(stated.lastSlept).toEqual(stated.lastRefused)
  })

  it('states each load that ended as the kind of name, how it went and how long each step took, and nothing the load named or said', () => {
    expect(diagnostics.loads).toEqual(FACTS.loads)
    expect(Object.keys(diagnostics.loads[0] ?? {})).toEqual(['namespace', 'outcome', 'ms', 'steps'])
    expect(Object.keys(diagnostics.loads[0]?.steps[0] ?? {})).toEqual(['stage', 'by', 'state', 'ms'])
  })

  it('copies only those fields of a load, so a reader that knows more cannot put a name, a page or a line a step said in a report', () => {
    const wider = { namespace: '.eth', outcome: 'loaded' as const, ms: 10, host: 'vitalik.eth', partition: 'https://vitalik.eth', steps: [{ stage: 'name', by: 'ENS', state: 'done', ms: 10, label: 'Finding where vitalik.eth points', detail: 'Found 2 records' }] }
    expect(buildDiagnostics({ ...FACTS, loads: [wider] }).loads).toEqual([{ namespace: '.eth', outcome: 'loaded', ms: 10, steps: [{ stage: 'name', by: 'ENS', state: 'done', ms: 10 }] }])
  })

  it('keeps the time a load\'s page was shown, a whole number of milliseconds and nothing else, and none for a load that has none', () => {
    const shown = { namespace: 'ipfs:', outcome: 'loaded' as const, ms: 10, steps: [], shownMs: 3400 }
    expect(buildDiagnostics({ ...FACTS, loads: [shown] }).loads).toEqual([shown])
    expect(buildDiagnostics({ ...FACTS, loads: [{ ...shown, files: { asked: 1, served: 1, failed: 0, bytes: 5 } }] }).loads[0]).toMatchObject({ shownMs: 3400, files: { asked: 1 } })
    const wider = { ...shown, host: 'vitalik.eth', shownAt: '/private/page.html' }
    expect(buildDiagnostics({ ...FACTS, loads: [wider] }).loads[0]).toEqual(shown)
    expect(buildDiagnostics({ ...FACTS, loads: [{ namespace: 'ipfs:', outcome: 'loaded', ms: 10, steps: [] }] }).loads[0]).not.toHaveProperty('shownMs')
  })

  it('keeps the counts of the files a load\'s page asked for, and only the counts: never a path, a name or a field it was not told to copy', () => {
    const counted = { namespace: '.eth', outcome: 'loaded' as const, ms: 10, steps: [], files: { asked: 7, served: 5, failed: 1, bytes: 120_000, lastMs: 3200 } }
    expect(buildDiagnostics({ ...FACTS, loads: [counted] }).loads).toEqual([counted])
    expect(buildDiagnostics({ ...FACTS, loads: [{ ...counted, files: { asked: 1, served: 1, failed: 0, bytes: 5 } }] }).loads[0]?.files).toEqual({ asked: 1, served: 1, failed: 0, bytes: 5 })
    const wider = { ...counted, files: { ...counted.files, waiting: '/private/page.js', path: '/private/page.js' } }
    const files = buildDiagnostics({ ...FACTS, loads: [wider] }).loads[0]?.files
    expect(Object.keys(files ?? {})).toEqual(['asked', 'served', 'failed', 'bytes', 'lastMs'])
    expect(JSON.stringify(buildDiagnostics({ ...FACTS, loads: [wider] }))).not.toContain('/private/page.js')
    expect(buildDiagnostics({ ...FACTS, loads: [{ namespace: '.eth', outcome: 'loaded', ms: 10, steps: [] }] }).loads[0]).not.toHaveProperty('files')
  })

  it('keeps the count of files the page\'s own client cancelled beside the others, and none when none was', () => {
    const left = { namespace: '.eth', outcome: 'loaded' as const, ms: 10, steps: [], files: { asked: 12, served: 7, failed: 0, cancelled: 5, bytes: 120_000, lastMs: 3200 } }
    expect(buildDiagnostics({ ...FACTS, loads: [left] }).loads).toEqual([left])
    expect(Object.keys(buildDiagnostics({ ...FACTS, loads: [left] }).loads[0]?.files ?? {})).toEqual(['asked', 'served', 'failed', 'cancelled', 'bytes', 'lastMs'])
  })

  it('copies only those four fields of a reading, so a reader that knows more cannot put it in a report', () => {
    const wider = { id: 'ipfs', status: 'Not running', tone: 'bad', on: true, note: 'it stopped at http://127.0.0.1:5001', reason: 'exit 1' }
    expect(buildDiagnostics({ ...FACTS, networks: [wider] }).networks).toEqual([{ id: 'ipfs', status: 'Not running', tone: 'bad', on: true }])
  })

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
    const read = { accepted: { page: 2, ipfs: 1, 'https://evil.example/?d=secret': 5 }, declined: { swarm: 1, page: 0 }, closed: { page: Number.NaN } }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, read } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks).toEqual({ plan: none, confirm: none, read: { accepted: { page: 2, ipfs: 1 }, declined: { swarm: 1 }, closed: {} } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toContain('evil.example')
    expect('read' in (buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...reading, asks: { plan: none, confirm: none } } } }).browser.aiAgent.asks ?? {})).toBe(false)
  })

  it('states the calls refused for an address that cannot be read as one as counts by kind of read when the reading holds them, and nothing else', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const read = { ...none, malformed: { page: 2, swarm: 1, 'https://evil.example/?d=secret': 5, ipfs: 0 } }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, read } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.read).toEqual({ accepted: {}, declined: {}, closed: {}, malformed: { page: 2, swarm: 1 } })
    expect(JSON.stringify(report.browser.aiAgent)).not.toContain('evil.example')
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

  it('states the questions Auto answered by the five fixed words, as counts above zero, and no other word', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const autoAnswers = { 'website-read': 4, 'ipfs-publish': 1, 'swarm-publish': 2, 'swarm-feed': 1, 'scan-to-agent': 3, 'https://evil.example/?d=secret': 9, 'ask-the-person': 5 }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, autoAnswers } } as unknown as DiagnosticsFacts['browser']['aiAgent']
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.autoAnswers).toEqual({ 'website-read': 4, 'ipfs-publish': 1, 'swarm-publish': 2, 'swarm-feed': 1, 'scan-to-agent': 3 })
    expect(JSON.stringify(report.browser.aiAgent)).not.toMatch(/evil\.example|ask-the-person/)
    const odd = { ...reading, asks: { plan: none, confirm: none, autoAnswers: { 'website-read': Number.NaN, 'ipfs-publish': 0, 'swarm-feed': -1 } } } as unknown as DiagnosticsFacts['browser']['aiAgent']
    expect(buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: odd } }).browser.aiAgent.asks?.autoAnswers).toEqual({})
    expect('autoAnswers' in (buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: { ...reading, asks: { plan: none, confirm: none } } } }).browser.aiAgent.asks ?? {})).toBe(false)
  })

  it('states the reads Auto let go as counts by kind, beside the others', () => {
    const none = { accepted: {}, declined: {}, closed: {} }
    const read = { ...none, went: { page: 2, swarm: 1, 'https://evil.example/?d=secret': 4 } }
    const reading = { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: null, asks: { plan: none, confirm: none, read } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, aiAgent: reading } })
    expect(report.browser.aiAgent.asks?.read).toEqual({ accepted: {}, declined: {}, closed: {}, went: { page: 2, swarm: 1 } })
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

  it('states how the log reads of each chain ended as six counts, and nothing else', () => {
    expect(diagnostics.browser.logReads).toEqual({ ethereum: { answered: 3, split: 0, tooWide: 1, tooSlow: 0, tooLarge: 0, failed: 0 }, gnosis: { answered: 4, split: 2, tooWide: 0, tooSlow: 1, tooLarge: 1, failed: 1 } })
    expect(Object.keys(diagnostics.browser.logReads)).toEqual(['ethereum', 'gnosis'])
    expect(Object.keys(diagnostics.browser.logReads.gnosis)).toEqual(['answered', 'split', 'tooWide', 'tooSlow', 'tooLarge', 'failed'])
  })

  it('copies only those counts of a chain, so a reader that knows more cannot put it in a report', () => {
    const chain = { answered: 1, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0, address: '0xe91d153e0b41518a2ce8dd3d7944fa863463a97d' }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, logReads: { ethereum: chain, gnosis: chain } } })
    expect(report.browser.logReads.gnosis).toEqual({ answered: 1, split: 0, tooWide: 0, tooSlow: 0, tooLarge: 0, failed: 0 })
    expect(JSON.stringify(report.browser.logReads)).not.toContain('0xe91d')
  })

  it('states how the changes of where a name points ended as one count for each outcome, and nothing else', () => {
    expect(diagnostics.browser.nameChanges).toEqual({ sent: 1, seen: 2, declined: 1, 'not-manager': 1, 'no-resolver': 0, failed: 0, invalid: 0, unjudged: 1, unreachable: 0, wallet: 0, stopped: 0 })
    const wider = { ...FACTS.browser.nameChanges, name: 'site.eth', value: 'ipns://k51qzi5', transaction: '0x00' }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, nameChanges: wider } })
    expect(Object.keys(report.browser.nameChanges)).toEqual(['sent', 'seen', 'declined', 'not-manager', 'no-resolver', 'failed', 'invalid', 'unjudged', 'unreachable', 'wallet', 'stopped'])
    expect(JSON.stringify(report.browser.nameChanges)).not.toContain('site.eth')
  })

  it('states the name router as the domains on each path and a count of decisions, and never a host', () => {
    expect(diagnostics.browser.nameRouter).toEqual({ integration: ['orivon', 'orv'], engine: ['com'], other: 'engine', decisions: 3, table: 'fed', fronts: [{ label: 'name', content: 4, address: 1, engine: 2, refused: 1, lastRefusal: 'no-public-address' }] })
    const wider = { ...FACTS.browser.nameRouter, hosts: ['secret.orv'], fronts: [{ ...FACTS.browser.nameRouter.fronts[0], host: 'secret.orv' }] }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, nameRouter: wider as typeof FACTS.browser.nameRouter } })
    expect(Object.keys(report.browser.nameRouter)).toEqual(['integration', 'engine', 'other', 'decisions', 'table', 'fronts'])
    expect(Object.keys(report.browser.nameRouter.fronts[0] ?? {})).toEqual(['label', 'content', 'address', 'engine', 'refused', 'lastRefusal'])
    expect(JSON.stringify(report.browser.nameRouter)).not.toContain('secret')
  })

  it('states what the judgement of a name found as a count for each fixed word of each group, and nothing else', () => {
    expect(diagnostics.browser.nameJudgements).toEqual({ registry: { v1: 3, v2: 2 }, entry: { own: 4, ancestor: 1 }, setter: { name: 2, node: 3 }, resolver: { direct: 4, mirrored: 1 }, records: { inherited: 1, unknown: 0 }, unjudged: { owner: 0, 'resolver-not-found': 1, 'resolver-not-judged': 0, 'resolver-not-read': 0, 'v2-refuses': 1 } })
    const wider = { ...FACTS.browser.nameJudgements, name: 'site.eth', registry: { ...FACTS.browser.nameJudgements.registry, '0x2553c09b': 7 }, resolver: { direct: 1, mirrored: 'site.eth' } }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, nameJudgements: wider as never } })
    expect(Object.keys(report.browser.nameJudgements)).toEqual(['registry', 'entry', 'setter', 'resolver', 'records', 'unjudged'])
    expect(Object.keys(report.browser.nameJudgements.registry)).toEqual(['v1', 'v2'])
    expect(report.browser.nameJudgements.resolver).toEqual({ direct: 1, mirrored: 0 })
    expect(JSON.stringify(report.browser.nameJudgements)).not.toMatch(/site\.eth|0x2553/)
  })

  it('states how the name lookups ended as one count for each ending, and nothing else', () => {
    expect(diagnostics.browser.nameLookups).toEqual({ answered: 5, refusedOffchain: 2, failed: 1 })
    const wider = { ...FACTS.browser.nameLookups, name: 'site.eth', gateway: 'https://gateway.example' }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, nameLookups: wider } })
    expect(Object.keys(report.browser.nameLookups)).toEqual(['answered', 'refusedOffchain', 'failed'])
    expect(JSON.stringify(report.browser.nameLookups)).not.toMatch(/site\.eth|gateway/)
  })

  it('states what became of the question a site\'s spent daily limit raises as one count for each ending, and nothing else', () => {
    expect(diagnostics.browser.siteLimits).toEqual({ shown: 4, kept: 1, raised: 2, settings: 1, closed: 1, notApplied: 0, wentOn: 3 })
    const wider = { ...FACTS.browser.siteLimits, site: 'https://private.example', budget: 200_000 }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, siteLimits: wider } })
    expect(Object.keys(report.browser.siteLimits)).toEqual(['shown', 'kept', 'raised', 'settings', 'closed', 'notApplied', 'wentOn'])
    expect(JSON.stringify(report.browser.siteLimits)).not.toMatch(/private|200000/)
  })

  it('states how the wallet\'s send form did as one count for each ending, and nothing else', () => {
    expect(diagnostics.browser.walletSends).toEqual(FACTS.browser.walletSends)
    const wider = { ...FACTS.browser.walletSends, name: 'shop.alt', account: '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045' }
    const report = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, walletSends: wider } })
    expect(Object.keys(report.browser.walletSends)).toEqual(Object.keys(FACTS.browser.walletSends))
    expect(JSON.stringify(report.browser.walletSends)).not.toMatch(/shop\.alt|0xd8dA/)
  })

  it('states each model connection by its kind, how it is paid, its state and the counts of its calls, and nothing that names it', () => {
    const reading = { kind: 'anthropic', billing: 'subscription', local: false, models: 7, state: 'usage-limit', reason: 'usage-limit', calls: 4, outcomes: { end: 3, 'usage-limit': 1 }, inputTokens: 120, outputTokens: 40, choice: { model: 'none', effort: 'default' } }
    const wider = { ...reading, name: 'My plan', baseUrl: 'https://api.example.test/v1', key: 'sk-secret' }
    const stated = buildDiagnostics({ ...FACTS, models: [wider] }).models
    expect(stated).toEqual([reading])
    expect(Object.keys(stated[0] ?? {})).toEqual(['kind', 'billing', 'local', 'models', 'state', 'reason', 'calls', 'outcomes', 'inputTokens', 'outputTokens', 'choice'])
    expect(JSON.stringify(stated)).not.toMatch(/My plan|example\.test|sk-secret/)
  })

  it('states how the calls of sites ended by fixed words and counts, and copies nothing else of them', () => {
    const reading = { kind: 'anthropic', billing: 'per-request', local: false, models: 7, state: 'connected', reason: '', calls: 5, outcomes: { end: 4, auth: 1 }, siteCalls: { end: 3 }, inputTokens: 120, outputTokens: 40, choice: { model: 'none', effort: 'default' } }
    const wider = { ...reading, siteCalls: { end: 3 }, sites: ['https://bisq.eth'], modelsAsked: ['gpt-5'] }
    const stated = buildDiagnostics({ ...FACTS, models: [wider] }).models
    expect(stated).toEqual([reading])
    expect(Object.keys(stated[0] ?? {})).toEqual(['kind', 'billing', 'local', 'models', 'state', 'reason', 'calls', 'outcomes', 'siteCalls', 'inputTokens', 'outputTokens', 'choice'])
    expect(JSON.stringify(stated)).not.toMatch(/bisq\.eth|gpt-5/)
  })

  it('states how many turns of thinking calls gave back by how each ended, and what is kept, as counts, and copies nothing else of it', () => {
    const reading = { kind: 'anthropic', billing: 'per-request', local: false, models: 2, state: 'connected', reason: '', calls: 3, outcomes: { end: 1, server: 2 }, inputTokens: 120, outputTokens: 40, choice: { model: 'none', effort: 'default' }, thinking: { given: { end: { calls: 1, turns: 0 }, server: { calls: 2, turns: 14 } }, held: { conversations: 1, turns: 7, bytes: 4096 } } }
    const wider = { ...reading, thinking: { given: { end: { calls: 1, turns: 0, text: 'what it weighed' }, server: { calls: 2, turns: 14, signature: 'sig' } }, held: { conversations: 1, turns: 7, bytes: 4096, hashes: ['h'], keys: ['k'] }, signatures: ['sig'] } }
    const stated = buildDiagnostics({ ...FACTS, models: [wider] }).models
    expect(stated).toEqual([reading])
    expect(Object.keys(stated[0] ?? {})).toEqual(['kind', 'billing', 'local', 'models', 'state', 'reason', 'calls', 'outcomes', 'inputTokens', 'outputTokens', 'choice', 'thinking'])
    expect(JSON.stringify(stated)).not.toMatch(/weighed|sig|hashes|keys/)
  })

  it('states where a connection stands in the order, whether its row is on and whether its key outlives this run, and copies no other field', () => {
    const reading = { kind: 'anthropic', billing: 'per-request', local: false, models: 7, state: 'connected', reason: '', calls: 0, outcomes: {}, inputTokens: 0, outputTokens: 0, choice: { model: 'none', effort: 'default' }, position: 2, on: false, keys: 'this-run' }
    const wider = { ...reading, id: 'conn-1', name: 'My plan', order: 4 }
    const stated = buildDiagnostics({ ...FACTS, models: [wider] }).models
    expect(stated).toEqual([reading])
    expect(Object.keys(stated[0] ?? {})).toEqual(['kind', 'billing', 'local', 'models', 'state', 'reason', 'calls', 'outcomes', 'inputTokens', 'outputTokens', 'choice', 'position', 'on', 'keys'])
    expect(JSON.stringify(stated)).not.toMatch(/conn-1|My plan/)
  })

  it('states whether a connection that signs in holds a sign-in, and never what the sign-in holds', () => {
    const reading = { kind: 'chatgpt-plan', billing: 'subscription', local: false, models: 3, state: 'needs-sign-in', reason: 'auth', calls: 2, outcomes: { end: 1, auth: 1 }, inputTokens: 20, outputTokens: 8, choice: { model: 'none', effort: 'default' }, signIn: 'signed-out' }
    const wider = { ...reading, access: 'access-token-value', refresh: 'refresh-token-value', clientId: 'oaiapp_x', hostId: 'urn:host', code: 'code-value' }
    const stated = buildDiagnostics({ ...FACTS, models: [wider] }).models
    expect(stated).toEqual([reading])
    expect(JSON.stringify(stated)).not.toMatch(/token-value|oaiapp_x|urn:host|code-value/)
  })

  it('states what the person chose for a connection as fixed words and a level, with the efforts asked of it, and never the id of a model', () => {
    const reading = { kind: 'anthropic', billing: 'per-request', local: false, models: 2, state: 'connected', reason: '', calls: 3, outcomes: { end: 3 }, inputTokens: 120, outputTokens: 40, choice: { model: 'not-listed', effort: 'high' }, efforts: { high: 2, none: 1 }, effortsDropped: 1 }
    const wider = { ...reading, choice: { ...reading.choice, id: 'claude-opus-4-8' } }
    const stated = buildDiagnostics({ ...FACTS, models: [wider] }).models
    expect(stated).toEqual([reading])
    expect(Object.keys(stated[0] ?? {})).toEqual(['kind', 'billing', 'local', 'models', 'state', 'reason', 'calls', 'outcomes', 'inputTokens', 'outputTokens', 'choice', 'efforts', 'effortsDropped'])
    expect(JSON.stringify(stated)).not.toMatch(/claude-opus/)
  })

  it('states the program behind a connection that runs one by its kind of place, its version, its login and counts, and copies nothing else of it', () => {
    const program = { pathKind: 'home-install', version: '2.1.296', login: 'ok', plan: 'max', sessions: 1, bridgeRefused: { origin: 2 }, sessionsRefused: { 'not-yours': 1, 'slash-commands-listed': 2 }, modelsFrom: 'fallback', modelsFallback: 'timeout', defaultModel: 'fallback', efforts: { high: 2, none: 1 }, effortsDropped: 1, answersKeptAlive: 3, apiRetries: 4, apiRetriesBy: { overloaded: 3, rate_limit: 1 } }
    const reading = { kind: 'claude-code', billing: 'subscription', local: true, models: 3, state: 'connected', reason: '', calls: 2, outcomes: { end: 2 }, inputTokens: 90, outputTokens: 30, choice: { model: 'none', effort: 'default' }, program }
    const wider = { ...reading, program: { ...program, path: '/home/person/.local/bin/claude', email: 'person@example.test', token: 'abc123' } }
    const stated = buildDiagnostics({ ...FACTS, models: [wider] }).models
    expect(stated).toEqual([reading])
    expect(Object.keys(stated[0]?.program ?? {})).toEqual(['pathKind', 'version', 'login', 'plan', 'sessions', 'bridgeRefused', 'sessionsRefused', 'modelsFrom', 'modelsFallback', 'defaultModel', 'efforts', 'effortsDropped', 'answersKeptAlive', 'apiRetries', 'apiRetriesBy'])
    expect(JSON.stringify(stated)).not.toMatch(/person|example\.test|abc123/)
  })

  it('states the pages read for integrations by the website, who asked, how each read ended and the bytes, and nothing past the website', () => {
    const reading = { caller: 'integration:ai-agent', origin: 'https://pages.example', reads: 3, outcomes: { read: 2, denied: 1 }, bytes: 4096 }
    const wider = { ...reading, address: 'https://pages.example/private?token=abc', text: 'the page said this' }
    const stated = buildDiagnostics({ ...FACTS, webFetch: { answers: { allowed: 2, unreadable: 0, blocked: false, refusedAll: 1 }, reads: [wider], roads: {} } }).webFetch
    expect(stated).toEqual({ answers: { allowed: 2, unreadable: 0, blocked: false, refusedAll: 1 }, reads: [reading], roads: {} })
    expect(JSON.stringify(stated)).not.toMatch(/token=abc|the page said|private/)
  })

  it('states how many reads each road carried, above zero only', () => {
    const stated = buildDiagnostics({ ...FACTS, webFetch: { answers: { allowed: 0, unreadable: 0, blocked: false, refusedAll: 0 }, reads: [], roads: { pinned: 3, 'inside-proxy': 1, server: 0 } } }).webFetch
    expect(stated.roads).toEqual({ pinned: 3, 'inside-proxy': 1 })
  })

  it('states the refusals of the hosted roads by road and reason, above zero only, and nothing a road might have known of the server', () => {
    const reading = { models: { 'connected-inside': 2 }, 'sign-in': {}, pinning: { inside: 1, proxy: 3 } }
    const wider = { ...reading, models: { ...reading.models, unobserved: 0 }, address: 'https://192.168.1.20/v1', pinning: { ...reading.pinning, 'host-name': 0 } }
    const stated = buildDiagnostics({ ...FACTS, hostedRoads: wider }).hostedRoads
    expect(stated).toEqual(reading)
    expect(Object.keys(stated)).toEqual(['models', 'sign-in', 'pinning'])
    expect(JSON.stringify(stated)).not.toMatch(/192\.168|host-name|unobserved/)
  })

  it('states what the scans before publishing did as counts and fixed words, and copies only the fields of a reading', () => {
    const reading = { scans: 3, files: 40, bytes: 12_000, clean: 1, blocked: 2, incomplete: 1, notScanned: { 'not-kept': 1 }, findings: { secret: 2, location: 1 }, answers: { publish: 1, exclude: 1, remembered: 1 } }
    const wider = { ...reading, lastPath: 'private/notes.txt', lastCid: 'bafy', findings: { ...reading.findings, 'broken': Number.NaN } }
    const stated = buildDiagnostics({ ...FACTS, publishScan: wider }).publishScan
    expect(stated).toEqual(reading)
    expect(Object.keys(stated)).toEqual(['scans', 'files', 'bytes', 'clean', 'blocked', 'incomplete', 'notScanned', 'findings', 'answers'])
    expect(JSON.stringify(stated)).not.toMatch(/private|bafy/)
  })

  it('states what announcing and naming did as counts and fixed words, and copies only the fields of a reading', () => {
    const keeping = { announcing: 'on' as const, keyStorage: 'kept' as const, nodeKeys: 'sealed' as const, plainLeft: false, held: true, roots: 2, names: 1, republishes: { ok: 4, 'no-peer': 1, failed: 0, skipped: 2 }, record: 'ok' as const, punch: { state: 'ready' as const, relaysKnown: 7, relaysHeld: 2, punched: 3, failed: 1 } }
    const deleted = { unprovided: 2, 'unprovide-failed': 0, dropped: 1, 'kept-by-choice': 1, 'not-reachable': 0, failed: 0, keyed: 3, owed: 0, 'record-blocked': 0 }
    const reading = { relaySet: true, reach: { portOpening: true, mapping: 'mapped' as const, reach: 'unreachable' as const, reason: 'blocked' as const, via: 'none' as const, fellBack: 'none' as const }, announces: { ok: 2, unscanned: 1 }, withdrawals: { withdrawn: 1 }, keys: { made: 1 }, names: { ok: 1 }, lists: { listed: 3 }, verdicts: { ok: 3, exclude: 1 }, sheet: { asked: 2, publish: 1, 'not-now': 1 }, keeping, delete: deleted, pinning: { serviceSet: true, keeps: { asked: 1 }, releases: {}, checks: { pinned: 1 }, setups: { kept: 1 } } }
    const wider = { ...reading, lastCid: 'bafy', relayAddress: '/ip4/93.184.216.34/tcp/4821/p2p/12D3KooW', announces: { ...reading.announces, broken: Number.NaN }, keeping: { ...keeping, keyName: 'k51qzi5uqu5dl', republishes: { ...keeping.republishes, cid: 'bafy' }, punch: { ...keeping.punch, relay: '/ip4/93.184.216.35/tcp/443/p2p/12D3KooX', address: '/ip4/10.0.0.2/udp/4821' } }, delete: { ...deleted, 'my-private-blog': 4 } }
    const stated = buildDiagnostics({ ...FACTS, publishing: wider }).publishing
    expect(stated).toEqual(reading)
    expect(Object.keys(stated)).toEqual(['relaySet', 'reach', 'announces', 'withdrawals', 'keys', 'names', 'lists', 'verdicts', 'sheet', 'keeping', 'delete', 'pinning'])
    expect(Object.keys(stated.keeping)).toEqual(['announcing', 'keyStorage', 'nodeKeys', 'plainLeft', 'held', 'roots', 'names', 'republishes', 'record', 'punch'])
    expect(Object.keys(stated.keeping.punch)).toEqual(['state', 'relaysKnown', 'relaysHeld', 'punched', 'failed'])
    expect(JSON.stringify(stated)).not.toMatch(/bafy|93\.184|10\.0\.0|12D3Koo|k51/)
  })

  it('states why the node fell back from punching by one of its two words, and any other word as none', () => {
    const fellBack = (word: unknown): unknown => buildDiagnostics({ ...FACTS, publishing: { ...FACTS.publishing, reach: { ...FACTS.publishing.reach, fellBack: word as never } } }).publishing.reach.fellBack
    expect(fellBack('symmetric-nat')).toBe('symmetric-nat')
    expect(fellBack('no-public-relay')).toBe('no-public-relay')
    for (const odd of ['/ip4/93.184.216.34/tcp/4821', 'ready', 'bafy', 7, undefined]) expect(fellBack(odd), String(odd)).toBe('none')
  })

  it('states what a Delete did by the fixed words only, each a whole count, whatever else the record holds', () => {
    const odd = { unprovided: 2.5, dropped: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi', failed: Number.NaN, keyed: -1, owed: 3, 'k51qzi5uqu5secretname': 9, 'https://garden.example': 1, label: 'my-private-blog' } as never
    const stated = buildDiagnostics({ ...FACTS, publishing: { ...FACTS.publishing, delete: odd } }).publishing.delete
    expect(stated).toEqual({ unprovided: 0, 'unprovide-failed': 0, dropped: 0, 'kept-by-choice': 0, 'not-reachable': 0, failed: 0, keyed: 0, owed: 3, 'record-blocked': 0 })
    expect(JSON.stringify(stated)).not.toMatch(/bafy|k51|garden|private/)
    const none = buildDiagnostics({ ...FACTS, publishing: { ...FACTS.publishing, delete: undefined as never } }).publishing.delete
    expect(Object.values(none).every((count) => count === 0)).toBe(true)
  })

  it('states the node\'s keeping of published sites by fixed words and whole counts, and a word or count it does not know as the unknown it is', () => {
    const odd = { announcing: 'maybe', keyStorage: 'bafy', nodeKeys: 'k51q', plainLeft: 'yes', held: 1, roots: -1, names: Number.NaN, republishes: { ok: 'bafy', 'no-peer': 2.5, failed: Number.POSITIVE_INFINITY, skipped: 3 }, record: 'peeked' } as never
    const stated = buildDiagnostics({ ...FACTS, publishing: { ...FACTS.publishing, keeping: odd } }).publishing.keeping
    expect(stated).toEqual({ announcing: 'off', keyStorage: 'unused', nodeKeys: 'unknown', plainLeft: false, held: false, roots: 0, names: 0, republishes: { ok: 0, 'no-peer': 0, failed: 0, skipped: 3 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } })
  })

  it('states what publishing to Swarm did as counts and fixed words, and copies only the fields of a reading', () => {
    const own = { chosen: 'own', lastCheck: 'token', checks: { ok: 1, token: 2 }, uploads: { done: 1, failed: 1 }, feedCreates: { done: 1 }, feedUpdates: { done: 3 }, readBacks: { verified: 2, mismatch: 1 }, cancelled: { 'connected-inside': 2, unobserved: 1 } }
    const reading = { uploads: { done: 2, 'no-batch': 1 }, feedCreates: { done: 1 }, feedUpdates: { done: 3, failed: 1 }, verdicts: { ok: 2 }, sheet: { asked: 1, publish: 1 }, keys: { sealed: 1 }, indexes: { kept: 3, recovered: 1 }, ownNode: own }
    const wider = {
      ...reading, lastReference: 'cd'.repeat(32), batchId: 'ab'.repeat(32), owner: '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a', uploads: { ...reading.uploads, broken: Number.NaN },
      ownNode: { ...own, url: 'http://192.168.77.20:1633', token: 'tok-9f2c7a1e5b3d', address: 'http://192.168.77.20:1633', uploads: { ...own.uploads, broken: Number.NaN }, cancelled: { ...own.cancelled, broken: Number.NaN } }
    }
    const stated = buildDiagnostics({ ...FACTS, swarmPublishing: wider }).swarmPublishing
    expect(stated).toEqual(reading)
    expect(Object.keys(stated)).toEqual(['uploads', 'feedCreates', 'feedUpdates', 'verdicts', 'sheet', 'keys', 'indexes', 'ownNode'])
    expect(Object.keys(stated.ownNode)).toEqual(['chosen', 'lastCheck', 'checks', 'uploads', 'feedCreates', 'feedUpdates', 'readBacks', 'cancelled'])
    expect(JSON.stringify(stated)).not.toMatch(/cdcdcd|ababab|19e7e3|192\.168|tok-9f2c/)
  })

  it('states what the pinning service did as counts and fixed words, and copies only the fields of a reading', () => {
    const reading = { serviceSet: true, keeps: { asked: 2, funds: 1 }, releases: { released: 1, 'nothing-held': 1 }, checks: { pinned: 3, queued: 1, failed: 1 }, setups: { kept: 1, 'not-kept': 1 } }
    const wider = { ...reading, lastCid: 'bafy', address: 'https://pins.example.com/psa', token: 'tk_live_8f3a91c2d7e04b65a1f0', keeps: { ...reading.keeps, broken: Number.NaN } }
    const stated = buildDiagnostics({ ...FACTS, publishing: { ...FACTS.publishing, pinning: wider } }).publishing.pinning
    expect(stated).toEqual(reading)
    expect(Object.keys(stated)).toEqual(['serviceSet', 'keeps', 'releases', 'checks', 'setups'])
    expect(JSON.stringify(stated)).not.toMatch(/bafy|pins\.example|tk_live/)
  })

  it('states the Swarm node by whether a chain is configured, where its key stands, whether a plain key of an earlier version is still kept and how its chain calls ended, and nothing a wider reading could add', () => {
    const reading = { chainConfigured: true, key: 'session' as const, plainLeft: true, chainCalls: { blockNumber: { ok: 3, timeout: 1 } }, broadcasts: { allowed: 2, refused: { 'other-contract': 1, value: 3 } }, storage: { purchases: { bought: 1, declined: 2 }, batch: 'waiting' } }
    const wider = { ...reading, address: '0x52908400098527886e0f7030069857d2e4169ee7', password: 'a'.repeat(48), chainCalls: { blockNumber: { ok: 3, timeout: 1 } }, broadcasts: { allowed: 2, refused: { 'other-contract': 1, value: 3 } }, storage: { purchases: { bought: 1, declined: 2 }, batch: 'waiting', batchId: 'cd'.repeat(32), amount: 123 } }
    const stated = buildDiagnostics({ ...FACTS, swarmNode: wider }).swarmNode
    expect(stated).toEqual(reading)
    expect(Object.keys(stated)).toEqual(['chainConfigured', 'key', 'plainLeft', 'chainCalls', 'broadcasts', 'storage'])
    expect(JSON.stringify(stated)).not.toMatch(/0x5290|aaaaaaaa|cdcdcdcd|123/)
  })

  it('leaves out a refusal reason and a purchase outcome that never happened, as it leaves out a function the node never called', () => {
    const stated = buildDiagnostics({ ...FACTS, swarmNode: { chainConfigured: true, key: 'kept', plainLeft: false, chainCalls: {}, broadcasts: { allowed: 1, refused: { 'no-purchase': 0, replay: 2, value: 0 } }, storage: { purchases: { bought: 0, declined: 1, failed: 0 }, batch: 'none' } } }).swarmNode
    expect(stated.broadcasts).toEqual({ allowed: 1, refused: { replay: 2 } })
    expect(stated.storage).toEqual({ purchases: { declined: 1 }, batch: 'none' })
  })

  it('copies what the node counted, so a later call does not change a report already built', () => {
    const calls: Record<string, Record<string, number>> = { blockNumber: { ok: 1 } }
    const stated = buildDiagnostics({ ...FACTS, swarmNode: { chainConfigured: true, key: 'session', plainLeft: false, chainCalls: calls, broadcasts: { allowed: 0, refused: {} }, storage: { purchases: {}, batch: 'none' } } }).swarmNode
    calls['blockNumber']!['ok'] = 99
    expect(stated.chainCalls).toEqual({ blockNumber: { ok: 1 } })
  })

  it('states how many tabs carry each tunnel choice, as counts and nothing else', () => {
    expect(diagnostics.browser.tunnels).toEqual({ tabs: { nym: 1, socks5: 0, direct: 0, integration: 0 } })
    expect(Object.keys(diagnostics.browser.tunnels)).toEqual(['tabs'])
    expect(Object.values(diagnostics.browser.tunnels.tabs).every((count) => Number.isInteger(count))).toBe(true)
  })

  it('states how often the network service restarted and how the latest hold ended, as counts and one fixed word', () => {
    expect(diagnostics.browser.networkService).toEqual({ restarts: 2, timedOut: 1, last: 'reapplied' })
    expect(Object.keys(diagnostics.browser.networkService)).toEqual(['restarts', 'timedOut', 'last'])
    const never = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, networkService: { restarts: 0, timedOut: 0, last: 'none' } } })
    expect(never.browser.networkService).toEqual({ restarts: 0, timedOut: 0, last: 'none' })
  })

  it('states how often the main process stalled and the longest stall, as counts and milliseconds', () => {
    expect(diagnostics.browser.mainStalls).toEqual({ over1s: 3, over5s: 1, longestMs: 6200 })
    expect(Object.keys(diagnostics.browser.mainStalls)).toEqual(['over1s', 'over5s', 'longestMs'])
    expect(Object.values(diagnostics.browser.mainStalls).every((count) => Number.isInteger(count))).toBe(true)
  })

  it('states whether the system\'s proxy is copied and why not, as four fixed words and nothing else', () => {
    expect(diagnostics.browser.systemProxy).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(Object.keys(diagnostics.browser.systemProxy)).toEqual(['source', 'mode', 'state', 'reason'])
    const left = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, systemProxy: { source: 'gnome', mode: 'script', state: 'system', reason: 'unfetched' } } })
    expect(left.browser.systemProxy).toEqual({ source: 'gnome', mode: 'script', state: 'system', reason: 'unfetched' })
  })

  it('states what the name relay is doing as one state, the provider, whether Chromium\'s resolver is held and a count for each refusal, and nothing else', () => {
    expect(diagnostics.browser.nameRelay).toEqual({ state: 'relaying', provider: 'quad9', resolver: 'held', refused: { 'not-found': 2, 'no-answer': 0, 'sign-in': 0, refused: 0, unreachable: 1, inside: 0, anonymity: 0, unsure: 0, unpinned: 0 } })
    expect(Object.keys(diagnostics.browser.nameRelay)).toEqual(['state', 'provider', 'resolver', 'refused'])
    expect(Object.values(diagnostics.browser.nameRelay.refused).every((count) => Number.isInteger(count))).toBe(true)
  })

  it('reports the relay\'s switch among the settings, as a value only', () => {
    expect(REPORTED_SETTINGS).toContain('privacy.resolveBehindProxy')
    expect(reportedSettings((key) => key === 'privacy.resolveBehindProxy' ? true : undefined)).toEqual({ 'privacy.resolveBehindProxy': true })
  })

  it('states whether the tunnel profiles\' cookies are kept in step with normal browsing, as one word and counts', () => {
    expect(diagnostics.browser.signIns).toEqual({ state: 'mirroring', sessions: 2, copied: 14, removed: 1, failed: 0, suppressed: 0 })
    expect(Object.keys(diagnostics.browser.signIns)).toEqual(['state', 'sessions', 'copied', 'removed', 'failed', 'suppressed'])
    expect(Object.values(diagnostics.browser.signIns).filter((value) => typeof value !== 'number')).toEqual(['mirroring'])
  })

  it('carries the start-up record whole, and it holds only numbers, flags and names', () => {
    expect(diagnostics.startup).toEqual(STARTUP)
    const leaves = (value: unknown): unknown[] => typeof value === 'object' && value !== null ? Object.values(value).flatMap(leaves) : [value]
    for (const leaf of leaves(diagnostics.startup)) expect(['number', 'boolean', 'string'].includes(typeof leaf) || leaf === null).toBe(true)
    for (const leaf of leaves(diagnostics.startup).filter((value) => typeof value === 'string')) expect(String(leaf)).not.toMatch(/[/\\]/)
  })

  it('rounds the uptime to whole seconds', () => {
    expect(diagnostics.app.uptimeSec).toBe(12)
  })

  it('keeps only the string entries of the graphics feature status, and reads each device\'s four facts', () => {
    expect(diagnostics.gpu.features).toEqual({ webgl: 'enabled', gpu_compositing: 'disabled_software' })
    expect(diagnostics.gpu.devices).toEqual([{ vendorId: 32902, deviceId: 4680, driverVersion: '25.1', active: true }, { vendorId: 0, deviceId: 0, driverVersion: '', active: false }])
  })

  it('has no devices when the graphics report is unavailable', () => {
    expect(buildDiagnostics({ ...FACTS, gpuInfo: undefined, gpuStatus: undefined }).gpu).toEqual({ features: {}, devices: [], webgpu: { state: 'unknown', reason: 'unknown' }, x11Vulkan: { onAtStart: false, revert: null }, webgpuSites: { default: 'ask', allowed: 2, blocked: 1 } })
  })

  describe('the WebGPU question', () => {
    it('states the default and how many sites are allowed and blocked, as numbers and a word, never which sites', () => {
      expect(diagnostics.gpu.webgpuSites).toEqual({ default: 'ask', allowed: 2, blocked: 1 })
      expect(Object.keys(diagnostics.gpu.webgpuSites)).toEqual(['default', 'allowed', 'blocked'])
      expect(buildDiagnostics({ ...FACTS, webgpuSites: { default: 'block', allowed: 0, blocked: 0 } }).gpu.webgpuSites).toEqual({ default: 'block', allowed: 0, blocked: 0 })
    })

    it('counts the answers of one kind and no other', () => {
      const entries = [
        { origin: 'https://a.example', kind: 'webgpu', value: 'allow' }, { origin: 'https://b.example', kind: 'webgpu', value: 'allow' },
        { origin: 'https://c.example', kind: 'webgpu', value: 'block' }, { origin: 'https://a.example', kind: 'camera', value: 'allow' },
        { origin: 'https://d.example', kind: 'camera', value: 'block' }
      ]
      expect(siteAnswerCounts(entries, 'webgpu')).toEqual({ allowed: 2, blocked: 1 })
      expect(siteAnswerCounts(entries, 'camera')).toEqual({ allowed: 1, blocked: 1 })
      expect(siteAnswerCounts(entries, 'midi')).toEqual({ allowed: 0, blocked: 0 })
      expect(siteAnswerCounts([], 'webgpu')).toEqual({ allowed: 0, blocked: 0 })
    })

    it('puts no origin in the report', () => {
      const text = JSON.stringify(buildDiagnostics(FACTS).gpu)
      expect(text).not.toMatch(/https?:/)
    })
  })

  describe('the X11 setting for WebGPU', () => {
    const REVERT = { at: '2026-11-03T08:00:00.000Z', why: 'gpu-crash' } as const
    const x11 = (x11Vulkan: DiagnosticsFacts['x11Vulkan'], session = 'x11'): ReturnType<typeof buildDiagnostics> =>
      buildDiagnostics({ ...FACTS, system: { ...FACTS.system, session, ozone: 'x11' }, gpuStatus: { webgpu: 'enabled', gpu_compositing: 'enabled' }, x11Vulkan }, { kind: 'none' })

    it('carries what the run did and the last revert, with the time and a fixed word for why', () => {
      expect(x11({ onAtStart: true, revert: null }).gpu.x11Vulkan).toEqual({ onAtStart: true, revert: null })
      expect(x11({ onAtStart: false, revert: REVERT }).gpu.x11Vulkan).toEqual({ onAtStart: false, revert: REVERT })
    })

    it('says the setting found no card when it is on and the page got no adapter, and that Orivon turned it off after a revert', () => {
      expect(x11({ onAtStart: true, revert: null }).gpu.webgpu).toEqual({ state: 'unavailable', reason: 'x11-vulkan-no-adapter' })
      expect(x11({ onAtStart: false, revert: REVERT }).gpu.webgpu).toEqual({ state: 'unavailable', reason: 'x11-vulkan-reverted' })
      expect(x11({ onAtStart: false, revert: null }).gpu.webgpu).toEqual({ state: 'unavailable', reason: 'x11' })
    })

    it('gives the same state and reason whatever the WebGPU default is: only the sentence on orivon://gpu depends on it, and a report carries no sentence', () => {
      const reading = (webgpuSites: DiagnosticsFacts['webgpuSites']): ReturnType<typeof buildDiagnostics> =>
        buildDiagnostics({ ...FACTS, system: { ...FACTS.system, session: 'x11', ozone: 'x11' }, gpuStatus: { webgpu: 'enabled', gpu_compositing: 'enabled' }, webgpuSites }, { kind: 'none' })
      for (const sites of [{ default: 'ask', allowed: 0, blocked: 0 }, { default: 'block', allowed: 0, blocked: 0 }]) {
        expect(reading(sites).gpu.webgpu).toEqual({ state: 'unavailable', reason: 'x11' })
      }
    })

    it('reports the setting among the settings it states', () => {
      expect(REPORTED_SETTINGS).toContain('graphics.webgpuOnX11')
    })
  })

  describe('the WebGPU entry', () => {
    const BRIDGE_OFF = { webgpu: 'disabled_off', webgpu_on_vk_via_gl_interop: 'disabled_off', gpu_compositing: 'enabled' }
    const onX11 = (session: string): ReturnType<typeof buildDiagnostics> => buildDiagnostics({ ...FACTS, system: { ...FACTS.system, session, ozone: 'x11' }, gpuStatus: BRIDGE_OFF })

    it('states whether WebGPU is off and why, as a state and a reason code and nothing else', () => {
      expect(diagnostics.gpu.webgpu).toEqual({ state: 'unavailable', reason: 'software-only' })
      expect(onX11('x11').gpu.webgpu).toEqual({ state: 'unavailable', reason: 'x11' })
      expect(Object.keys(onX11('x11').gpu.webgpu)).toEqual(['state', 'reason'])
    })

    it('reads the session the report already carries, to tell XWayland from an X11 session', () => {
      expect(onX11('wayland').gpu.webgpu).toEqual({ state: 'unavailable', reason: 'xwayland' })
    })

    it('takes the outcome of the page that asked for the report, which is how a working computer reads available', () => {
      const working = { ...FACTS, gpuStatus: { webgpu: 'enabled', webgpu_on_vk_via_gl_interop: 'enabled', gpu_compositing: 'enabled' } }
      expect(buildDiagnostics(working).gpu.webgpu).toEqual({ state: 'unknown', reason: 'unknown' })
      expect(buildDiagnostics(working, { kind: 'adapter' }).gpu.webgpu).toEqual({ state: 'available', reason: 'adapter' })
      expect(buildDiagnostics(working, { kind: 'none' }).gpu.webgpu).toEqual({ state: 'unavailable', reason: 'no-adapter' })
    })
  })

  it('groups the processes by type with their memory in MB', () => {
    expect(diagnostics.processes).toEqual([{ type: 'Tab', count: 2, memoryMb: 3 }, { type: 'GPU', count: 1, memoryMb: 1 }])
  })

  it('names the displays by size and scale', () => {
    expect(diagnostics.displays).toEqual([{ width: 1920, height: 1080, scale: 1.25 }])
  })

  it('lists the newest ten local crashes without their message, stack or page', () => {
    const many: CrashRecord[] = Array.from({ length: 15 }, (_, index) => ({ ...CRASH, id: index.toString(16).padStart(16, '0'), at: `2026-10-07T10:${String(index).padStart(2, '0')}:00Z` }))
    const { recentCrashes } = buildDiagnostics({ ...FACTS, crashes: many })
    expect(recentCrashes).toHaveLength(10)
    expect(recentCrashes[0]?.at).toBe('2026-10-07T10:14:00Z')
    expect(Object.keys(recentCrashes[0] ?? {})).toEqual(['kind', 'at', 'process', 'reason', 'exitCode'])
  })
})

describe('appSocketReadings', () => {
  it('lists the apps holding anything, the fullest first, and leaves out an idle one', () => {
    expect(appSocketReadings([
      { open: 0, inFlight: 0, allowance: 64 },
      { open: 12, inFlight: 1, allowance: 64 },
      { open: 384, inFlight: 0, allowance: 384 },
      { open: 0, inFlight: 40, allowance: 64 }
    ])).toEqual([
      { open: 384, inFlight: 0, allowance: 384 },
      { open: 12, inFlight: 1, allowance: 64 },
      { open: 0, inFlight: 40, allowance: 64 }
    ])
  })

  it('lists at most the busiest few, and only the three numbers of each', () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ open: index + 1, inFlight: 0, allowance: 64, origin: 'https://private.example' }))
    const listed = appSocketReadings(many)
    expect(listed).toHaveLength(REPORTED_APPS)
    expect(listed[0]?.open).toBe(20)
    expect(Object.keys(listed[0] ?? {})).toEqual(['open', 'inFlight', 'allowance'])
  })
})

describe('meteredReadings', () => {
  const reading = { kind: 'site' as const, code: 'METER_0_1', group: 'spend', used: 0, budget: 200, refused: 0 }

  it('lists the groups that counted or refused a call today, the most refused first, and leaves out an idle one', () => {
    expect(meteredReadings([
      reading,
      { ...reading, used: 30 },
      { ...reading, kind: 'integration', used: 10, refused: 2 },
      { ...reading, kind: 'extension', used: 0, refused: 2 }
    ]).map(({ kind, used, refused }) => `${kind}:${used}:${refused}`)).toEqual(['integration:10:2', 'extension:0:2', 'site:30:0'])
  })

  it('states a vanished budget as null and lists at most the busiest few, with only the six fields of each', () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ ...reading, used: index + 1, budget: null, origin: 'https://private.example', content: 'a prompt' }))
    const listed = meteredReadings(many)
    expect(listed).toHaveLength(REPORTED_METERED)
    expect(listed[0]?.used).toBe(20)
    expect(listed[0]?.budget).toBeNull()
    expect(Object.keys(listed[0] ?? {})).toEqual(['kind', 'code', 'group', 'used', 'budget', 'refused'])
  })

  it('reaches the report as it was read', () => {
    expect(buildDiagnostics(FACTS).browser.metered).toEqual(FACTS.browser.metered)
  })

  it('states what a site used through an integration against the figure it is held to, as a kind of its own and with whether the person set the figure', () => {
    const through = { ...reading, kind: 'site-through-integration' as const, used: 120, budget: 300, figure: 'set' as const }
    const listed = meteredReadings([{ ...through, origin: 'https://private.example', integration: 'integration:https://private.example#desk' } as typeof through, { ...through, used: 30, budget: 100, figure: 'unasked' }])
    expect(listed).toEqual([
      { kind: 'site-through-integration', code: 'METER_0_1', group: 'spend', used: 120, budget: 300, refused: 0, figure: 'set' },
      { kind: 'site-through-integration', code: 'METER_0_1', group: 'spend', used: 30, budget: 100, refused: 0, figure: 'unasked' }
    ])
    expect(JSON.stringify(buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, metered: listed } }).browser.metered)).not.toMatch(/private|integration:/)
  })

  it('states, for each holder, whether the person set its figure or it is the default of its kind, a number or no limit either way', () => {
    const listed = meteredReadings([
      { ...reading, kind: 'integration' as const, used: 9, budget: NO_DAILY_LIMIT, figure: 'unasked' as const },
      { ...reading, kind: 'integration' as const, used: 8, budget: 50_000, figure: 'set' as const },
      { ...reading, kind: 'site' as const, used: 7, budget: 200_000, figure: 'unasked' as const }
    ])
    expect(listed.map(({ kind, budget, figure }) => [kind, budget, figure])).toEqual([['integration', 'no limit', 'unasked'], ['integration', 50_000, 'set'], ['site', 200_000, 'unasked']])
    expect(buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, metered: listed } }).browser.metered).toEqual(listed)
  })

  it('leaves the figure out of a reading that has none, so a holder\'s own reading keeps its six fields', () => {
    expect(Object.keys(meteredReadings([{ ...reading, used: 5 }])[0] ?? {})).toEqual(['kind', 'code', 'group', 'used', 'budget', 'refused'])
  })

  it('states a holder with no limit as no limit, beside what it used, and never as a number or as null', () => {
    const facts = { ...FACTS, browser: { ...FACTS.browser, metered: meteredReadings([{ ...reading, kind: 'integration' as const, used: 4_200_000, budget: NO_DAILY_LIMIT }]) } }
    expect(buildDiagnostics(facts).browser.metered).toEqual([{ kind: 'integration', code: 'METER_0_1', group: 'spend', used: 4_200_000, budget: 'no limit', refused: 0 }])
    expect(JSON.stringify(buildDiagnostics(facts).browser.metered)).toContain('"budget":"no limit"')
  })
})

describe('tlsListenerReadings', () => {
  const LISTENER = { port: 8443, scope: 'network' as const, subject: 'CN=app.example', validTo: 'Dec  1 00:00:00 2027 GMT', handshakesFailed: 2, lastErrorCode: 'ERR_SSL_HTTP_REQUEST' }

  it('states each listener\'s port, scope, certificate subject and expiry, failed handshakes and last error code', () => {
    expect(tlsListenerReadings([LISTENER])).toEqual([LISTENER])
  })

  it('says "not read yet" for the certificate of a pfx bundle before a handshake has read it, and "none" for no failure', () => {
    expect(tlsListenerReadings([{ port: 8443, scope: 'local', handshakesFailed: 0 }])).toEqual([
      { port: 8443, scope: 'local', subject: 'not read yet', validTo: 'not read yet', handshakesFailed: 0, lastErrorCode: 'none' }
    ])
  })

  it('lists the listeners with the most failures first, and at most the first few', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({ ...LISTENER, port: 9000 + index, handshakesFailed: index }))
    const listed = tlsListenerReadings(many)
    expect(listed).toHaveLength(REPORTED_TLS_LISTENERS)
    expect(listed.map((reading) => reading.handshakesFailed)).toEqual([11, 10, 9, 8, 7, 6, 5, 4])
  })

  it('keeps only the named fields: a key, a passphrase or a certificate on the input cannot reach the report', () => {
    const [reading] = tlsListenerReadings([{ ...LISTENER, key: 'PRIVATE KEY', passphrase: 'pw', cert: '-----BEGIN CERTIFICATE-----' } as never])
    expect(Object.keys(reading ?? {})).toEqual(['port', 'scope', 'subject', 'validTo', 'handshakesFailed', 'lastErrorCode'])
  })

  it('cuts the subject to one short printable line, and an error code that is not a code to "other"', () => {
    const [reading] = tlsListenerReadings([{ ...LISTENER, subject: `CN=${'a'.repeat(500)}\nO=b\u0000`, lastErrorCode: 'free text, not a code' }])
    expect(reading?.subject.length).toBeLessThanOrEqual(120)
    expect(reading?.subject).not.toMatch(/[^\x20-\x7e]/)
    expect(reading?.lastErrorCode).toBe('other')
  })
})

describe('budgetChangeReadings', () => {
  it('lists the kinds of holder that had a budget set, with a count each, and leaves out a kind nobody set one for', () => {
    expect(budgetChangeReadings([{ kind: 'site', changes: 3 }, { kind: 'integration', changes: 0 }, { kind: 'extension', changes: 1 }])).toEqual([{ kind: 'site', changes: 3 }, { kind: 'extension', changes: 1 }])
    expect(budgetChangeReadings([{ kind: 'site', changes: 0 }])).toEqual([])
  })

  it('says a kind and a count and nothing else, even of a reading that carries more', () => {
    const listed = budgetChangeReadings([{ kind: 'site', changes: 2, origin: 'https://private.example', budget: 5000 } as never])
    expect(Object.keys(listed[0] ?? {})).toEqual(['kind', 'changes'])
  })

  it('reaches the report as it was read', () => {
    expect(buildDiagnostics(FACTS).browser.budgetChanges).toEqual(FACTS.browser.budgetChanges)
  })
})
