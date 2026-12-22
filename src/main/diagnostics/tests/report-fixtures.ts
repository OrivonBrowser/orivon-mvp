import { buildDiagnostics } from '../diagnostics-facts.js'
import type { DiagnosticsFacts } from '../diagnostics-facts.js'
import type { CrashRecord } from '../crash-records.js'
import type { ProblemNote } from '../problem-notes.js'
import type { ReportChoices, ReportSources } from '../report-payload.js'
import type { StartupRecord } from '../../startup/startup-marks.js'

export const HOME = '/home/ann'

export const CRASH: CrashRecord = {
  id: '0123456789abcdef',
  sessionId: 'session-1',
  kind: 'renderer',
  at: '2026-10-07T11:00:00Z',
  process: 'tab',
  reason: 'crashed',
  exitCode: 133,
  message: 'The page died at /home/ann/secret.html',
  stack: 'Error: x\n    at f (/home/ann/git/orivon/src/a.ts:1:1)',
  page: 'https://example.org/path?q=1'
}

export const PROBLEM: ProblemNote = {
  id: '89abcdef01234567',
  area: 'ipfs-node',
  summary: 'The IPFS node did not start.',
  code: 'exit-1',
  at: '2026-10-07T10:30:00Z',
  lastAt: '2026-10-07T10:45:00Z',
  count: 3
}

export const OTHER_PROBLEM: ProblemNote = { id: '1111222233334444', area: 'update', summary: 'The update could not be checked.', at: '2026-10-07T10:40:00Z', lastAt: '2026-10-07T10:40:00Z', count: 1 }

export const STARTUP: StartupRecord = {
  schema: 2,
  base: 'process-creation',
  complete: true,
  firstRun: false,
  electron: '44.0.0',
  node: '24.0.0',
  app: '0.1.0',
  packaged: false,
  launch: 'source',
  compiled: 'folder',
  marks: { entry: 310, launched: 335, bootStart: 480, beforeReadyDone: 495, appReady: 560, afterReadyDone: 790, storesLoaded: 820, firstWindowStart: 900, firstWindowCreated: 960, chromeLoaded: 1210, chromeReadyToShow: 1230, windowShown: 1240, packetsStart: null, packetsAdded: null, firstTabLoaded: 1390, afterWindowDone: 1500, webContentReady: 1510 },
  hooks: [{ name: 'diagnostics', phase: 'beforeReady', ms: 2 }, { name: 'broker', phase: 'afterReady', ms: 41 }]
}

export const FACTS: DiagnosticsFacts = {
  commit: 'abcdef012345',
  channel: 'source',
  versions: { electron: '44.0.0', chromium: '150.0.0.0', node: '24.0.0', v8: '15.0' },
  packaged: false,
  uptimeSec: 12.4,
  system: { platform: 'linux', release: '7.0.0', arch: 'x64', cpus: 8, cpuModel: 'Test CPU', memoryMb: 16000, freeMemoryMb: 8000, locale: 'en-US', session: 'wayland', desktop: 'GNOME', ozone: '' },
  gpuStatus: { webgl: 'enabled', gpu_compositing: 'disabled_software', note: 3 },
  x11Vulkan: { onAtStart: false, revert: null },
  webgpuSites: { default: 'ask', allowed: 2, blocked: 1 },
  gpuInfo: { gpuDevice: [{ vendorId: 32902, deviceId: 4680, driverVersion: '25.1', active: true, deviceString: 'ignored' }, {}] },
  displays: [{ width: 1920, height: 1080, scaleFactor: 1.25 }],
  processes: [{ type: 'Tab', workingSetKb: 2048 }, { type: 'Tab', workingSetKb: 1024 }, { type: 'GPU', workingSetKb: 512 }],
  browser: { windows: 1, tabs: 3, privateSession: false, tunnels: { tabs: { nym: 1, socks5: 0, direct: 0, integration: 0 } }, networkService: { restarts: 2, timedOut: 1, last: 'reapplied' }, mainStalls: { over1s: 3, over5s: 1, longestMs: 6200 }, systemProxy: { source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' }, nameRelay: { state: 'relaying', provider: 'quad9', resolver: 'held', refused: { 'not-found': 2, 'no-answer': 0, 'sign-in': 0, refused: 0, unreachable: 1, inside: 0, anonymity: 0, unsure: 0, unpinned: 0 } }, nameRouter: { integration: ['orivon', 'orv'], engine: ['com'], other: 'engine', decisions: 3, table: 'fed', fronts: [{ label: 'name', content: 4, address: 1, engine: 2, refused: 1, lastRefusal: 'no-public-address' }] }, signIns: { state: 'mirroring', sessions: 2, copied: 14, removed: 1, failed: 0, suppressed: 0 }, extensions: [{ id: 'abc', name: 'Ext', version: '1.0', enabled: true }], appSockets: [{ open: 5, inFlight: 2, allowance: 64 }], metered: [{ kind: 'site', code: 'METER_0_1', group: 'spend', used: 150, budget: 200, refused: 1 }], budgetChanges: [{ kind: 'site', changes: 2 }], siteLimits: { shown: 4, kept: 1, raised: 2, settings: 1, closed: 1, notApplied: 0, wentOn: 3 }, confirmCalls: [{ code: 'FIXTURE_PUBLISH_0_1', group: 'publish', allowed: 3, remembered: 2, 'by-mode': 0, declined: 1 }], aiAgent: { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: { by: 'stop', calls: 2, secondsAgo: 30 } }, tlsListeners: [], bareWorkers: { state: 'running', workers: [{ kind: 'listed', key: 'k51qzi5uqu5dexample', entry: 'workers/main.js', pid: 4242, startedAt: '2026-12-21T10:00:00.000Z' }], runtime: { state: 'ok', version: '1.40.2', detail: '' }, allowList: { state: 'fresh', readAt: '2026-12-21T09:00:00.000Z', keys: 3, lastError: null }, handles: { held: 1, exitedAwaitingPage: 0 }, consent: { off: [], offError: null, sessionGrants: 0, asking: 0 }, refusals: [{ at: '2026-12-21T09:30:00.000Z', kind: 'loopback', gate: 'consent', code: 'denied' }] }, settings: { 'appearance.theme': 'system' }, nameChanges: { read: 3, changed: 1, unread: 0, dormant: 2, 'not-read': 1 }, nameJudgements: { now: { proven: 2, unproven: 1, unread: 0, none: 0 }, landed: { seen: 2, 'not-seen-yet': 1 }, unread: { unconfirmed: 1, pending: 0, 'some-silent': 1, 'code-changed': 1, 'implementation-changed': 0, 'code-unread': 0, 'value-sent': 1, 'not-canonical': 0, 'name-outside': 0, 'name-unreadable': 0, 'answerer-elsewhere': 0 } }, nameLookups: { answered: 5, refusedOffchain: 2, failed: 1 }, walletSends: { lookupAnswered: 4, lookupProven: 1, lookupNoAccount: 1, lookupInvalid: 0, lookupUnavailable: 2, lookupTimeout: 1, lookupLimit: 0, lookupClosed: 3, typedTaken: 2, typedRefused: 1, begun: 3, recheckSame: 2, recheckChanged: 1, recheckUnread: 0, sendStale: 1, sendInvalid: 0, sendBusy: 1, sendUnavailable: 0, sendRefused: 0, sendClosed: 0, sendPaid: 1, sendDeclined: 1, sendNavigated: 0, sendPageGone: 1, sendFailed: 0, sendUnknown: 0, sendExpired: 0, sendChanged: 0, sendUnread: 0 }, pinFormat: { state: 'done', attempts: 1, rewritten: 12, skipped: 1, earlierRead: 3 }, promptApi: { sessions: 2, refused: { declined: 1, needsClick: 0 }, prompts: { answered: 3, quota: 1, budget: 1, failed: 0, aborted: 1 }, websites: { sessions: 1, refused: { declined: 1, needsClick: 0 }, prompts: { answered: 1, quota: 0, budget: 0, failed: 0, aborted: 0 } } }, systemSchemeApps: 2, installedPins: { followed: 1, fixed: 2, unread: 0 }, secureDnsAnswering: 'quad9' },
  networks: [{ id: 'light-client', status: 'Asleep', tone: 'idle', on: true }, { id: 'ipfs', status: 'Not running', tone: 'bad', on: true }, { id: 'swarm', status: 'Off', tone: 'idle', on: false }, { id: 'nym', status: 'Running', tone: 'ok', on: true }],
  tunnels: [{ id: 'installed', on: true, state: 'failing', connections: 0, strikes: 3 }],
  integrationScores: [
    { row: 'builtin:ethfs', type: 'data-gathering', filedBy: 'builtin', outcome: 'judged', lead: 1, level: 3, at: '2026-11-05T20:00:00Z' },
    { row: 'installed', type: 'catalogue', filedBy: 'declaration', outcome: 'no-score', at: '2026-11-05T20:00:01Z' }
  ],
  integrationHosts: {
    hosts: [{ kind: 'component', background: true, source: 'installed', state: 'live', route: 'own' }, { kind: 'page', background: false, source: 'installed', state: 'live', route: 'own' }],
    lastSlept: { kind: 'page', freeMb: 410, lineMb: 1638 },
    owes: { hosts: 2, spaces: 5 }
  },
  models: [],
  webFetch: { answers: { allowed: 0, unreadable: 0, blocked: false, refusedAll: 0 }, reads: [], roads: {} },
  hostedRoads: { models: { 'connected-inside': 1 }, 'sign-in': { proxy: 1 } },
  packages: { example: { calls: { answered: 3, failed: 1 }, state: 'ready' } },
  integrationReports: [{ name: 'Example integration', facts: { 'calls.answered': 3, ready: true, route: 'own' } }],
  loads: [{ namespace: '.eth', outcome: 'failed', ms: 6400, steps: [{ stage: 'name', by: 'ENS', state: 'done', ms: 800 }, { stage: 'content', by: "Orivon's IPFS node", state: 'failed', ms: 5600 }] }],
  crashes: [CRASH],
  problems: [PROBLEM, OTHER_PROBLEM],
  startup: STARTUP
}

export const CHOICES: ReportChoices = { crashId: CRASH.id, problemId: null, description: '  It crashed.  ', contact: ' ann@example.org ', diagnostics: true, log: true, page: true, dump: true, agentTask: false }

export function sources (overrides: Partial<ReportSources> = {}): ReportSources {
  return {
    reportId: 'f'.repeat(32),
    version: '0.1.0',
    home: HOME,
    ignoreCase: false,
    choices: CHOICES,
    crash: CRASH,
    problem: undefined,
    problemLine: undefined,
    diagnostics: buildDiagnostics(FACTS),
    log: ['2026-10-07T11:00:00.000Z LOG hello /home/ann/x', '2026-10-07T11:00:01.000Z ERROR bad'],
    dump: { bytes: 4, base64: () => 'AAECAw==' },
    ...overrides
  }
}
