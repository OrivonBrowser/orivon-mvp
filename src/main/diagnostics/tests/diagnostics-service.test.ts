import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DiagnosticsService, LOG_GONE_LINE } from '../diagnostics-service.js'
import type { ServiceEnv } from '../diagnostics-service.js'
import { captureConsole, LOG_RING_LINES } from '../log-ring.js'
import { LOG_AGAIN_MS } from '../problem-notes.js'
import { forgetSecrets, noteSecret } from '../secret-scrub.js'
import { INTEGRATION_HOST_PROCESS } from '../shell-console.js'

let root: string
let clock: number
let counter: number

const env = (overrides: Partial<ServiceEnv> = {}): ServiceEnv => ({
  dir: join(root, 'diagnostics'),
  crashDumpsDir: join(root, 'Crashpad'),
  isPrivate: false,
  now: () => clock,
  randomBytes: () => { counter += 1; return Uint8Array.from([counter, 0, 0, 0, 0, 0, 0, 0]) },
  pid: 42,
  ...overrides
})

function dump (name: string, atMs: number): void {
  mkdirSync(join(root, 'Crashpad', 'pending'), { recursive: true })
  const path = join(root, 'Crashpad', 'pending', name)
  writeFileSync(path, 'dmp')
  utimesSync(path, atMs / 1000, atMs / 1000)
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'orivon-service-'))
  clock = Date.parse('2026-10-07T10:00:00Z')
  counter = 0
})
afterEach(() => { rmSync(root, { recursive: true, force: true }); forgetSecrets() })

describe('a run that ends in an orderly quit', () => {
  it('leaves nothing for the next start to find', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    first.end()
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.crashes()).toEqual([])
    expect(second.lastRunCrash()).toBeUndefined()
  })
})

describe('a run that does not', () => {
  it('is found at the next start as an unclean exit the person may report', () => {
    new DiagnosticsService(env()).begin()
    clock += 3_600_000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.crashes()).toHaveLength(1)
    expect(second.lastRunCrash()).toMatchObject({ kind: 'unclean-exit', at: '2026-10-07T10:00:00Z' })
  })

  it('is the same event as the fatal error it left, not a second record', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    first.recordFatal('uncaught exception', new Error('boom'))
    clock += 1000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.crashes().map((record) => record.kind)).toEqual(['main-error'])
    expect(second.lastRunCrash()).toMatchObject({ kind: 'main-error', reason: 'uncaught exception', message: 'boom', process: 'main' })
  })

  it('takes the time of a native dump the run left, which then belongs to the record', () => {
    new DiagnosticsService(env()).begin()
    const crashAt = clock + 600_000
    dump('a.dmp', crashAt)
    clock += 3_600_000
    const second = new DiagnosticsService(env())
    second.begin()
    const record = second.lastRunCrash()
    expect(record).toMatchObject({ kind: 'unclean-exit', at: '2026-10-07T10:10:00Z', reason: 'crashed' })
    expect(second.dumpOf(record as never)?.path.endsWith('a.dmp')).toBe(true)
  })

  it('does not take the dump of a crash the run recorded for its own: the exit has none, and starts when the run did', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    clock += 600_000
    dump('renderer.dmp', clock)
    const renderer = first.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '' })
    clock += 3_000_000
    const second = new DiagnosticsService(env())
    second.begin()
    const exit = second.lastRunCrash()
    expect(exit).toMatchObject({ kind: 'unclean-exit', reason: 'abnormal-exit', at: '2026-10-07T10:00:00Z' })
    expect(second.dumpOf(exit as never)).toBeUndefined()
    expect(second.dumpOf(renderer)?.path.endsWith('renderer.dmp')).toBe(true)
  })

  it('does not match a dump an earlier run left to a later run that ended with none of its own', () => {
    new DiagnosticsService(env()).begin()
    dump('first-run.dmp', clock + 20_000)
    clock += 30_000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.dumpOf(second.lastRunCrash() as never)?.path.endsWith('first-run.dmp')).toBe(true)
    second.markReported(second.lastRunCrash()?.id as string, 'b'.repeat(32))
    clock += 120_000
    const third = new DiagnosticsService(env())
    third.begin()
    const exit = third.lastRunCrash()
    expect(exit).toMatchObject({ reason: 'abnormal-exit', at: '2026-10-07T10:00:30Z' })
    expect(third.dumpOf(exit as never)).toBeUndefined()
  })

  it('does not offer a crash that was already reported', () => {
    new DiagnosticsService(env()).begin()
    const second = new DiagnosticsService(env())
    second.begin()
    const id = second.lastRunCrash()?.id as string
    second.markReported(id, 'a'.repeat(32))
    second.end()
    const third = new DiagnosticsService(env())
    third.begin()
    expect(third.lastRunCrash()).toBeUndefined()
  })
})

describe('an integration host page\'s crash', () => {
  const HOST = INTEGRATION_HOST_PROCESS
  const hostCrash = (service: DiagnosticsService) => service.record({ kind: 'renderer', process: HOST, reason: 'crashed', exitCode: 11, message: `The ${HOST} process ended: crashed.`, stack: '' })
  const present = (name: string): boolean => existsSync(join(root, 'Crashpad', 'pending', name))

  it('is recorded, and the dump Crashpad left is deleted at once and never offered', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    clock += 60_000
    dump('host.dmp', clock)
    const record = hostCrash(service)
    expect(present('host.dmp')).toBe(false)
    expect(service.dumpOf(record)).toBeUndefined()
    expect(service.crashes()).toMatchObject([{ kind: 'renderer', process: HOST, reason: 'crashed' }])
  })

  it('has the dump deleted when it is asked for, if it was written after the record', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    clock += 60_000
    const record = hostCrash(service)
    dump('late.dmp', clock + 4_000)
    expect(service.dumpOf(record)).toBeUndefined()
    expect(present('late.dmp')).toBe(false)
  })

  it('has the dump deleted at the next start, when nothing saw it before', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    clock += 60_000
    hostCrash(first)
    dump('missed.dmp', clock + 2_000)
    first.end()
    clock += 60_000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(present('missed.dmp')).toBe(false)
    expect(second.crashes()).toHaveLength(1)
  })

  it('never offers a host page\'s dump on another crash\'s row, even one written after that record', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    clock += 60_000
    dump('tab.dmp', clock)
    const tab = service.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '' })
    const record = hostCrash(service)
    clock += 15_000
    dump('host.dmp', clock)
    expect(service.dumpOf(tab)).toBeUndefined()
    expect(present('host.dmp')).toBe(false)
    expect(present('tab.dmp')).toBe(false)
    expect(service.dumpOf(record)).toBeUndefined()
  })

  it('does not treat another utility process\'s crash alike', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    clock += 60_000
    dump('decoder.dmp', clock)
    const record = service.record({ kind: 'child-process', process: 'Utility:Orivon decoder host', reason: 'crashed', exitCode: 11, message: '', stack: '' })
    expect(service.dumpOf(record)?.path.endsWith('decoder.dmp')).toBe(true)
    expect(present('decoder.dmp')).toBe(true)
  })
})

describe('the end of an integration host that no crash record names', () => {
  const present = (name: string): boolean => existsSync(join(root, 'Crashpad', 'pending', name))

  it('leaves the dump a forced end wrote on disk and on another crash\'s row, until the end is noted', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    clock += 60_000
    dump('forced.dmp', clock)
    const tab = service.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '' })
    expect(service.dumpOf(tab)?.path.endsWith('forced.dmp')).toBe(true)
    expect(present('forced.dmp')).toBe(true)
  })

  it('deletes the dump written about that moment, and one a little late, and never offers either', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    clock += 60_000
    dump('forced.dmp', clock)
    service.noteHostEnd()
    expect(present('forced.dmp')).toBe(false)
    dump('late.dmp', clock + 3_000)
    const tab = service.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '' })
    expect(present('late.dmp')).toBe(false)
    expect(service.dumpOf(tab)).toBeUndefined()
    expect(service.crashes()).toMatchObject([{ process: 'tab' }])
  })

  it('never attaches to the run\'s end a dump written late about a host that ended with no record: the next start deletes it by the end noted on disk', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    clock += 60_000
    first.noteHostEnd()
    // Written after the last sweep, so only the next start can find it; the run ends here with no orderly quit.
    dump('late-host.dmp', clock + 3_000)
    clock += 120_000
    const second = new DiagnosticsService(env())
    second.begin()
    const exit = second.lastRunCrash()
    expect(exit).toMatchObject({ kind: 'unclean-exit' })
    expect(second.dumpOf(exit as never)).toBeUndefined()
    expect(present('late-host.dmp')).toBe(false)
  })

  it('still attaches a dump written about another moment to the run\'s end, when a host ended earlier in that run', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    clock += 60_000
    first.noteHostEnd()
    clock += 600_000
    dump('own.dmp', clock)
    clock += 60_000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.dumpOf(second.lastRunCrash() as never)?.path.endsWith('own.dmp')).toBe(true)
  })

  it('leaves no host end on disk after an orderly quit, and none to write once the run has quit', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    service.noteHostEnd()
    service.end()
    service.noteHostEnd()
    expect(existsSync(join(root, 'diagnostics', 'running.json'))).toBe(false)
  })

  it('writes no record of its own, and leaves a dump written long before or after alone', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    clock += 600_000
    dump('before.dmp', clock - 300_000)
    service.noteHostEnd()
    dump('after.dmp', clock + 300_000)
    service.dumpOf(service.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '' }))
    expect([present('before.dmp'), present('after.dmp')]).toEqual([true, true])
    expect(service.crashes().map((each) => each.process)).toEqual(['tab'])
  })
})

describe('a run the window system ended', () => {
  const STALLS = { over1s: 2, over5s: 1, longestMs: 5400 }

  it('is found at the next start as a display-lost record that the person may report, with the stalls in its words', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    first.windowSystemEnded(STALLS)
    clock += 60_000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.crashes()).toHaveLength(1)
    const record = second.lastRunCrash()
    expect(record).toMatchObject({ kind: 'unclean-exit', reason: 'display-lost', process: 'main', at: '2026-10-07T10:00:00Z' })
    expect(record?.message).toContain('display server ended its connection')
    expect(record?.message).toContain('stalled 2 times for 1 s or more, the longest for 5.4 s')
  })

  it('writes the marker and the log line before it returns, and says so once however often it is told', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    service.windowSystemEnded(STALLS)
    service.windowSystemEnded(STALLS)
    const marker = JSON.parse(readFileSync(join(root, 'diagnostics', 'running.json'), 'utf8')) as Record<string, unknown>
    expect(marker).toMatchObject({ sessionId: service.sessionId, pid: 42, endedBy: 'window-system', stalls: STALLS })
    const lines = readFileSync(join(root, 'diagnostics', 'logs', 'current.log'), 'utf8').split('\n').filter((line) => line.includes('ended without a close'))
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('WARN')
    expect(lines[0]).toContain('the display connection ended')
  })

  it('does nothing in a run that recorded a fatal error, which already has its own record', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    first.recordFatal('uncaught exception', new Error('boom'))
    first.windowSystemEnded(STALLS)
    expect(JSON.parse(readFileSync(join(root, 'diagnostics', 'running.json'), 'utf8'))).not.toHaveProperty('endedBy')
    clock += 1000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.crashes().map((record) => record.kind)).toEqual(['main-error'])
  })

  it('does nothing once the run has quit in order, so a closing window does not bring the marker back', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    service.end()
    service.windowSystemEnded(STALLS)
    expect(existsSync(join(root, 'diagnostics', 'running.json'))).toBe(false)
  })

  it('does nothing before the run began', () => {
    new DiagnosticsService(env()).windowSystemEnded(STALLS)
    expect(existsSync(join(root, 'diagnostics', 'running.json'))).toBe(false)
  })

  it('leaves a native dump the last word on what happened', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    first.windowSystemEnded(STALLS)
    dump('a.dmp', clock + 10_000)
    clock += 600_000
    const second = new DiagnosticsService(env())
    second.begin()
    expect(second.lastRunCrash()).toMatchObject({ kind: 'unclean-exit', reason: 'crashed' })
  })
})

describe('records', () => {
  it('writes a fatal record to disk before returning, so the process can exit after it', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    service.recordFatal('unhandled promise rejection', 'plain text')
    const onDisk = JSON.parse(readFileSync(join(root, 'diagnostics', 'crashes.json'), 'utf8')) as Array<{ kind: string, reason: string }>
    expect(onDisk).toHaveLength(1)
    expect(onDisk[0]).toMatchObject({ kind: 'main-error', reason: 'unhandled promise rejection' })
  })

  it('keeps only the first fatal error of a run: what throws while the process exits is its fallout', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    const first = service.recordFatal('uncaught exception', new Error('the cause'))
    expect(service.recordFatal('uncaught exception', new Error('Object has been destroyed'))).toBe(first)
    expect(service.crashes().map((record) => record.message)).toEqual(['the cause'])
  })

  it('finds a page\'s crash by its web contents in this run only', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    const record = service.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '', page: 'https://x.org/', webContentsId: 7 })
    expect(service.crashOfPage(7)?.id).toBe(record.id)
    expect(service.crashOfPage(8)).toBeUndefined()
  })

  it('keeps the crashed page\'s address, except in a private session', () => {
    const open = new DiagnosticsService(env())
    open.begin()
    expect(open.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '', page: 'https://x.org/' }).page).toBe('https://x.org/')
    const priv = new DiagnosticsService(env({ dir: join(root, 'private'), isPrivate: true }))
    priv.begin()
    const record = priv.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '', page: 'https://x.org/' })
    expect(record).not.toHaveProperty('page')
    expect(readFileSync(join(root, 'private', 'crashes.json'), 'utf8')).not.toContain('x.org')
  })

  it('cuts a record\'s text to the report limits', () => {
    const service = new DiagnosticsService(env())
    service.begin()
    const record = service.record({ kind: 'main-error', process: '', reason: 'r'.repeat(500), exitCode: null, message: 'm'.repeat(9000), stack: 's'.repeat(90_000) })
    expect(record.process).toBe('unknown')
    expect(record.reason).toHaveLength(64)
    expect(record.message).toHaveLength(2000)
    expect(record.stack).toHaveLength(20_000)
  })
})

describe('the log of a report', () => {
  it('is the previous run\'s own file for a crash of that run, and this run\'s ring for anything else', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    first.log('error', 'died here')
    const fatal = first.recordFatal('uncaught exception', new Error('boom'))
    const second = new DiagnosticsService(env())
    second.begin()
    second.log('log', 'this run')
    expect(second.logLines(fatal).some((line) => line.includes('died here'))).toBe(true)
    expect(second.logLines(fatal).some((line) => line.includes('this run'))).toBe(false)
    expect(second.logLines().some((line) => line.includes('this run'))).toBe(true)
    expect(second.logLines(second.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '' })).some((line) => line.includes('this run'))).toBe(true)
  })
})

describe('the log of an older crash', () => {
  const crashIn = (service: DiagnosticsService) => service.record({ kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: '', stack: '' })

  it('is the previous run\'s file after an orderly quit too, since the file says which run wrote it', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    first.log('error', 'first run line')
    const crash = crashIn(first)
    first.end()
    const second = new DiagnosticsService(env())
    second.begin()
    second.log('log', 'second run line')
    const lines = second.logLines(crash)
    expect(lines[0]).toContain(first.sessionId)
    expect(lines.some((line) => line.includes('first run line'))).toBe(true)
    expect(lines.some((line) => line.includes('second run line'))).toBe(false)
  })

  it('is one line saying it is gone when the run is older than the previous one, and never another run\'s', () => {
    const first = new DiagnosticsService(env())
    first.begin()
    const crash = crashIn(first)
    first.end()
    const second = new DiagnosticsService(env())
    second.begin()
    second.log('log', 'second run line')
    second.end()
    const third = new DiagnosticsService(env())
    third.begin()
    expect(third.logLines(crash)).toEqual([LOG_GONE_LINE])
    expect(third.logSourceOf(crash)).toBe('none')
  })

  it('says which run the current log is in its file, and keeps that out of the ring', () => {
    const service = new DiagnosticsService(env())
    service.log('log', 'hello')
    service.end()
    expect(readFileSync(join(root, 'diagnostics', 'logs', 'current.log'), 'utf8').split('\n')[0]).toContain(service.sessionId)
    expect(service.logLines().some((line) => line.includes(service.sessionId))).toBe(false)
  })
})

describe('the log', () => {
  it('opens the file with the run\'s facts when it has them, and the previous log is still found by its run', () => {
    const run = { version: '0.4.2', commit: 'abc', channel: 'source', platform: 'linux', arch: 'x64', osRelease: '6.8.0', electron: '44.7.0', chromium: '142', packaged: false, isPrivate: false, switches: ['ORIVON_PROFILE'] }
    const first = new DiagnosticsService(env({ run }))
    first.log('log', 'one')
    first.end()
    const header = readFileSync(join(root, 'diagnostics', 'logs', 'current.log'), 'utf8').split('\n')[0]
    expect(header).toContain(`run ${first.sessionId} ---`)
    expect(header).toContain('orivon 0.4.2 (build abc)')
    expect(header).toContain('ORIVON_ switches ORIVON_PROFILE')

    const second = new DiagnosticsService(env({ run }))
    second.begin()
    expect(second.logSourceOf({ sessionId: first.sessionId } as never)).toBe('previous')
  })

  it('keeps lines in the ring and writes them to current.log on a flush', () => {
    const service = new DiagnosticsService(env())
    service.log('error', 'something broke')
    service.end()
    expect(service.logLines()[0]).toContain('ERROR something broke')
    expect(readFileSync(join(root, 'diagnostics', 'logs', 'current.log'), 'utf8')).toContain('ERROR something broke')
  })
})

describe('a key in an Ethereum server\'s address the person typed in Settings', () => {
  const KEY = 'FAKE-KEY-0123456789abcdef'

  it('is in neither the ring nor current.log, which a report includes', () => {
    noteSecret(KEY)
    const service = new DiagnosticsService(env())
    service.log('error', `[verifier] light client failed: https://mainnet.infura.io/v3/${KEY} answered 401`)
    service.end()
    expect(service.logLines()[0]).toContain('/v3/•••• answered 401')
    expect(readFileSync(join(root, 'diagnostics', 'logs', 'current.log'), 'utf8')).not.toContain(KEY)
    expect(service.logLines().join('\n')).not.toContain(KEY)
  })

  it('is not kept in a crash record either', () => {
    noteSecret(KEY)
    const service = new DiagnosticsService(env())
    const record = service.record({ kind: 'main-error', process: 'main', reason: 'crashed', exitCode: null, message: `failed ${KEY}`, stack: `at ${KEY}`, page: `https://x/?k=${KEY}` })
    expect(JSON.stringify(record)).not.toContain(KEY)
    expect(readFileSync(join(root, 'diagnostics', 'crashes.json'), 'utf8')).not.toContain(KEY)
  })
})

describe('a problem noted', () => {
  const KEY = 'FAKE-KEY-0123456789abcdef'
  let warned: string[]

  beforeEach(() => {
    warned = []
    vi.spyOn(console, 'warn').mockImplementation((text: unknown) => { warned.push(String(text)) })
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('is kept as a note and written as one console line naming it', () => {
    const service = new DiagnosticsService(env())
    const note = service.noteProblem({ area: 'ipfs-node', summary: 'The IPFS node did not start.', code: 'exit-1' })
    expect(note).toMatchObject({ area: 'ipfs-node', summary: 'The IPFS node did not start.', code: 'exit-1', count: 1, at: '2026-10-07T10:00:00Z' })
    expect(service.problems()).toEqual([note])
    expect(warned).toEqual([`[problem ${note?.id}] ipfs-node: The IPFS node did not start. (exit-1)`])
  })

  it('puts the detail in the line, a stack cut to its first frames, and never in the note', () => {
    const service = new DiagnosticsService(env())
    const stack = ['Error: spawn ENOENT', ...Array.from({ length: 8 }, (_, index) => `    at frame${index} (/x/y.js:${index}:1)`)].join('\n')
    const note = service.noteProblem({ area: 'ipfs-node', summary: 'The IPFS node did not start.', detail: stack })
    expect(warned).toHaveLength(1)
    expect(warned[0]).not.toContain('\n')
    expect(warned[0]).toContain(' -- Error: spawn ENOENT | at frame0 (/x/y.js:0:1)')
    expect(warned[0]).toContain('at frame4')
    expect(warned[0]).not.toContain('at frame5')
    expect(JSON.stringify(note)).not.toContain('ENOENT')
    expect(JSON.stringify(service.problems())).not.toContain('frame0')
  })

  it('reaches the ring and current.log as that one line, through the console wrapper', () => {
    const service = new DiagnosticsService(env())
    const restore = captureConsole(console, (level, text) => { service.log(level, text) })
    const note = service.noteProblem({ area: 'update', summary: 'The update could not be checked.' })
    restore()
    service.end()
    const lines = service.logLines().filter((line) => line.includes('[problem'))
    expect(lines).toEqual([`2026-10-07T10:00:00.000Z WARN [problem ${note?.id}] update: The update could not be checked.`])
    expect(readFileSync(join(root, 'diagnostics', 'logs', 'current.log'), 'utf8')).toContain(lines[0])
  })

  it('has a key the person typed in Settings scrubbed from the note and the line, detail included', () => {
    noteSecret(KEY)
    const service = new DiagnosticsService(env())
    const note = service.noteProblem({ area: 'light-client', summary: `Could not reach https://mainnet.infura.io/v3/${KEY}`, code: KEY, detail: `answered 401 for ${KEY}` })
    expect(JSON.stringify(note)).not.toContain(KEY)
    expect(JSON.stringify(service.problems())).not.toContain(KEY)
    expect(warned.join('\n')).not.toContain(KEY)
    expect(warned[0]).toContain('answered 401 for ••••')
  })

  it('writes a repeat again only once a minute has passed since the last line, and keeps the note\'s id', () => {
    const service = new DiagnosticsService(env())
    const first = service.noteProblem({ area: 'load', summary: 'The page did not load.' })
    clock += 30_000
    const second = service.noteProblem({ area: 'load', summary: 'The page did not load.' })
    expect(warned).toHaveLength(1)
    clock += LOG_AGAIN_MS - 30_000 - 1
    service.noteProblem({ area: 'load', summary: 'The page did not load.' })
    expect(warned).toHaveLength(1)
    clock += 1
    const fourth = service.noteProblem({ area: 'load', summary: 'The page did not load.' })
    expect(warned).toHaveLength(2)
    expect(new Set([first?.id, second?.id, fourth?.id]).size).toBe(1)
    expect(service.problems()).toEqual([{ ...first, lastAt: '2026-10-07T10:01:00Z', count: 4 }])
  })

  it('refuses an area that is not a tag, with no note and no line', () => {
    const service = new DiagnosticsService(env())
    expect(service.noteProblem({ area: 'The IPFS node', summary: 'It did not start.' })).toBeUndefined()
    expect(service.problems()).toEqual([])
    expect(warned).toEqual([])
  })

  it('keeps the line most recently written for a note, for a report to start its log with after the ring has lost it', () => {
    const service = new DiagnosticsService(env())
    const note = service.noteProblem({ area: 'load', summary: 'The page did not load.', detail: 'first' })
    expect(service.problemLineOf(note?.id as string)).toBe(`2026-10-07T10:00:00.000Z WARN [problem ${note?.id}] load: The page did not load. -- first`)
    clock += LOG_AGAIN_MS
    service.noteProblem({ area: 'load', summary: 'The page did not load.', detail: 'second' })
    expect(service.problemLineOf(note?.id as string)).toContain('-- second')
    for (let index = 0; index < LOG_RING_LINES; index += 1) service.log('log', `line ${index}`)
    expect(service.logLines().some((line) => line.includes('[problem'))).toBe(false)
    expect(service.problemLineOf(note?.id as string)).toContain('[problem')
  })

  it('is kept in memory for this run: a new run starts with none', () => {
    const first = new DiagnosticsService(env())
    first.noteProblem({ area: 'load', summary: 'The page did not load.' })
    first.end()
    expect(new DiagnosticsService(env()).problems()).toEqual([])
  })
})

describe('the page address a crash record keeps', () => {
  const crash = { kind: 'renderer', process: 'tab', reason: 'crashed', exitCode: 1, message: 'm', stack: '', page: 'https://site.example/path?q=1' } as const

  it('is whole while History is on and the site alone while it is off', () => {
    const service = new DiagnosticsService(env())
    expect(service.record(crash).page).toBe('https://site.example/path?q=1')
    service.followHistory(() => false)
    expect(service.record(crash).page).toBe('https://site.example')
  })

  it('is taken out of the records of the time that is cleared', () => {
    const service = new DiagnosticsService(env())
    const old = service.record(crash)
    clock += 3_600_000
    const recent = service.record(crash)
    service.forgetPages(clock)
    expect(service.crash(old.id)?.page).toBeDefined()
    expect(service.crash(recent.id)?.page).toBeUndefined()
    expect(new DiagnosticsService(env()).crash(recent.id)?.page).toBeUndefined()
  })
})

describe('the address of a page that failed to load', () => {
  const written = (service: DiagnosticsService): string => {
    service.flush()
    return readFileSync(join(root, 'diagnostics', 'logs', 'current.log'), 'utf8')
  }
  const failure = [
    'electron: Failed to load URL: https://site.example:8443/search?q=words#part with error: ERR_NAME_NOT_RESOLVED',
    '[shell] navigate from browser failed: Error: ERR_ABORTED (-3) loading \'ipfs://bafyexample/private/notes.html\' {',
    "  url: 'https://site.example:8443/search?q=words'",
    '}'
  ].join('\n')

  it('is written as its site only, in the file and in the ring', () => {
    const service = new DiagnosticsService(env())
    service.log('error', failure)
    for (const text of [written(service), service.logLines().join('\n')]) {
      expect(text).toContain('Failed to load URL: https://site.example:8443 with error: ERR_NAME_NOT_RESOLVED')
      expect(text).toContain("loading 'ipfs://bafyexample'")
      expect(text).toContain("url: 'https://site.example:8443'")
      expect(text).not.toMatch(/words|notes|private\//)
    }
  })

  it('is named by no site in a private session', () => {
    const service = new DiagnosticsService(env({ isPrivate: true }))
    service.log('error', failure)
    expect(written(service)).toContain('Failed to load URL: (private window) with error: ERR_NAME_NOT_RESOLVED')
    expect(written(service)).not.toMatch(/site\.example|bafyexample/)
  })

  it('is cut whole when its path holds an apostrophe', () => {
    const service = new DiagnosticsService(env())
    service.log('error', [
      "electron: Failed to load URL: https://site.example/wiki/Ann's_page?q=words with error: ERR_FAILED",
      "Error: ERR_FAILED (-2) loading 'https://site.example/wiki/Ann's_page' {",
      "  url: 'https://site.example/wiki/Ann's_page',"
    ].join('\n'))
    expect(written(service)).toContain('Failed to load URL: https://site.example with error: ERR_FAILED')
    expect(written(service)).toContain("loading 'https://site.example' {")
    expect(written(service)).toContain("url: 'https://site.example',")
    expect(written(service)).not.toMatch(/s_page|words/)
  })

  it('is written as its site only in the line kept of a noted problem', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const service = new DiagnosticsService(env())
    const note = service.noteProblem({ area: 'load', summary: 'The page did not load.', detail: "loading 'https://site.example/private/notes.html'" })
    vi.restoreAllMocks()
    expect(service.problemLineOf(note?.id as string)).toContain("loading 'https://site.example'")
  })

  it('hides a path that holds one, and ends a host at it', () => {
    const service = new DiagnosticsService(env())
    service.log('error', "electron: Failed to load URL: https://site.example/wiki/Alzheimer's_disease with error: ERR_FAILED\n  url: 'https://site.example/it's/private'")
    expect(written(service)).not.toMatch(/Alzheimer|disease|private/)
    expect(written(service)).toContain('Failed to load URL: https://site.example with error')
    expect(written(service)).toContain("url: 'https://site.example'")
  })

  it('leaves the addresses of other lines whole', () => {
    const service = new DiagnosticsService(env())
    service.log('warn', '[verifier] https://gateway.example/ipfs/bafy answered 502')
    expect(written(service)).toContain('https://gateway.example/ipfs/bafy answered 502')
  })
})
