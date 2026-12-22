import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DiagnosticsService } from '../../../src/main/diagnostics/diagnostics-service.js'
import { LOG_MESSAGE_LIMIT } from '../../../src/main/diagnostics/log-ring.js'
import { STARTUP_LINE_CAP_MS, startupLine } from '../../../src/main/startup/startup-marks.js'
import type { StartupRecord } from '../../../src/main/startup/startup-marks.js'
import { STARTUP_PROFILE_ENV as APP_PROFILE_ENV } from '../../../src/main/startup/startup-profile.js'
import {
  anyFailed, appVersionOf, browserPid, cpuProfileFile, formatReport, formatTable, linkTree, numericLeaves, parseArgs, parseStartupRecord, readAsarFile, readProfileLog, RECORD_WAIT_MS, seriesStats, stats, STARTUP_PROFILE_ENV
} from '../first-start-probe.mjs'

describe('parseArgs', () => {
  it('takes the executable and defaults to five runs', () => {
    expect(parseArgs(['/opt/Orivon/orivon'])).toEqual({ executable: '/opt/Orivon/orivon', runs: 5, json: undefined, label: undefined, offline: false, profile: undefined, appArgs: [] })
    expect(() => parseArgs(['orivon', '--budget'])).toThrow('--budget needs --bare')
    expect(parseArgs(['orivon', '--bare', 'electron', '--budget'])).toMatchObject({ bare: 'electron', budget: true })
  })

  it('reads the switches in any order and hands everything after -- to the app', () => {
    expect(parseArgs(['--runs', '3', 'orivon', '--json', 'out/probe.json', '--label', 'baseline v0.1.0', '--offline', '--', '--no-sandbox', '--runs', '9'])).toEqual({
      executable: 'orivon', runs: 3, json: 'out/probe.json', label: 'baseline v0.1.0', offline: true, appArgs: ['--no-sandbox', '--runs', '9']
    })
  })

  it('takes the folder CPU profiles go to', () => {
    expect(parseArgs(['orivon', '--profile', 'start-probe/profiles']).profile).toBe('start-probe/profiles')
    expect(() => parseArgs(['orivon', '--profile'])).toThrow('--profile needs a value')
  })

  it('links a seed\'s files into a profile, and a file replaced by rename there leaves the seed\'s as it was', () => {
    const root = mkdtempSync(join(tmpdir(), 'probe-seed-'))
    try {
      const seed = join(root, 'seed')
      mkdirSync(join(seed, 'apps', 'one'), { recursive: true })
      writeFileSync(join(seed, 'apps', 'one', 'pin.json'), 'pinned')
      const profile = join(root, 'profile')
      linkTree(seed, profile)
      const linked = join(profile, 'apps', 'one', 'pin.json')
      expect(statSync(linked).ino).toBe(statSync(join(seed, 'apps', 'one', 'pin.json')).ino)
      writeFileSync(`${linked}.tmp`, 'replaced')
      renameSync(`${linked}.tmp`, linked)
      expect(readFileSync(join(seed, 'apps', 'one', 'pin.json'), 'utf8')).toBe('pinned')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('takes the folder each profile is seeded from', () => {
    expect(parseArgs(['orivon', '--seed', 'seed/with-apps']).seed).toBe('seed/with-apps')
    expect(parseArgs(['orivon']).seed).toBeUndefined()
    expect(() => parseArgs(['orivon', '--seed'])).toThrow('--seed needs a value')
  })

  it('names the variable the app reads for its CPU profile', () => {
    expect(STARTUP_PROFILE_ENV).toBe(APP_PROFILE_ENV)
  })

  it('refuses a missing or second executable, an unknown switch, a missing value and runs that are not a count', () => {
    expect(() => parseArgs([])).toThrow('no executable')
    expect(() => parseArgs(['a', 'b'])).toThrow('one executable, not 2')
    expect(() => parseArgs(['a', '--fast'])).toThrow('unknown switch --fast')
    expect(() => parseArgs(['a', '--json'])).toThrow('--json needs a value')
    for (const runs of ['0', '-1', '2.5', 'many', '51']) expect(() => parseArgs(['a', '--runs', runs])).toThrow('--runs takes a whole number from 1 to 50')
  })
})

describe('parseStartupRecord', () => {
  const record = { totalMs: 2400, phases: { ready: 900, window: 1500 } }

  it('reads the app\'s own line out of its other output, with either line ending', () => {
    const output = `some log\n[orivon][startup] ${JSON.stringify(record)}\nmore log`
    expect(parseStartupRecord(output)).toEqual(record)
    expect(parseStartupRecord(output.replaceAll('\n', '\r\n'))).toEqual(record)
  })

  it('is undefined for a build that prints none, a line cut off mid-print, and a line that holds no object', () => {
    expect(parseStartupRecord('DevTools listening on ws://127.0.0.1:1/devtools/browser/x\n')).toBeUndefined()
    expect(parseStartupRecord('[orivon][startup] {"totalMs": 24')).toBeUndefined()
    expect(parseStartupRecord('[orivon][startup] [1,2]\n[orivon][startup] 7\n')).toBeUndefined()
  })

  it('skips a line that is not valid JSON and takes the first that is', () => {
    expect(parseStartupRecord('[orivon][startup] {oops}\n[orivon][startup] {"a":1}\n[orivon][startup] {"a":2}\n')).toEqual({ a: 1 })
  })

  it('does not take a line that merely quotes the tag', () => {
    expect(parseStartupRecord('see [orivon][startup] {"a":1}')).toBeUndefined()
    expect(parseStartupRecord('2026-11-20T10:00:00.000Z LOG see [orivon][startup] {"a":1}')).toBeUndefined()
  })

  it('reads the line from a log file, where it has the time and the level in front', () => {
    const log = `--- Orivon log of run abc ---\n2026-11-20T10:00:00.123Z LOG [orivon][startup] ${JSON.stringify(record)}\n2026-11-20T10:00:01.000Z WARN other\n`
    expect(parseStartupRecord(log)).toEqual(record)
  })
})

describe('the startup record of a build that prints nothing', () => {
  const folders: string[] = []
  afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })
  const profile = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'probe-profile-'))
    folders.push(root)
    return root
  }

  it('is read from the log file the app writes in its profile, written as the app writes it', () => {
    const root = profile()
    const written: StartupRecord = {
      schema: 2, base: 'process-creation', complete: true, firstRun: true, electron: '44.0.0', node: '24.0.0', app: '0.1.0', packaged: true, launch: 'installed', compiled: 'shipped',
      marks: { entry: 100 } as StartupRecord['marks'], hooks: []
    }
    const service = new DiagnosticsService({
      dir: join(root, 'diagnostics'), crashDumpsDir: join(root, 'Crashpad'), isPrivate: false, now: () => Date.parse('2026-11-20T10:00:00Z'),
      randomBytes: () => Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]), pid: 1
    })
    service.log('log', 'something else')
    service.log('log', startupLine(written, LOG_MESSAGE_LIMIT))
    service.flush()
    expect(parseStartupRecord(readProfileLog(root))).toEqual({ ...written, hooks: {}, leftOut: {} })
  })

  it('is nothing while the app has written no log, and is not found in an empty profile', () => {
    const root = profile()
    expect(readProfileLog(root)).toBe('')
    expect(readProfileLog(join(root, 'absent'))).toBe('')
    expect(parseStartupRecord(readProfileLog(root))).toBeUndefined()
  })
})

describe('numericLeaves', () => {
  it('names each number by its path and leaves out strings, arrays and nulls', () => {
    expect(numericLeaves({ totalMs: 5, phases: { ready: 2, deeper: { x: 1 } }, name: 'a', list: [1, 2], none: null, bad: Number.NaN })).toEqual({ totalMs: 5, 'phases.ready': 2, 'phases.deeper.x': 1 })
  })

  it('is empty for no record', () => {
    expect(numericLeaves(undefined)).toEqual({})
  })
})

describe('stats', () => {
  it('gives the median, minimum and maximum', () => {
    expect(stats([3000, 1000, 2000])).toEqual({ n: 3, median: 2000, min: 1000, max: 3000 })
  })

  it('takes the rounded mean of the two middle values of an even count', () => {
    expect(stats([1, 2, 4, 9]).median).toBe(3)
    expect(stats([1, 2]).median).toBe(2)
  })

  it('has nothing to say about no values', () => {
    expect(stats([])).toEqual({ n: 0, median: undefined, min: undefined, max: undefined })
  })
})

describe('seriesStats', () => {
  it('summarizes the launches that worked, the app\'s record numbers included, and skips a failed one', () => {
    const result = seriesStats([
      { shellMs: 3000, extensionMs: 4000, record: { totalMs: 2500 } },
      { shellMs: 1000, extensionMs: 2000 },
      { error: 'no rendered shell page within 300 s' },
      { shellMs: 2000, extensionMs: 6000, record: { totalMs: 1500 } }
    ])
    expect(result.shellMs).toEqual({ n: 3, median: 2000, min: 1000, max: 3000 })
    expect(result.extensionMs).toEqual({ n: 3, median: 4000, min: 2000, max: 6000 })
    expect(result['startup.totalMs']).toEqual({ n: 2, median: 2000, min: 1500, max: 2500 })
  })

  it('is empty when no launch worked', () => {
    expect(seriesStats([{ error: 'x' }])).toEqual({})
  })
})

const worked = (shellMs: number, extensionMs: number): { shellMs: number, extensionMs: number } => ({ shellMs, extensionMs })
const result = {
  date: '2026-11-20T10:00:00.000Z',
  os: { platform: 'linux', release: '6.1', arch: 'x64' },
  executable: '/opt/Orivon/orivon',
  label: 'current',
  appVersion: '0.1.0',
  runsPerSeries: 2,
  first: { runs: [worked(3000, 5000), worked(3400, 5200)], stats: seriesStats([worked(3000, 5000), worked(3400, 5200)]) },
  next: { warmup: worked(3100, 5100), runs: [worked(1800, 2500), { error: 'the app exited (1) before its shell page rendered' }], stats: seriesStats([worked(1800, 2500)]) }
}

describe('formatTable', () => {
  it('lines up a row per measure with its series named once', () => {
    expect(formatTable([{ title: 'first start', stats: result.first.stats }, { title: 'next start', stats: {} }], 2)).toBe([
      'series       measure                      n  median   min   max',
      '-----------  -------------------------  ---  ------  ----  ----',
      'first start  shell page rendered        2/2    3200  3000  3400',
      '             bundled extension running  2/2    5100  5000  5200',
      'next start   (no launch worked)         0/2       -     -     -'
    ].join('\n'))
  })
})

describe('formatReport', () => {
  it('heads the table with what was timed and names every failed launch', () => {
    const text = formatReport(result)
    expect(text.split('\n')[0]).toBe('current 0.1.0 on linux x64 (ms, 2026-11-20T10:00:00.000Z)')
    expect(text).toContain('first start  shell page rendered        2/2')
    expect(text).toContain('next start   shell page rendered        1/2')
    expect(text.split('\n').at(-1)).toBe('FAILED next start launch 2: the app exited (1) before its shell page rendered')
    expect(text).not.toContain('NOTE')
  })

  it('says when a next-start launch had to be killed, since the launch after it then starts as after a crash', () => {
    const killedOnce = { ...result, next: { ...result.next, warmup: { ...worked(3100, 5100), ended: 'killed' } } }
    expect(formatReport(killedOnce)).toContain('NOTE next start: 1 launch(es) did not quit when asked and were killed')
  })
})

describe('cpuProfileFile', () => {
  it('is a file of the folder named by the series and the launch, and none when no profile is asked for', () => {
    expect(cpuProfileFile('start-probe/profiles', 'first', 2)).toBe(join('start-probe/profiles', 'first-2.cpuprofile'))
    expect(cpuProfileFile('start-probe/profiles', 'next', 1)).toBe(join('start-probe/profiles', 'next-1.cpuprofile'))
    expect(cpuProfileFile(undefined, 'first', 1)).toBeUndefined()
  })

  it('is reported with how many profiles were written and that their times are not the series\' timing', () => {
    const profiled = {
      ...result,
      profileDir: 'start-probe/profiles',
      first: { ...result.first, runs: [{ ...worked(3000, 5000), cpuProfile: 'start-probe/profiles/first-1.cpuprofile' }, worked(3400, 5200)] }
    }
    expect(formatReport(profiled)).toContain('NOTE CPU profiles: 1 written to start-probe/profiles; a profiled start is slower')
    expect(formatReport(result)).not.toContain('CPU profiles')
  })
})

describe('anyFailed', () => {
  it('sees a failed launch or warm-up and nothing else', () => {
    expect(anyFailed(result)).toBe(true)
    expect(anyFailed({ first: { runs: [worked(1, 2)] }, next: { warmup: worked(1, 2), runs: [worked(1, 2)] } })).toBe(false)
    expect(anyFailed({ first: { runs: [] }, next: { warmup: { error: 'x' }, runs: [] } })).toBe(true)
  })
})

describe('the version of a package', () => {
  const folders: string[] = []
  afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }) })

  /** An asar archive as electron's own tool writes it: two size words, the header's JSON in a pickle, then the files. */
  const asar = (files: Record<string, string>): Buffer => {
    let offset = 0
    const tree: Record<string, { size: number, offset: string }> = {}
    for (const [name, text] of Object.entries(files)) {
      tree[name] = { size: Buffer.byteLength(text), offset: String(offset) }
      offset += Buffer.byteLength(text)
    }
    const json = Buffer.from(JSON.stringify({ files: tree }))
    const padded = (4 + json.length + 3) & ~3
    const head = Buffer.alloc(16 + padded - 4)
    head.writeUInt32LE(4, 0)
    head.writeUInt32LE(padded + 4, 4)
    head.writeUInt32LE(padded, 8)
    head.writeUInt32LE(json.length, 12)
    json.copy(head, 16)
    return Buffer.concat([head, ...Object.values(files).map((text) => Buffer.from(text))])
  }

  const packageAt = (...parts: string[]): string => {
    const root = mkdtempSync(join(tmpdir(), 'probe-asar-'))
    folders.push(root)
    mkdirSync(join(root, ...parts.slice(0, -1)), { recursive: true })
    return join(root, ...parts)
  }

  it('reads one file of an archive, and nothing from a missing archive or file', () => {
    const file = packageAt('app.asar')
    writeFileSync(file, asar({ 'package.json': '{"version":"0.1.0"}', other: 'xyz' }))
    expect(readAsarFile(file, 'package.json')?.toString()).toBe('{"version":"0.1.0"}')
    expect(readAsarFile(file, 'other')?.toString()).toBe('xyz')
    expect(readAsarFile(file, 'absent')).toBeUndefined()
    expect(readAsarFile(join(file, '..', 'gone.asar'), 'package.json')).toBeUndefined()
  })

  it('finds the version beside a Linux or Windows executable and inside a macOS app, and has none for an AppImage', () => {
    const linux = packageAt('opt', 'resources', 'app.asar')
    writeFileSync(linux, asar({ 'package.json': '{"version":"0.2.0"}' }))
    expect(appVersionOf(join(linux, '..', '..', 'orivon'))).toBe('0.2.0')
    const mac = packageAt('Orivon.app', 'Contents', 'Resources', 'app.asar')
    writeFileSync(mac, asar({ 'package.json': '{"version":"0.3.0"}' }))
    expect(appVersionOf(join(mac, '..', '..', 'MacOS', 'Orivon'))).toBe('0.3.0')
    expect(appVersionOf(join(packageAt('Orivon.AppImage'), '..', 'Orivon.AppImage'))).toBeUndefined()
  })
})

describe('browserPid', () => {
  const table = [
    { pid: 100, ppid: 1, args: 'bash /home/a/.local/lib/orivon/orivon --user-data-dir=/tmp/p' },
    { pid: 101, ppid: 100, args: '/home/a/.local/lib/orivon/Orivon.AppImage --appimage-extract-and-run' },
    { pid: 102, ppid: 101, args: '/tmp/appimage_extracted_x/orivon --user-data-dir=/tmp/p' },
    { pid: 103, ppid: 102, args: '/tmp/appimage_extracted_x/orivon --type=zygote' },
    { pid: 104, ppid: 103, args: '/tmp/appimage_extracted_x/orivon --type=renderer' },
    { pid: 199, ppid: 1, args: '/opt/Other/other' },
    { pid: 200, ppid: 199, args: '/opt/Other/other --type=gpu-process' }
  ]

  it('finds Electron behind a launcher and the AppImage runtime, and never another program\'s browser', () => {
    expect(browserPid(100, table)).toBe(102)
  })

  it('is the launched process itself when no helper of its own runs', () => {
    expect(browserPid(100, table.filter((entry) => entry.pid < 103))).toBe(100)
    expect(browserPid(300, table)).toBe(300)
  })
})

describe('the start-up record in the statistics and the table', () => {
  const run = (record: object | null): object => ({ shellMs: 1, extensionMs: 2, record })
  const schema1 = { schema: 1, marks: { entry: 100, extensionsSeeded: null }, hooks: [{ name: 'broker', phase: 'afterReady', ms: 4 }] }
  const schema2 = { schema: 2, marks: { entry: 100 }, hooks: { afterReady: { broker: 4 } }, leftOut: { afterReady: { count: 2, ms: 1 } } }

  it('gives the same rows for a build that prints schema 1 as for one that prints schema 2', () => {
    const rows = ['shellMs', 'extensionMs', 'startup.schema', 'startup.marks.entry']
    expect(Object.keys(seriesStats([run(schema1)]))).toEqual(rows)
    expect(Object.keys(seriesStats([run(schema2)]))).toEqual(rows)
  })

  it('says how many launches gave no record', () => {
    const runs = [run(schema2), run(null)]
    const result = {
      executable: 'orivon', os: { platform: 'linux', arch: 'x64' }, date: 'today', runsPerSeries: 2,
      first: { runs, stats: seriesStats(runs) }, next: { warmup: run(null), runs: [run(null), run(null)], stats: seriesStats([run(null), run(null)]) }
    }
    const report = formatReport(result)
    expect(report).toMatch(/no start-up record +1\/2/)
    expect(report).toMatch(/no start-up record +2\/2/)
  })

  it('waits longer than the app may take to print its line', () => {
    expect(RECORD_WAIT_MS).toBeGreaterThan(STARTUP_LINE_CAP_MS)
  })
})
