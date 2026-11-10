import { describe, expect, it } from 'vitest'
import { appSocketReadings, buildDiagnostics, channelOf, REPORTED_APPS, REPORTED_SETTINGS, reportedSettings, siteAnswerCounts } from '../diagnostics-facts.js'
import type { DiagnosticsFacts } from '../diagnostics-facts.js'
import type { CrashRecord } from '../crash-records.js'
import { CRASH, FACTS } from './report-fixtures.js'

describe('buildDiagnostics', () => {
  const diagnostics = buildDiagnostics(FACTS)

  it('has the groups the notice describes, in order, and nothing else', () => {
    expect(Object.keys(diagnostics)).toEqual(['app', 'system', 'gpu', 'displays', 'processes', 'browser', 'networks', 'integrationScores', 'loads', 'recentCrashes', 'problems'])
    expect(Object.keys(diagnostics.app)).toEqual(['commit', 'channel', 'electron', 'chromium', 'node', 'v8', 'packaged', 'uptimeSec'])
    expect(Object.keys(diagnostics.system)).toEqual(['platform', 'release', 'arch', 'cpus', 'cpuModel', 'memoryMb', 'freeMemoryMb', 'locale', 'session', 'desktop', 'ozone'])
    expect(Object.keys(diagnostics.browser)).toEqual(['windows', 'tabs', 'privateSession', 'tunnels', 'networkService', 'systemProxy', 'extensions', 'appSockets', 'settings'])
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

  it('states each load that ended as the kind of name, how it went and how long each step took, and nothing the load named or said', () => {
    expect(diagnostics.loads).toEqual(FACTS.loads)
    expect(Object.keys(diagnostics.loads[0] ?? {})).toEqual(['namespace', 'outcome', 'ms', 'steps'])
    expect(Object.keys(diagnostics.loads[0]?.steps[0] ?? {})).toEqual(['stage', 'by', 'state', 'ms'])
  })

  it('copies only those fields of a load, so a reader that knows more cannot put a name, a page or a line a step said in a report', () => {
    const wider = { namespace: '.eth', outcome: 'loaded' as const, ms: 10, host: 'vitalik.eth', partition: 'https://vitalik.eth', steps: [{ stage: 'name', by: 'ENS', state: 'done', ms: 10, label: 'Finding where vitalik.eth points', detail: 'Found 2 records' }] }
    expect(buildDiagnostics({ ...FACTS, loads: [wider] }).loads).toEqual([{ namespace: '.eth', outcome: 'loaded', ms: 10, steps: [{ stage: 'name', by: 'ENS', state: 'done', ms: 10 }] }])
  })

  it('copies only those four fields of a reading, so a reader that knows more cannot put it in a report', () => {
    const wider = { id: 'ipfs', status: 'Not running', tone: 'bad', on: true, note: 'it stopped at http://127.0.0.1:5001', reason: 'exit 1' }
    expect(buildDiagnostics({ ...FACTS, networks: [wider] }).networks).toEqual([{ id: 'ipfs', status: 'Not running', tone: 'bad', on: true }])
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

  it('states whether the system\'s proxy is copied and why not, as four fixed words and nothing else', () => {
    expect(diagnostics.browser.systemProxy).toEqual({ source: 'gnome', mode: 'manual', state: 'mirrored', reason: 'copied' })
    expect(Object.keys(diagnostics.browser.systemProxy)).toEqual(['source', 'mode', 'state', 'reason'])
    const left = buildDiagnostics({ ...FACTS, browser: { ...FACTS.browser, systemProxy: { source: 'gnome', mode: 'script', state: 'system', reason: 'unfetched' } } })
    expect(left.browser.systemProxy).toEqual({ source: 'gnome', mode: 'script', state: 'system', reason: 'unfetched' })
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

describe('channelOf', () => {
  const base = { development: false, packaged: true, platform: 'linux', appImage: false }
  it('names how this copy runs', () => {
    expect(channelOf({ ...base, development: true })).toBe('development')
    expect(channelOf({ ...base, packaged: false })).toBe('source')
    expect(channelOf({ ...base, appImage: true })).toBe('appimage')
    expect(channelOf(base)).toBe('linux-package')
    expect(channelOf({ ...base, platform: 'win32' })).toBe('windows')
    expect(channelOf({ ...base, platform: 'darwin' })).toBe('macos')
  })
})

describe('reportedSettings', () => {
  it('lists the allowlist, and every web3 switch or choice, and no setting that is an address or text', () => {
    for (const key of ['appearance.theme', 'privacy.secureDns', 'web3.lightClient', 'web3.ethServers', 'web3.ethGatewayRedirect', 'updates.check', 'developer.tools', 'consent.softenForLevel4', 'network.route.kind', 'network.nym.enabled', 'network.tunnel.everywhere']) expect(REPORTED_SETTINGS).toContain(key)
    for (const key of ['web3.scoreProvider', 'web3.ethRpcs', 'web3.ethBeacon', 'home.url', 'startup.pages', 'downloads.folder', 'performance.keepAwake']) expect(REPORTED_SETTINGS).not.toContain(key)
  })

  it('states how the new tab picture is chosen and how bright it is drawn, a number only for a setting that is one', () => {
    const values = reportedSettings((key) => key === 'appearance.newTabBrightness' ? 60 : key === 'appearance.newTabBackground' ? 'custom' : 'x')
    expect(values['appearance.newTabBrightness']).toBe(60)
    expect(values['appearance.newTabBackground']).toBe('custom')
    expect(reportedSettings(() => 60)).not.toHaveProperty('appearance.theme')
  })

  it('reads values only, and skips anything that is not a string or a flag', () => {
    const values = reportedSettings((key) => key === 'privacy.secureDns' ? 'quad9' : key === 'appearance.theme' ? 3 : true)
    expect(values['privacy.secureDns']).toBe('quad9')
    expect(values).not.toHaveProperty('appearance.theme')
    expect(values['web3.lightClient']).toBe(true)
  })
})
