import { buildDiagnostics } from '../diagnostics-facts.js'
import type { DiagnosticsFacts } from '../diagnostics-facts.js'
import type { CrashRecord } from '../crash-records.js'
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
  browser: { windows: 1, tabs: 3, privateSession: false, tunnels: { tabs: { nym: 1, socks5: 0, direct: 0 } }, networkService: { restarts: 2, timedOut: 1, last: 'reapplied' }, mainStalls: { over1s: 3, over5s: 1, longestMs: 6200 }, systemProxy: { source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' }, nameRelay: { state: 'relaying', provider: 'quad9', resolver: 'held', refused: { 'not-found': 2, 'no-answer': 0, 'sign-in': 0, refused: 0, unreachable: 1, inside: 0, anonymity: 0, unsure: 0, unpinned: 0 } }, signIns: { state: 'mirroring', sessions: 2, copied: 14, removed: 1, failed: 0, suppressed: 0 }, extensions: [{ id: 'abc', name: 'Ext', version: '1.0', enabled: true }], appSockets: [{ open: 5, inFlight: 2, allowance: 64 }], tlsListeners: [], bareWorkers: { state: 'running', workers: [{ kind: 'listed', key: 'k51qzi5uqu5dexample', entry: 'workers/main.js', pid: 4242, startedAt: '2026-12-21T10:00:00.000Z' }], runtime: { state: 'ok', version: '1.40.2', detail: '' }, allowList: { state: 'fresh', readAt: '2026-12-21T09:00:00.000Z', keys: 3, lastError: null }, handles: { held: 1, exitedAwaitingPage: 0 }, consent: { off: [], offError: null, sessionGrants: 0, asking: 0 }, refusals: [{ at: '2026-12-21T09:30:00.000Z', kind: 'loopback', gate: 'consent', code: 'denied' }] }, settings: { 'appearance.theme': 'system' } },
  ethNames: {
    lightClient: { state: 'failed', failure: 'clock-behind', failedStarts: 2, msToFirstSync: undefined },
    checkpoint: { source: 'release', ageSeconds: 90_000, problem: undefined, fetchProblem: undefined },
    clockLeadMs: 31_400,
    ownServers: { execution: false, consensus: false },
    servers: [{ role: 'execution', place: 2, answered: 3, refused: 0, silent: 1, nameNotFound: 0, unreachable: 0 }],
    ipfsNode: { source: 'node', state: 'ready', peers: 12 },
    pageLoads: { opened: 1, failedAtName: 2, failedAtContent: 0, last: { at: 'name', code: 'not-synced', ms: 20_004 } }
  },
  secureDns: { setting: 'quad9Fallback', answering: 'quad9' },
  crashes: [CRASH],
  startup: STARTUP
}

export const CHOICES: ReportChoices = { crashId: CRASH.id, description: '  It crashed.  ', contact: ' ann@example.org ', diagnostics: true, log: true, page: true, dump: true }

export function sources (overrides: Partial<ReportSources> = {}): ReportSources {
  return {
    reportId: 'f'.repeat(32),
    version: '0.1.0',
    home: HOME,
    ignoreCase: false,
    choices: CHOICES,
    crash: CRASH,
    diagnostics: buildDiagnostics(FACTS),
    log: ['2026-10-07T11:00:00.000Z LOG hello /home/ann/x', '2026-10-07T11:00:01.000Z ERROR bad'],
    dump: { bytes: 4, base64: () => 'AAECAw==' },
    ...overrides
  }
}
