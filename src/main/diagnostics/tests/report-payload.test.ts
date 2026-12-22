import { afterEach, describe, expect, it } from 'vitest'
import { buildDiagnostics } from '../diagnostics-facts.js'
import { MAX_INCLUDED_TASK_BYTES } from '../../../packages/agent/integration/last-task.js'
import { agentTaskText, TASK_BEGIN, TASK_END } from '../agent-task-text.js'
import { buildPayload, cut, fitDiagnostics, isSendable, LIMITS, previewText, taskBlock, wireBody, wireVersion } from '../report-payload.js'
import { formatArgs, logLines } from '../log-ring.js'
import type { LogLevel } from '../log-ring.js'
import { forgetSecrets, noteSecret } from '../secret-scrub.js'
import { CHOICES, CRASH, FACTS, HOME, OTHER_PROBLEM, PROBLEM, sources } from './report-fixtures.js'

const TOP_LEVEL = ['schema', 'reportId', 'description', 'contact', 'version', 'crash', 'diagnostics', 'log', 'page', 'dump']

const { page: _page, ...withoutPage } = CRASH

const PINNED = `2026-10-07T10:45:00.000Z WARN [problem ${PROBLEM.id}] ipfs-node: The IPFS node did not start. (exit-1) -- spawn /home/ann/bin/ipfs`
const ABOUT = { ...CHOICES, crashId: null, problemId: PROBLEM.id }
const aboutProblem = (extra: Partial<ReturnType<typeof sources>> = {}): ReturnType<typeof sources> => sources({ choices: ABOUT, crash: undefined, problem: PROBLEM, problemLine: PINNED, ...extra })

describe('buildPayload', () => {
  it('has exactly the wire format\'s top-level keys, schema 1, in every case', () => {
    const full = buildPayload(sources())
    expect(Object.keys(full)).toEqual(TOP_LEVEL)
    expect(full.schema).toBe(1)
    const bare = buildPayload(sources({ crash: undefined, choices: { ...CHOICES, crashId: null, diagnostics: false, log: false, page: false, dump: false } }))
    expect(Object.keys(bare)).toEqual(TOP_LEVEL)
    expect(bare).toMatchObject({ crash: null, diagnostics: null, log: null, page: null, dump: null })
  })

  it('trims the description and the contact, and keeps the report id it was given', () => {
    const payload = buildPayload(sources())
    expect(payload.description).toBe('It crashed.')
    expect(payload.contact).toBe('ann@example.org')
    expect(payload.reportId).toBe('f'.repeat(32))
  })

  it('describes the crash and replaces the home directory in its message and stack', () => {
    const { crash } = buildPayload(sources())
    expect(crash).toEqual({ kind: 'renderer', at: '2026-10-07T11:00:00Z', process: 'tab', reason: 'crashed', exitCode: 133, message: 'The page died at ~/secret.html', stack: 'Error: x\n    at f (~/git/orivon/src/a.ts:1:1)' })
  })

  it('sends the crashed page\'s address and the dump only when asked, and only when the crash has them', () => {
    expect(buildPayload(sources()).page).toBe('https://example.org/path?q=1')
    expect(buildPayload(sources()).dump).toEqual({ base64: 'AAECAw==', bytes: 4 })
    expect(buildPayload(sources({ choices: { ...CHOICES, page: false, dump: false } }))).toMatchObject({ page: null, dump: null })
    expect(buildPayload(sources({ crash: withoutPage, dump: undefined }))).toMatchObject({ page: null, dump: null })
  })

  it('does not read the dump when it is not to be sent', () => {
    let read = 0
    buildPayload(sources({ choices: { ...CHOICES, dump: false }, dump: { bytes: 4, base64: () => { read += 1; return '' } } }))
    expect(read).toBe(0)
  })

  it('carries where each node stood in the diagnostics, and leaves it out with them', () => {
    expect(buildPayload(sources()).diagnostics?.networks).toEqual(FACTS.networks)
    expect(buildPayload(sources({ choices: { ...CHOICES, diagnostics: false } })).diagnostics).toBeNull()
  })

  it('redacts the home directory in the log and in every string of the diagnostics', () => {
    const payload = buildPayload(sources({ diagnostics: buildDiagnostics({ ...FACTS, system: { ...FACTS.system, cpuModel: '/home/ann/odd' } }) }))
    expect(payload.log?.[0]).toBe('2026-10-07T11:00:00.000Z LOG hello ~/x')
    expect(payload.diagnostics?.system.cpuModel).toBe('~/odd')
    expect(JSON.stringify(payload)).not.toContain(HOME)
  })

  describe('the address of a page in a log line', () => {
    const AT = new Date('2026-11-10T23:46:50.823Z')
    const logOf = (level: LogLevel, ...args: unknown[]): string[] => logLines(level, formatArgs(args), AT)

    it('is cut to its scheme and kind of site in the line Electron prints for a failed or refused load, and the error stays', () => {
      const payload = buildPayload(sources({ log: logOf('error', '(node:2722343) electron: Failed to load URL: https://bank.example/account/12345?token=abc with error: ERR_BLOCKED_BY_CLIENT') }))
      expect(payload.log).toEqual(['2026-11-10T23:46:50.823Z ERROR (node:2722343) electron: Failed to load URL: https://••••.example/•••• with error: ERR_BLOCKED_BY_CLIENT'])
      expect(previewText(payload)).not.toContain('bank')
      expect(previewText(payload)).not.toContain('token=abc')
    })

    it('is cut in the line a first visit that failed writes, which names the origin and the error', () => {
      const failure = new Error('could not read https://shop.example/.well-known/manifest.json?v=2')
      const lines = logOf('error', '[first-visit] the visit failed; the page stays an ordinary website', 'https://shop.example', failure)
      const payload = buildPayload(sources({ log: lines }))
      expect(payload.log?.[0]).toBe('2026-11-10T23:46:50.823Z ERROR [first-visit] the visit failed; the page stays an ordinary website https://••••.example Error: could not read https://••••.example/••••')
      expect(JSON.stringify(payload.log)).not.toContain('shop')
      expect(payload.log?.length).toBe(lines.length)
    })

    it('is cut in every kind of line, whoever wrote it, and the home directory still goes', () => {
      const payload = buildPayload(sources({ log: [
        '2026-11-10T23:46:51.000Z WARN [verifier] refused a service worker script the shell did not serve: https://app.example/sw.js?id=9',
        '2026-11-10T23:46:52.000Z LOG [loader] ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi/notes?x=1 opened from /home/ann/x',
        '2026-11-10T23:46:53.000Z LOG [orivon] http://exampleaddressexampleaddressexampleaddressexampl.a-found-domain-longer-than-any-kind-of-site/forum and file:///home/ann/Documents/tax.html'
      ], isFoundHost: (host) => host.endsWith('.a-found-domain-longer-than-any-kind-of-site') }))
      expect(payload.log).toEqual([
        '2026-11-10T23:46:51.000Z WARN [verifier] refused a service worker script the shell did not serve: https://••••.example/••••',
        '2026-11-10T23:46:52.000Z LOG [loader] ipfs://••••/•••• opened from ~/x',
        '2026-11-10T23:46:53.000Z LOG [orivon] http://••••.a-found-domain-longer-than-any-kind-of-site/•••• and file:///••••'
      ])
    })

    it('keeps the host a folder loaded as an integration is served at and the id of its integration, so the report matches the card and says which integration, and cuts every other site of the same lines', () => {
      const payload = buildPayload(sources({ log: [
        '2026-11-10T23:46:51.000Z WARN [integration-host] integration:https://names-site-0a1b2c3d.unpacked.invalid#names NAMES_0_3.resolve failed (denied): not a name of this table',
        '2026-11-10T23:46:52.000Z WARN [integration-host] integration:https://bank.example#names NAMES_0_3.resolve failed (denied): the same words'
      ] }))
      expect(payload.log).toEqual([
        '2026-11-10T23:46:51.000Z WARN [integration-host] integration:https://names-site-0a1b2c3d.unpacked.invalid#names NAMES_0_3.resolve failed (denied): not a name of this table',
        '2026-11-10T23:46:52.000Z WARN [integration-host] integration:https://••••.example/•••• NAMES_0_3.resolve failed (denied): the same words'
      ])
    })

    it('leaves no part of the path in a line that runs past the limit', () => {
      const long = `${'x'.repeat(LIMITS.logLine - 60)} https://bank.example/${'secret-path/'.repeat(20)}`
      const line = buildPayload(sources({ log: [long] })).log?.[0] ?? ''
      expect(line).toContain('https://••••.example/••••')
      expect(line).not.toContain('secret-path')
    })

    it('is sent whole in the two places the person chose it: the description they wrote and the crashed page they ticked', () => {
      const payload = buildPayload(sources({ choices: { ...CHOICES, description: 'It fails on https://example.org/path?q=1' } }))
      expect(payload.description).toBe('It fails on https://example.org/path?q=1')
      expect(payload.page).toBe('https://example.org/path?q=1')
    })
  })

  describe('an Ethereum server\'s key the person typed in Settings', () => {
    const KEY = 'FAKE-KEY-0123456789abcdef'
    afterEach(() => { forgetSecrets() })

    it('is in no field of the report, whatever the field is: the log, the crash, the description, the page and the diagnostics', () => {
      noteSecret(`https://mainnet.infura.io/v3/${KEY}`, 'https://mainnet.infura.io/••••')
      noteSecret(KEY)
      const payload = buildPayload(sources({
        choices: { ...CHOICES, description: `It broke on https://mainnet.infura.io/v3/${KEY}` },
        crash: { ...CRASH, message: `failed ${KEY}`, stack: `at ${KEY}`, page: `https://example.org/?k=${KEY}` },
        log: [`2026-10-07T11:00:00.000Z ERROR [verifier] https://mainnet.infura.io/v3/${KEY} answered 401`],
        diagnostics: buildDiagnostics({ ...FACTS, system: { ...FACTS.system, cpuModel: KEY } })
      }))
      expect(JSON.stringify(payload)).not.toContain(KEY)
      expect(payload.description).toBe('It broke on https://mainnet.infura.io/••••')
      expect(payload.log?.[0]).toBe('2026-10-07T11:00:00.000Z ERROR [verifier] https://••••.io/•••• answered 401')
      expect(previewText(payload)).not.toContain(KEY)
    })

    it('is scrubbed before a field is cut, so a field never ends up longer than the server takes', () => {
      noteSecret(KEY)
      const payload = buildPayload(sources({ choices: { ...CHOICES, description: `${'x'.repeat(LIMITS.description - 10)}${KEY}` } }))
      expect(payload.description.length).toBeLessThanOrEqual(LIMITS.description)
      expect(payload.description).not.toContain(KEY.slice(0, 10))
    })
  })

  it('cuts every field to the length the server takes, never sending over it', () => {
    const long = 'é'.repeat(30_000)
    const payload = buildPayload(sources({
      choices: { ...CHOICES, description: long, contact: long },
      crash: { ...CRASH, process: long, reason: long, message: long, stack: long, page: `https://x/${long}` },
      log: Array.from({ length: 1500 }, () => long),
      version: `${'1.'.repeat(40)}x y`
    }))
    expect(payload.description).toHaveLength(LIMITS.description)
    expect(payload.contact).toHaveLength(LIMITS.contact)
    expect(payload.crash?.process).toHaveLength(LIMITS.process)
    expect(payload.crash?.reason).toHaveLength(LIMITS.reason)
    expect(payload.crash?.message).toHaveLength(LIMITS.message)
    expect(payload.crash?.stack).toHaveLength(LIMITS.stack)
    expect(payload.page).toHaveLength(LIMITS.page)
    expect(payload.log).toHaveLength(LIMITS.logLines)
    expect(payload.log?.every((line) => line.length <= LIMITS.logLine)).toBe(true)
    expect(payload.version).toMatch(/^[0-9A-Za-z.+-]{1,32}$/)
  })

  it('keeps the newest log lines when there are too many', () => {
    const payload = buildPayload(sources({ log: Array.from({ length: 1200 }, (_, index) => `line ${index}`) }))
    expect(payload.log?.[0]).toBe('line 200')
    expect(payload.log?.at(-1)).toBe('line 1199')
  })

  it('gives a crash with an empty process a name, since the server needs one', () => {
    expect(buildPayload(sources({ crash: { ...CRASH, process: '' } })).crash?.process).toBe('unknown')
  })
})

describe('a report about a problem', () => {
  it('lists the problems of this run in the technical details and marks the chosen one, with its id', () => {
    const payload = buildPayload(aboutProblem())
    expect(payload.crash).toBeNull()
    expect(payload.diagnostics?.problems).toEqual([PROBLEM, OTHER_PROBLEM])
    expect(payload.diagnostics?.problem).toEqual(PROBLEM)
    expect(payload.diagnostics?.problem?.id).toBe(PROBLEM.id)
    expect(Object.keys(payload.diagnostics ?? {}).slice(-2)).toEqual(['problems', 'problem'])
  })

  it('names no problem unless the technical details are ticked, and none that was not chosen', () => {
    expect(buildPayload(aboutProblem({ choices: { ...ABOUT, diagnostics: false } })).diagnostics).toBeNull()
    const unchosen = buildPayload(sources())
    expect(unchosen.diagnostics).not.toHaveProperty('problem')
    expect(unchosen.diagnostics?.problems).toEqual([PROBLEM, OTHER_PROBLEM])
  })

  it('has the home directory out of what the problems say, as out of every string', () => {
    const noted = { ...PROBLEM, summary: 'Could not read /home/ann/files.' }
    const payload = buildPayload(aboutProblem({ problem: noted, diagnostics: buildDiagnostics({ ...FACTS, problems: [noted] }) }))
    expect(payload.diagnostics?.problem?.summary).toBe('Could not read ~/files.')
    expect(payload.diagnostics?.problems[0]?.summary).toBe('Could not read ~/files.')
    expect(JSON.stringify(payload.diagnostics)).not.toContain(HOME)
  })

  it('has a noted key out of what the problems say', () => {
    noteSecret('FAKE-KEY-0123456789abcdef')
    try {
      const noted = { ...PROBLEM, summary: 'Rejected FAKE-KEY-0123456789abcdef.' }
      const payload = buildPayload(aboutProblem({ problem: noted, diagnostics: buildDiagnostics({ ...FACTS, problems: [noted] }) }))
      expect(JSON.stringify(payload)).not.toContain('FAKE-KEY')
    } finally {
      forgetSecrets()
    }
  })

  describe('the log', () => {
    it('starts with the problem\'s own line when the lines sent no longer hold one, in place of the oldest', () => {
      const lines = Array.from({ length: 1200 }, (_, index) => `line ${index}`)
      const log = buildPayload(aboutProblem({ log: lines })).log ?? []
      expect(log).toHaveLength(LIMITS.logLines)
      expect(log[0]).toBe(PINNED.replace('/home/ann', '~'))
      expect(log[1]).toBe('line 201')
      expect(log.at(-1)).toBe('line 1199')
    })

    it('adds it to a short log as one more line', () => {
      expect(buildPayload(aboutProblem({ log: ['a', 'b'] })).log).toEqual([PINNED.replace('/home/ann', '~'), 'a', 'b'])
    })

    it('leaves the log as it is when a line of the problem is still in it', () => {
      const log = ['a', `2026-10-07T10:50:00.000Z WARN [problem ${PROBLEM.id}] ipfs-node: The IPFS node did not start.`, 'b']
      expect(buildPayload(aboutProblem({ log })).log).toEqual(log)
    })

    it('is the plain log for another problem\'s line, for a problem with no line kept, for no problem and when the log is not ticked', () => {
      const lines = ['a', `2026-10-07T10:50:00.000Z WARN [problem ${OTHER_PROBLEM.id}] update: x`]
      expect(buildPayload(aboutProblem({ log: ['a'], problemLine: undefined })).log).toEqual(['a'])
      expect(buildPayload(sources({ log: lines })).log).toEqual(lines)
      expect(buildPayload(aboutProblem({ choices: { ...ABOUT, log: false } })).log).toBeNull()
    })
  })
})

describe('wireVersion', () => {
  it('keeps what the server accepts and falls back to 0', () => {
    expect(wireVersion('0.1.0-beta+3')).toBe('0.1.0-beta+3')
    expect(wireVersion('1.0 (dev)')).toBe('1.0dev')
    expect(wireVersion('()')).toBe('0')
  })
})

describe('isSendable', () => {
  it('needs a description', () => {
    expect(isSendable(buildPayload(sources()))).toBe(true)
    expect(isSendable(buildPayload(sources({ choices: { ...CHOICES, description: '   ' } })))).toBe(false)
  })
})

describe('the diagnostics limits', () => {
  it('stays within 64 KiB and depth 8 for a realistic machine', () => {
    const diagnostics = buildPayload(sources()).diagnostics
    expect(Buffer.byteLength(JSON.stringify(diagnostics))).toBeLessThanOrEqual(LIMITS.diagnosticsBytes)
  })

  it('drops whole groups, least useful first, when the block is over its size', () => {
    const base = buildDiagnostics(FACTS)
    const big = { ...base, recentCrashes: base.recentCrashes, browser: { ...base.browser, extensions: Array.from({ length: 2000 }, (_, index) => ({ id: `e${index}`, name: 'n'.repeat(40), version: '1', enabled: true })) } }
    const fitted = fitDiagnostics(big)
    expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(LIMITS.diagnosticsBytes)
    expect(fitted.browser.extensions).toEqual([])
    expect(fitted.app).toEqual(base.app)
  })

  it('drops the start-up hooks first and keeps the marks, which are what a slow start is read from', () => {
    const base = buildDiagnostics(FACTS)
    const hooks = Array.from({ length: 3000 }, (_, index) => ({ name: `subsystem-${index}`, phase: 'afterReady' as const, ms: index }))
    const fitted = fitDiagnostics({ ...base, startup: { ...base.startup, hooks } })
    expect(fitted.startup.hooks).toEqual([])
    expect(fitted.startup.marks).toEqual(base.startup.marks)
    expect(fitted.processes).toEqual(base.processes)
    expect(fitted.recentCrashes).toEqual(base.recentCrashes)
  })

  it('drops the problems of the run last, and never the problem the report is about', () => {
    const base = buildDiagnostics(FACTS)
    const noted = Array.from({ length: 1500 }, (_, index) => ({ ...PROBLEM, id: index.toString(16).padStart(16, '0'), summary: 's'.repeat(100) }))
    const fitted = fitDiagnostics({ ...base, problems: noted, problem: PROBLEM })
    expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(LIMITS.diagnosticsBytes)
    expect(fitted.problems).toEqual([])
    expect(fitted.problem).toEqual(PROBLEM)
    expect(fitted.recentCrashes).toEqual([])
    expect(fitted.displays).toEqual([])
    const roomy = fitDiagnostics({ ...base, problems: noted.slice(0, 40), problem: PROBLEM })
    expect(roomy.problems).toHaveLength(40)
  })

  it('drops the packages\' sections first, whatever room they take, and keeps them while the block fits', () => {
    const base = buildDiagnostics(FACTS)
    const small = { example: { calls: { answered: 3, failed: 1 }, state: 'ready' } }
    expect(fitDiagnostics({ ...base, packages: small }).packages).toEqual(small)
    const group = (n: number): Record<string, number> => Object.fromEntries(Array.from({ length: n }, (_, i) => [`${'k'.repeat(29)}${String(i).padStart(2, '0')}`, 123456789]))
    const packages = Object.fromEntries(Array.from({ length: 64 }, (_, i) => [`package-${String(i).padStart(2, '0')}`, { one: group(24), two: group(20) }]))
    const fitted = fitDiagnostics({ ...base, packages })
    expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(LIMITS.diagnosticsBytes)
    expect(fitted.packages).toEqual({})
    expect(fitted.problems).toEqual(base.problems)
    expect(fitted.recentCrashes).toEqual(base.recentCrashes)
    expect(base.recentCrashes).not.toEqual([])
    expect({ ...fitted, packages: {} }).toEqual({ ...base, packages: {} })
  })

  it('drops the integrations\' facts right after the packages\' sections, when the block is over its size', () => {
    const base = buildDiagnostics(FACTS)
    const facts = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`k${String(i)}`, 'w'.repeat(48)]))
    const integrationReports = Array.from({ length: 12 }, (_, i) => ({ name: `Integration ${String(i)}`, facts }))
    expect(fitDiagnostics({ ...base, integrationReports: integrationReports.slice(0, 2) }).integrationReports).toHaveLength(2)
    const fitted = fitDiagnostics({ ...base, integrationReports })
    expect(Buffer.byteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(LIMITS.diagnosticsBytes)
    expect(fitted.integrationReports).toEqual([])
    expect(fitted.problems).toEqual(base.problems)
    expect(fitted.recentCrashes).toEqual(base.recentCrashes)
  })

  it('drops the nodes\' state after the screens and before the problems of the run: a block one byte over its size loses only the nodes\' state', () => {
    const base = buildDiagnostics(FACTS)
    const lean = { ...base, integrationReports: [], startup: { ...base.startup, hooks: [] }, recentCrashes: [], processes: [], displays: [], loads: [], integrationScores: [], gpu: { ...base.gpu, features: {} }, browser: { ...base.browser, extensions: [] } }
    const size = (diagnostics: typeof base): number => Buffer.byteLength(JSON.stringify(diagnostics))
    const make = (count: number, tail: number): typeof base => ({ ...lean, problems: [...Array.from({ length: count }, (_, index) => ({ ...PROBLEM, id: index.toString(16).padStart(16, '0'), summary: 's'.repeat(100) })), { ...PROBLEM, id: 'f'.repeat(16), summary: 's'.repeat(tail) }] })
    let count = 0
    while (size(make(count + 1, 1)) <= LIMITS.diagnosticsBytes) count += 1
    let tail = 1
    while (size(make(count, tail + 1)) <= LIMITS.diagnosticsBytes) tail += 1
    expect(fitDiagnostics(make(count, tail)).networks).toEqual(base.networks)
    const over = make(count, tail + 1)
    expect(size(over)).toBe(LIMITS.diagnosticsBytes + 1)
    const fitted = fitDiagnostics(over)
    expect(fitted.networks).toEqual([])
    expect(fitted.problems).toEqual(over.problems)
  })

  it('drops the integrations\' verdicts after the screens and before the nodes\' state: a block just over its size loses the verdicts and keeps the nodes', () => {
    const base = buildDiagnostics(FACTS)
    const lean = { ...base, integrationReports: [], startup: { ...base.startup, hooks: [] }, recentCrashes: [], processes: [], displays: [], loads: [], gpu: { ...base.gpu, features: {} }, browser: { ...base.browser, extensions: [] } }
    const scores = (count: number): typeof base['integrationScores'] => Array.from({ length: count }, (_, index) => ({ row: `builtin:row-${index}`, type: 'catalogue', filedBy: 'builtin', outcome: 'no-score', at: '2026-11-05T20:00:00Z' }))
    const size = (diagnostics: typeof base): number => Buffer.byteLength(JSON.stringify(diagnostics))
    let count = 0
    while (size({ ...lean, integrationScores: scores(count + 1) }) <= LIMITS.diagnosticsBytes) count += 1
    expect(fitDiagnostics({ ...lean, integrationScores: scores(count) }).integrationScores).toHaveLength(count)
    const fitted = fitDiagnostics({ ...lean, integrationScores: scores(count + 1) })
    expect(fitted.integrationScores).toEqual([])
    expect(fitted.networks).toEqual(base.networks)
  })

  it('drops the loads after the screens and before the integrations\' verdicts: a block just over its size loses the loads and keeps the verdicts', () => {
    const base = buildDiagnostics(FACTS)
    const lean = { ...base, integrationReports: [], startup: { ...base.startup, hooks: [] }, recentCrashes: [], processes: [], displays: [], gpu: { ...base.gpu, features: {} }, browser: { ...base.browser, extensions: [] } }
    const loads = (count: number): typeof base['loads'] => Array.from({ length: count }, () => ({ namespace: '.eth', outcome: 'loaded' as const, ms: 1200, steps: [{ stage: 'name', by: 'ENS', state: 'done', ms: 400 }, { stage: 'content', by: 'IPFS', state: 'done', ms: 800 }] }))
    const size = (diagnostics: typeof base): number => Buffer.byteLength(JSON.stringify(diagnostics))
    const problems = (count: number): typeof base['problems'] => Array.from({ length: count }, (_, index) => ({ ...PROBLEM, id: index.toString(16).padStart(16, '0'), summary: 's'.repeat(100) }))
    let count = 0
    while (size({ ...lean, problems: problems(count + 1), loads: loads(20) }) <= LIMITS.diagnosticsBytes) count += 1
    const over = { ...lean, problems: problems(count + 1), loads: loads(20) }
    const fitted = fitDiagnostics(over)
    expect(fitted.loads).toEqual([])
    expect(fitted.integrationScores).toEqual(base.integrationScores)
    expect(fitted.networks).toEqual(base.networks)
    expect(fitDiagnostics({ ...lean, problems: problems(count), loads: loads(20) }).loads).toHaveLength(20)
  })

  it('keeps the nodes\' state while the groups dropped before it are enough', () => {
    const base = buildDiagnostics(FACTS)
    const big = { ...base, browser: { ...base.browser, extensions: Array.from({ length: 2000 }, (_, index) => ({ id: `e${index}`, name: 'n'.repeat(40), version: '1', enabled: true })) } }
    expect(fitDiagnostics(big).networks).toEqual(base.networks)
  })

  it('keeps the problems while the groups dropped before them are enough', () => {
    const base = buildDiagnostics(FACTS)
    const big = { ...base, problem: PROBLEM, browser: { ...base.browser, extensions: Array.from({ length: 2000 }, (_, index) => ({ id: `e${index}`, name: 'n'.repeat(40), version: '1', enabled: true })) } }
    const fitted = fitDiagnostics(big)
    expect(fitted.problems).toEqual(base.problems)
    expect(fitted.problem).toEqual(PROBLEM)
  })

  it('keeps the WebGPU entry when it has to drop the graphics features, since the entry is what the features told', () => {
    const base = buildDiagnostics(FACTS)
    const settings = Object.fromEntries(Array.from({ length: 4000 }, (_, index) => [`setting.${index}`, 'x'.repeat(20)]))
    const fitted = fitDiagnostics({ ...base, browser: { ...base.browser, settings } })
    expect(fitted.gpu.features).toEqual({})
    expect(fitted.gpu.webgpu).toEqual(base.gpu.webgpu)
  })

  it('leaves a block that fits as it is', () => {
    const base = buildDiagnostics(FACTS)
    expect(fitDiagnostics(base)).toBe(base)
  })
})

describe('previewText and wireBody', () => {
  it('shows the dump as its size, and the wire carries its bytes', () => {
    const payload = buildPayload(sources())
    expect(previewText(payload)).toContain('<4 bytes of binary>')
    expect(previewText(payload)).not.toContain('AAECAw==')
    expect(wireBody(payload)).toContain('AAECAw==')
  })

  it('is the same report apart from the dump: parsing the preview gives the wire body with the placeholder', () => {
    const payload = buildPayload(sources())
    const preview = JSON.parse(previewText(payload)) as Record<string, unknown>
    const wire = JSON.parse(wireBody(payload)) as Record<string, unknown>
    expect({ ...wire, dump: null }).toEqual({ ...preview, dump: null })
  })
})

describe('cut', () => {
  it('leaves short text alone', () => {
    expect(cut('abc', 5)).toBe('abc')
    expect(cut('abcdef', 5)).toBe('abcde')
  })
})

describe('the AI agent\'s last task, which the person may include', () => {
  const TASK = agentTaskText({ state: 'done', message: 'Read /home/ann/notes.txt please', answer: 'It says: buy milk.', tokens: 700, steps: [{ tokens: 700, calls: [{ label: 'IPFS_0_2 get', outcome: 'ok' }] }] })
  const on = { ...CHOICES, agentTask: true }

  it('is not in the report unless the person ticked it, whatever the report was given', () => {
    const payload = buildPayload(sources({ agentTask: TASK }))
    expect(CHOICES.agentTask).toBe(false)
    expect(payload.description).toBe('It crashed.')
    expect(JSON.stringify(payload)).not.toMatch(/buy milk|notes\.txt|IPFS_0_2/)
    expect(taskBlock(sources({ agentTask: TASK }))).toBeNull()
  })

  it('is put after the person\'s words under its marks, as part of the description, when they ticked it', () => {
    const payload = buildPayload(sources({ choices: on, agentTask: TASK }))
    expect(payload.description.startsWith('It crashed.\n\n' + TASK_BEGIN)).toBe(true)
    expect(payload.description.endsWith(TASK_END)).toBe(true)
    expect(payload.description).toContain('> It says: buy milk.')
    expect(Object.keys(payload)).toEqual(TOP_LEVEL)
  })

  it('is shown by the preview, which is the report', () => {
    expect(previewText(buildPayload(sources({ choices: on, agentTask: TASK })))).toContain('It says: buy milk.')
  })

  it('adds nothing when ticked and there is no task', () => {
    expect(buildPayload(sources({ choices: on })).description).toBe('It crashed.')
  })

  it('has the home directory out of it, as out of every field', () => {
    const description = buildPayload(sources({ choices: on, agentTask: TASK })).description
    expect(description).toContain('Read ~/notes.txt please')
    expect(description).not.toContain('/home/ann')
  })

  it('has a noted key out of it', () => {
    noteSecret('0123456789abcdef0123456789abcdef')
    try {
      expect(buildPayload(sources({ choices: on, agentTask: `${TASK_BEGIN}\n> my key is 0123456789abcdef0123456789abcdef\n${TASK_END}` })).description).not.toContain('0123456789abcdef0123456789abcdef')
    } finally {
      forgetSecrets()
    }
  })

  it('leaves the person\'s words whole when they fit with it, and cuts their words, not the task, when they do not', () => {
    const words = 'w'.repeat(LIMITS.description)
    const description = buildPayload(sources({ choices: { ...on, description: words }, agentTask: TASK })).description
    expect(description.length).toBeLessThanOrEqual(LIMITS.description)
    expect(description.endsWith(taskBlock(sources({ choices: on, agentTask: TASK })) ?? 'missing')).toBe(true)
    expect(description.startsWith('w')).toBe(true)
  })

  it('never takes more than the bound of the task, and never goes over the length the server takes', () => {
    const huge = `${TASK_BEGIN}\n${'x'.repeat(50_000)}\n${TASK_END}`
    const description = buildPayload(sources({ choices: { ...on, description: 'y'.repeat(LIMITS.description) }, agentTask: huge })).description
    expect(description.length).toBeLessThanOrEqual(LIMITS.description)
    expect(MAX_INCLUDED_TASK_BYTES).toBeLessThan(LIMITS.description / 2)
  })

  it('is not enough to send: the person has to say what happened too', () => {
    const payload = buildPayload(sources({ choices: { ...on, description: '  ' }, agentTask: TASK }))
    expect(isSendable(payload)).toBe(true)
    expect(isSendable(payload, { description: '  ' })).toBe(false)
    expect(isSendable(payload, { description: 'It crashed.' })).toBe(true)
  })
})
