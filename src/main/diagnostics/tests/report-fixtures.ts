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
  schema: 1,
  base: 'process-creation',
  complete: true,
  firstRun: false,
  electron: '44.0.0',
  app: '0.1.0',
  packaged: false,
  marks: { entry: 310, launched: 335, bootStart: 480, beforeReadyDone: 495, appReady: 560, extensionsSeedStart: null, extensionsSeeded: null, afterReadyDone: 790, storesLoaded: 820, firstWindowStart: 900, firstWindowCreated: 960, chromeLoaded: 1210, chromeReadyToShow: 1230, windowShown: 1240, firstTabLoaded: 1390, afterWindowDone: 1500, webContentReady: 1510 },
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
  browser: { windows: 1, tabs: 3, privateSession: false, tunnels: { tabs: { nym: 1, socks5: 0, direct: 0, integration: 0 } }, networkService: { restarts: 2, timedOut: 1, last: 'reapplied' }, mainStalls: { over1s: 3, over5s: 1, longestMs: 6200 }, systemProxy: { source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' }, nameRelay: { state: 'relaying', provider: 'quad9', resolver: 'held', refused: { 'not-found': 2, 'no-answer': 0, 'sign-in': 0, refused: 0, unreachable: 1, inside: 0, anonymity: 0, unsure: 0, unpinned: 0 } }, nameRouter: { integration: ['orivon', 'orv'], engine: ['com'], other: 'engine', decisions: 3, table: 'fed', fronts: [{ label: 'name', content: 4, address: 1, engine: 2, refused: 1, lastRefusal: 'no-public-address' }] }, signIns: { state: 'mirroring', sessions: 2, copied: 14, removed: 1, failed: 0, suppressed: 0 }, extensions: [{ id: 'abc', name: 'Ext', version: '1.0', enabled: true }], appSockets: [{ open: 5, inFlight: 2, allowance: 64 }], metered: [{ kind: 'site', code: 'METER_0_1', group: 'spend', used: 150, budget: 200, refused: 1 }], budgetChanges: [{ kind: 'site', changes: 2 }], siteLimits: { shown: 4, kept: 1, raised: 2, settings: 1, closed: 1, notApplied: 0, wentOn: 3 }, aiAgent: { switchOn: true, inUse: 'helper', panelOpen: true, lastEnd: { by: 'stop', calls: 2, secondsAgo: 30 } }, tlsListeners: [], settings: { 'appearance.theme': 'system' }, ownServers: { ethereum: { execution: 0, beacon: 0 }, gnosis: { execution: 2, beacon: 1 } }, logReads: { ethereum: { answered: 3, split: 0, tooWide: 1, tooSlow: 0, tooLarge: 0, failed: 0 }, gnosis: { answered: 4, split: 2, tooWide: 0, tooSlow: 1, tooLarge: 1, failed: 1 } }, nameChanges: { sent: 1, seen: 2, declined: 1, 'not-manager': 1, 'no-resolver': 0, failed: 0, invalid: 0, unjudged: 1, unreachable: 0, wallet: 0, stopped: 0 }, nameJudgements: { registry: { v1: 3, v2: 2 }, entry: { own: 4, ancestor: 1 }, setter: { name: 2, node: 3 }, resolver: { direct: 4, mirrored: 1 }, records: { inherited: 1, unknown: 0 }, unjudged: { owner: 0, 'resolver-not-found': 1, 'resolver-not-judged': 0, 'resolver-not-read': 0, 'v2-refuses': 1 } }, nameLookups: { answered: 5, refusedOffchain: 2, failed: 1 }, walletSends: { lookupAnswered: 4, lookupProven: 1, lookupNoAccount: 1, lookupInvalid: 0, lookupUnavailable: 2, lookupTimeout: 1, lookupLimit: 0, lookupClosed: 3, typedTaken: 2, typedRefused: 1, begun: 3, recheckSame: 2, recheckChanged: 1, recheckUnread: 0, sendStale: 1, sendInvalid: 0, sendBusy: 1, sendUnavailable: 0, sendRefused: 0, sendClosed: 0, sendPaid: 1, sendDeclined: 1, sendNavigated: 0, sendPageGone: 1, sendFailed: 0, sendUnknown: 0, sendExpired: 0, sendChanged: 0, sendUnread: 0 }, promptApi: { sessions: 2, refused: { declined: 1, needsClick: 0 }, prompts: { answered: 3, quota: 1, budget: 1, failed: 0, aborted: 1 }, websites: { sessions: 1, refused: { declined: 1, needsClick: 0 }, prompts: { answered: 1, quota: 0, budget: 0, failed: 0, aborted: 0 } } } },
  networks: [{ id: 'light-client', status: 'Asleep', tone: 'idle', on: true }, { id: 'ipfs', status: 'Not running', tone: 'bad', on: true }, { id: 'swarm', status: 'Off', tone: 'idle', on: false }, { id: 'nym', status: 'Running', tone: 'ok', on: true }],
  integrationScores: [
    { row: 'builtin:ethfs', type: 'data-gathering', filedBy: 'builtin', outcome: 'judged', lead: 1, level: 3, at: '2026-11-05T20:00:00Z' },
    { row: 'installed', type: 'catalogue', filedBy: 'declaration', outcome: 'no-score', at: '2026-11-05T20:00:01Z' }
  ],
  integrationHosts: {
    pools: {
      background: { budgetMb: 256, usedMb: 32, hosts: [{ kind: 'component', costMb: 32, source: 'installed', state: 'live' }] },
      'on-demand': { budgetMb: 160, usedMb: 24, hosts: [{ kind: 'page', costMb: 24, source: 'installed', state: 'live' }] }
    },
    lastRefused: { pool: 'background', kind: 'page', costMb: 24, usedMb: 248, budgetMb: 256 },
    lastSlept: { pool: 'on-demand', kind: 'page', costMb: 24, usedMb: 160, budgetMb: 160, forKind: 'component', forCostMb: 32 }
  },
  models: [],
  webFetch: { answers: { allowed: 0, unreadable: 0, blocked: false, refusedAll: 0 }, reads: [], roads: {} },
  hostedRoads: { models: { 'connected-inside': 1 }, 'sign-in': {}, pinning: { inside: 2, proxy: 1 } },
  publishScan: { scans: 2, files: 14, bytes: 9000, clean: 1, blocked: 1, incomplete: 0, notScanned: { 'not-kept': 1 }, findings: { secret: 1, location: 1 }, answers: { publish: 1 } },
  publishing: { relaySet: true, reach: { portOpening: true, mapping: 'mapped' as const, reach: 'direct' as const, reason: 'none' as const, via: 'port' as const, fellBack: 'none' as const }, announces: { ok: 1, unscanned: 1 }, withdrawals: { withdrawn: 1 }, keys: { made: 1 }, names: { ok: 1 }, lists: { listed: 2 }, verdicts: { ok: 2, unscanned: 1 }, sheet: { asked: 1, publish: 1 }, keeping: { announcing: 'on', keyStorage: 'kept', nodeKeys: 'sealed', plainLeft: false, held: true, roots: 1, names: 1, republishes: { ok: 3, 'no-peer': 0, failed: 1, skipped: 0 }, record: 'ok', punch: { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 } }, delete: { unprovided: 1, 'unprovide-failed': 0, dropped: 1, 'kept-by-choice': 0, 'not-reachable': 0, failed: 0, keyed: 1, owed: 0, 'record-blocked': 0 }, pinning: { serviceSet: true, keeps: { asked: 1 }, releases: { released: 1 }, checks: { pinned: 1, pinning: 1 }, setups: { kept: 1 } } },
  swarmPublishing: { uploads: { done: 1, 'no-batch': 1 }, feedCreates: { done: 1 }, feedUpdates: { done: 2 }, verdicts: { ok: 1 }, sheet: { asked: 1, publish: 1 }, keys: { sealed: 1 }, indexes: { kept: 2 }, ownNode: { chosen: 'own', lastCheck: 'ok', checks: { ok: 1, 'not-a-node': 1 }, uploads: { done: 1 }, feedCreates: { done: 1 }, feedUpdates: { done: 2 }, readBacks: { verified: 2 }, cancelled: { 'connected-inside': 1 } } },
  swarmNode: { chainConfigured: true, key: 'kept', plainLeft: false, chainCalls: { blockNumber: { ok: 3 } }, broadcasts: { allowed: 2, refused: { 'other-contract': 1 } }, storage: { purchases: { bought: 1 }, batch: 'usable' } },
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
