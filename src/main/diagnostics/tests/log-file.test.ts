import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { LOG_FILE_LIMIT, LOG_FLUSH_MS, LogFile, logHeader, readLogTail, sessionOfLog, TRUNCATED_LINE } from '../log-file.js'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-log-'))
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

describe('LogFile', () => {
  it('writes buffered lines within the flush delay, and not before', () => {
    const file = new LogFile(join(dir, 'logs'))
    file.append(['one', 'two'])
    expect(() => readFileSync(join(dir, 'logs', 'current.log'), 'utf8')).toThrow()
    vi.advanceTimersByTime(LOG_FLUSH_MS)
    expect(readFileSync(join(dir, 'logs', 'current.log'), 'utf8')).toBe('one\ntwo\n')
  })

  it('writes at once on a synchronous flush', () => {
    const file = new LogFile(join(dir, 'logs'))
    file.append(['fatal'])
    file.flush()
    expect(readFileSync(join(dir, 'logs', 'current.log'), 'utf8')).toBe('fatal\n')
  })

  it('moves the last run\'s file to previous.log', () => {
    const logs = join(dir, 'logs')
    new LogFile(logs).append(['old'])
    writeFileSync(join(logs, 'current.log'), 'old\n')
    const file = new LogFile(logs)
    file.append(['new'])
    file.flush()
    expect(readFileSync(join(logs, 'previous.log'), 'utf8')).toBe('old\n')
    expect(readFileSync(join(logs, 'current.log'), 'utf8')).toBe('new\n')
  })

  it('stops growing at the limit with one line saying so', () => {
    const file = new LogFile(join(dir, 'logs'))
    const chunk = 'x'.repeat(1000)
    for (let index = 0; index < 2200; index += 1) { file.append([chunk]); file.flush() }
    const text = readFileSync(join(dir, 'logs', 'current.log'), 'utf8')
    expect(text.endsWith(`${TRUNCATED_LINE}\n`)).toBe(true)
    expect(text.split(TRUNCATED_LINE)).toHaveLength(2)
    expect(Buffer.byteLength(text)).toBeLessThan(LOG_FILE_LIMIT + 200)
  })

  it('writes nothing, and does not throw, when the directory cannot be made', () => {
    writeFileSync(join(dir, 'blocker'), '')
    const file = new LogFile(join(dir, 'blocker', 'logs'))
    file.append(['a'])
    expect(() => { file.flush() }).not.toThrow()
  })
})

describe('readLogTail', () => {
  it('returns the last lines, oldest first, and nothing for a file that is not there', () => {
    writeFileSync(join(dir, 'x.log'), 'a\nb\nc\nd\n')
    expect(readLogTail(join(dir, 'x.log'), 2)).toEqual(['c', 'd'])
    expect(readLogTail(join(dir, 'x.log'), 10)).toEqual(['a', 'b', 'c', 'd'])
    expect(readLogTail(join(dir, 'missing.log'), 2)).toEqual([])
  })
})

describe('the header line', () => {
  it('starts the file, names the run, and is not lost when the tail is cut', () => {
    const logs = join(dir, 'logs')
    const file = new LogFile(logs, logHeader('abc123'))
    file.append(['a', 'b', 'c', 'd'])
    file.flush()
    const path = join(logs, 'current.log')
    expect(sessionOfLog(path)).toBe('abc123')
    expect(readLogTail(path, 3)).toEqual([logHeader('abc123'), 'c', 'd'])
    expect(readLogTail(path, 10)).toEqual([logHeader('abc123'), 'a', 'b', 'c', 'd'])
  })

  it('can say what the run was after the run\'s id, and is still read as the header', () => {
    const logs = join(dir, 'logs')
    const run = 'orivon 0.4.2 (build 3f9a1c2d) | channel source | linux x64 6.8.0 | electron 44.7.0, chromium 142.0.7444.0 | not packaged | regular session | ORIVON_ switches ORIVON_PROFILE ORIVON_TELEMETRY ORIVON_DEV_ORIGINS'
    expect(logHeader('abc123', run)).toBe(`--- Orivon log of run abc123 --- ${run}`)
    const file = new LogFile(logs, logHeader('abc123', run))
    file.append(['a', 'b', 'c', 'd'])
    file.flush()
    const path = join(logs, 'current.log')
    expect(readFileSync(path, 'utf8').split('\n')[0]).toBe(logHeader('abc123', run))
    expect(sessionOfLog(path)).toBe('abc123')
    expect(readLogTail(path, 3)).toEqual([logHeader('abc123', run), 'c', 'd'])
  })

  it('is absent from a file that has none', () => {
    writeFileSync(join(dir, 'x.log'), 'a\nb\n')
    expect(sessionOfLog(join(dir, 'x.log'))).toBeUndefined()
    expect(sessionOfLog(join(dir, 'missing.log'))).toBeUndefined()
  })
})
