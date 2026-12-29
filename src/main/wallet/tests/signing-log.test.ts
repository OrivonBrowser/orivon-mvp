import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SigningLogEntry } from '../../../wallet/signing-log-entry.js'

const atomic = vi.hoisted(() => ({ calls: [] as Array<{ path: string, text: string }>, fail: false }))
vi.mock('../../../broker/adapters/atomic-write.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../broker/adapters/atomic-write.js')>()
  return {
    ...original,
    writeFileAtomic: (path: string, text: string | Uint8Array, mode?: number) => {
      atomic.calls.push({ path, text: String(text) })
      if (atomic.fail) throw new Error('the machine lost power')
      original.writeFileAtomic(path, text, mode)
    }
  }
})
const reads = vi.hoisted(() => ({ fail: false }))
vi.mock('node:fs', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:fs')>()
  return { ...original, readFileSync: ((...args: Parameters<typeof original.readFileSync>) => {
    if (reads.fail) throw Object.assign(new Error('too many open files'), { code: 'EMFILE' })
    return original.readFileSync(...args)
  }) as typeof original.readFileSync }
})
const { MAX_LOG_LINES, ROTATE_EVERY, SIGNING_LOG_FILE, SigningLog } = await import('../signing-log.js')

const entry = (over: Partial<SigningLogEntry> = {}): SigningLogEntry => ({
  at: 1_700_000_000_000, principal: 'https://shop.example', accountEntryId: 'builtin:orivon-mnemonic', accountId: 'main', kind: 'sign',
  operation: 'eth-transaction', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', outcome: 'signed', headline: 'Send 0.1 ETH to 0xabc', ...over
})

let dir: string
let warn: ReturnType<typeof vi.spyOn>
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-signing-log-'))
  atomic.calls.length = 0
  atomic.fail = false
  reads.fail = false
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
})
afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
  vi.restoreAllMocks()
})

const linesOf = (): string[] => readFileSync(join(dir, SIGNING_LOG_FILE), 'utf8').split('\n').filter((line) => line !== '')

describe('what a line holds', () => {
  it('is origin, account, payload type, headline and time, and the scheme, path and outcome that name the key used', () => {
    const log = new SigningLog({ dir })
    expect(log.append(entry())).toBe(true)
    expect(JSON.parse(linesOf()[0] ?? '')).toEqual(entry())
  })

  it('never holds payload bytes, entropy or a text, whatever the caller handed in', () => {
    const log = new SigningLog({ dir })
    const hostile = { ...entry(), payload: new Uint8Array([1, 2, 3]), entropyHex: 'ab'.repeat(16), plaintext: 'the secret words', ciphertext: 'AgQ', phrase: 'abandon abandon', seed: [1, 2] }
    expect(log.append(hostile as unknown as SigningLogEntry)).toBe(true)
    const text = readFileSync(join(dir, SIGNING_LOG_FILE), 'utf8')
    for (const secret of ['the secret words', 'abababab', 'AgQ', 'abandon', '"payload"', '"seed"']) expect(text, secret).not.toContain(secret)
    expect(Object.keys(JSON.parse(linesOf()[0] ?? '') as object).sort()).toEqual(['accountEntryId', 'accountId', 'at', 'headline', 'kind', 'operation', 'outcome', 'path', 'principal', 'scheme'])
  })

  it('has no headline for a cipher call, and names the operation, never either text', () => {
    const log = new SigningLog({ dir })
    log.append(entry({ kind: 'cipher', operation: 'decrypt', scheme: 'nip44-v2', headline: 'a message from alice that says hello' }))
    const kept = JSON.parse(linesOf()[0] ?? '') as Record<string, unknown>
    expect(kept['headline']).toBeUndefined()
    expect(kept).toMatchObject({ kind: 'cipher', operation: 'decrypt' })
    expect(JSON.stringify(kept)).not.toContain('hello')
  })

  it('cuts a headline to a line of 200 characters without control, format or direction characters', () => {
    const log = new SigningLog({ dir })
    log.append(entry({ headline: `Send‮ 1 ETH\n\u0000to ${'x'.repeat(400)}` }))
    const headline = (JSON.parse(linesOf()[0] ?? '') as { headline: string }).headline
    expect(headline.length).toBeLessThanOrEqual(200)
    expect(headline).not.toMatch(/[\u0000-\u001f‮]/)
    expect(headline.startsWith('Send')).toBe(true)
  })

  it('keeps the headline as the confirmation drew it: U+2800, U+3164 and a bidirectional mark are spelled, never dropped or drawn as a space', () => {
    const log = new SigningLog({ dir })
    log.append(entry({ headline: 'Send\u2800 1 ETH\u3164to\u202e 0xabc' }))
    const kept = (JSON.parse(linesOf()[0] ?? '') as { headline: string }).headline
    expect(kept).toBe('Send\\u{2800} 1 ETH\\u{3164}to\\u{202e} 0xabc')
    expect(log.page({ limit: 5 }).entries[0]?.entry.headline).toBe(kept)
    expect(new SigningLog({ dir }).page({ limit: 5 }).entries[0]?.entry.headline).toBe(kept)
  })

  it('keeps the name of the Crypto whose words the headline is, as one line of at most 60 characters, and reads it back', () => {
    const log = new SigningLog({ dir })
    expect(log.append(entry({ headline: 'Sign in to shop.example', readBy: 'Their Crypto (as it names itself)' }))).toBe(true)
    log.append(entry({ headline: 'Sign in to shop.example', readBy: `Their\n\u202e Crypto ${'x'.repeat(200)}` }))
    const [first, second] = linesOf().map((line) => JSON.parse(line) as { readBy: string })
    expect(first?.readBy).toBe('Their Crypto (as it names itself)')
    expect(second?.readBy).toMatch(/^Their \\u\{202e\} Crypto x+\.\.\.$/)
    expect(second?.readBy.length).toBeLessThanOrEqual(60)
    expect(new SigningLog({ dir }).recent().map((each) => each.readBy)).toEqual([second?.readBy, first?.readBy])
  })

  it('names nobody where there are no words to name them for: a cipher call, a line with no headline, a name that is no text', () => {
    const log = new SigningLog({ dir })
    const { headline: _headline, ...bare } = entry()
    log.append(entry({ kind: 'cipher', operation: 'decrypt', scheme: 'nip44-v2', readBy: 'Their Crypto' }))
    log.append({ ...bare, readBy: 'Their Crypto' })
    log.append(entry({ readBy: 7 as never }))
    expect(linesOf()).toHaveLength(3)
    for (const line of linesOf()) expect(JSON.parse(line)).not.toHaveProperty('readBy')
  })

  it('cuts a headline by what is drawn and on a whole spelling', () => {
    const log = new SigningLog({ dir })
    log.append(entry({ headline: `Send ${'\u2800'.repeat(300)}` }))
    const kept = (JSON.parse(linesOf()[0] ?? '') as { headline: string }).headline
    expect(kept.length).toBeLessThanOrEqual(200)
    expect(kept.endsWith('...')).toBe(true)
    expect(kept.slice(0, -3).replace(/\\u\{2800\}/g, '')).toBe('Send ')
  })

  it('refuses a line that names no real outcome, kind, operation or time, and writes nothing for it', () => {
    const log = new SigningLog({ dir })
    for (const bad of [
      entry({ outcome: 'maybe' as never }), entry({ kind: 'other' as never }), entry({ at: Number.NaN }), entry({ at: -1 }), entry({ principal: '' }),
      entry({ kind: 'cipher', operation: 'send' }), entry({ operation: 'Not A Word' }), entry({ path: 'm/\n1' }), entry({ accountId: 'x'.repeat(65) })
    ]) expect(log.append(bad)).toBe(false)
    expect(existsSync(join(dir, SIGNING_LOG_FILE))).toBe(false)
    expect(warn).toHaveBeenCalled()
  })

  it('is read back newest first, and a line it cannot read is skipped', () => {
    const log = new SigningLog({ dir })
    log.append(entry({ at: 1 }))
    log.append(entry({ at: 2, operation: 'btc-psbt' }))
    writeFileSync(join(dir, SIGNING_LOG_FILE), `${readFileSync(join(dir, SIGNING_LOG_FILE), 'utf8')}not json\n{"at":3}\n`)
    log.append(entry({ at: 4 }))
    expect(log.recent().map((each) => each.at)).toEqual([4, 2, 1])
    expect(log.recent(2).map((each) => each.at)).toEqual([4, 2])
  })
})

describe('where it is kept', () => {
  it('appends to <dir>/signing-log.jsonl, a line at a time, in a file only its owner reads', () => {
    const log = new SigningLog({ dir: join(dir, 'wallet') })
    log.append(entry({ at: 1 }))
    log.append(entry({ at: 2 }))
    const text = readFileSync(join(dir, 'wallet', SIGNING_LOG_FILE), 'utf8')
    expect(text.split('\n')).toHaveLength(3)
    expect(text.endsWith('\n')).toBe(true)
    if (process.platform !== 'win32') expect(statSync(join(dir, 'wallet', SIGNING_LOG_FILE)).mode & 0o077).toBe(0)
  })

  it('is memory only when it is given no folder: nothing is written or made, and it still reads back', () => {
    const log = new SigningLog({})
    log.append(entry({ at: 1 }))
    log.append(entry({ at: 2 }))
    expect(log.persisted).toBe(false)
    expect(log.recent().map((each) => each.at)).toEqual([2, 1])
    expect(readdirSync(dir)).toEqual([])
  })

  it('keeps the newest 10000 lines in memory', () => {
    const log = new SigningLog({ maxLines: 5 })
    for (let at = 1; at <= 9; at += 1) log.append(entry({ at }))
    expect(log.recent().map((each) => each.at)).toEqual([9, 8, 7, 6, 5])
  })

  it('carries on after a crash that left a half line, on a line of its own', () => {
    writeFileSync(join(dir, SIGNING_LOG_FILE), `${JSON.stringify(entry({ at: 1 }))}\n{"at":2,"princi`)
    const log = new SigningLog({ dir })
    log.append(entry({ at: 3 }))
    expect(log.recent().map((each) => each.at)).toEqual([3, 1])
  })
})

describe('rotation', () => {
  it('keeps the newest lines through an atomic write once the file passes the limit by a slack', () => {
    const log = new SigningLog({ dir, maxLines: 20, rotateEvery: 5 })
    for (let at = 1; at <= 24; at += 1) log.append(entry({ at }))
    expect(atomic.calls).toHaveLength(0)
    expect(linesOf()).toHaveLength(24)
    log.append(entry({ at: 25 }))
    expect(atomic.calls).toHaveLength(1)
    expect(atomic.calls[0]?.path).toBe(join(dir, SIGNING_LOG_FILE))
    expect(linesOf().map((line) => (JSON.parse(line) as SigningLogEntry).at)).toEqual(Array.from({ length: 20 }, (_, at) => at + 6))
    log.append(entry({ at: 26 }))
    expect(linesOf()).toHaveLength(21)
  })

  it('keeps the whole old log when the rotation fails, and tries again with the next line', () => {
    const log = new SigningLog({ dir, maxLines: 4, rotateEvery: 2 })
    for (let at = 1; at <= 5; at += 1) log.append(entry({ at }))
    atomic.fail = true
    log.append(entry({ at: 6 }))
    expect(atomic.calls).toHaveLength(1)
    expect(linesOf().map((line) => (JSON.parse(line) as SigningLogEntry).at)).toEqual([1, 2, 3, 4, 5, 6])
    expect(readdirSync(dir)).toEqual([SIGNING_LOG_FILE])
    atomic.fail = false
    log.append(entry({ at: 7 }))
    expect(linesOf().map((line) => (JSON.parse(line) as SigningLogEntry).at)).toEqual([4, 5, 6, 7])
  })

  it('leaves the file as it is when the rotation cannot read it, instead of writing an empty log over it', () => {
    const log = new SigningLog({ dir, maxLines: 4, rotateEvery: 2 })
    for (let at = 1; at <= 5; at += 1) log.append(entry({ at }))
    const before = readFileSync(join(dir, SIGNING_LOG_FILE), 'utf8')
    reads.fail = true
    log.append(entry({ at: 6 }))
    reads.fail = false
    expect(atomic.calls).toHaveLength(0)
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('could not be cut back'))
    expect(linesOf().map((line) => (JSON.parse(line) as SigningLogEntry).at)).toEqual([1, 2, 3, 4, 5, 6])
    expect(readFileSync(join(dir, SIGNING_LOG_FILE), 'utf8').startsWith(before)).toBe(true)
  })

  it('counts the lines already in the file when it opens one, so the limit holds across restarts', () => {
    writeFileSync(join(dir, SIGNING_LOG_FILE), Array.from({ length: 8 }, (_, at) => JSON.stringify(entry({ at: at + 1 }))).join('\n') + '\n')
    const log = new SigningLog({ dir, maxLines: 5, rotateEvery: 2 })
    log.append(entry({ at: 9 }))
    expect(linesOf().map((line) => (JSON.parse(line) as SigningLogEntry).at)).toEqual([5, 6, 7, 8, 9])
  })

  it('has the limits the signing log promises', () => {
    expect(MAX_LOG_LINES).toBe(10_000)
    expect(ROTATE_EVERY).toBeGreaterThan(0)
  })
})


describe('a page of the log', () => {
  const fill = (log: InstanceType<typeof SigningLog>, count: number, principalOf: (at: number) => string = () => 'https://shop.example'): void => {
    for (let at = 1; at <= count; at += 1) log.append(entry({ at, principal: principalOf(at) }))
  }

  it.each([['in a file', true], ['in memory', false]])('reads the newest lines first and continues from where the last page ended, %s', (_name, onDisk) => {
    const log = new SigningLog(onDisk ? { dir } : {})
    fill(log, 7)
    const first = log.page({ limit: 3 })
    expect(first.entries.map((line) => [line.seq, line.entry.at])).toEqual([[6, 7], [5, 6], [4, 5]])
    expect(first.more).toBe(true)
    fill(log, 2)
    const next = log.page({ before: 4, limit: 3 })
    expect(next.entries.map((line) => line.entry.at)).toEqual([4, 3, 2])
    expect(log.page({ before: 1, limit: 3 })).toEqual({ entries: [{ seq: 0, entry: expect.objectContaining({ at: 1 }) }], more: false })
  })

  it('says there is no older line when the page ends exactly at the oldest', () => {
    const log = new SigningLog({ dir })
    fill(log, 3)
    expect(log.page({ limit: 3 }).more).toBe(false)
    expect(log.page({ limit: 3 }).entries).toHaveLength(3)
  })

  it('keeps only one caller\'s lines when asked, with the place each has in the whole log', () => {
    const log = new SigningLog({ dir })
    fill(log, 6, (at) => at % 2 === 0 ? 'https://even.example' : 'https://odd.example')
    const page = log.page({ limit: 2, principal: 'https://even.example' })
    expect(page.entries.map((line) => [line.seq, line.entry.principal])).toEqual([[5, 'https://even.example'], [3, 'https://even.example']])
    expect(page.more).toBe(true)
    expect(log.page({ before: 3, limit: 2, principal: 'https://even.example' }).entries.map((line) => line.seq)).toEqual([1])
  })

  it('lists the callers that have a line, newest first, without repeating one', () => {
    const log = new SigningLog({ dir })
    fill(log, 6, (at) => at % 2 === 0 ? 'https://even.example' : 'https://odd.example')
    expect(log.principals(10)).toEqual(['https://even.example', 'https://odd.example'])
    expect(log.principals(1)).toEqual(['https://even.example'])
  })

  it('answers nothing for an empty log and for a place past the newest line', () => {
    const log = new SigningLog({ dir })
    expect(log.page({ limit: 5 })).toEqual({ entries: [], more: false })
    fill(log, 2)
    expect(log.page({ before: 99, limit: 5 }).entries.map((line) => line.seq)).toEqual([1, 0])
  })

  it.each([['in a file', true], ['in memory', false]])('repeats no line when the log is cut back between two pages, %s', (_name, onDisk) => {
    const log = new SigningLog(onDisk ? { dir, maxLines: 10, rotateEvery: 3 } : { maxLines: 10 })
    fill(log, 10)
    const first = log.page({ limit: 4 })
    const before = first.entries[first.entries.length - 1]?.seq ?? 0
    fill(log, onDisk ? 3 : 4)
    const next = log.page({ before, limit: 4 })
    const seen = [...first.entries, ...next.entries].map((line) => line.entry.at)
    expect(new Set(seen).size).toBe(seen.length)
    expect(next.entries.map((line) => line.entry.at)).toEqual([6, 5, 4, 3].slice(0, next.entries.length))
  })

  it('tells a listener after each line it keeps, and not after one it refuses', () => {
    const log = new SigningLog({})
    const told = vi.fn()
    const stop = log.onChange(told)
    log.append(entry())
    log.append(entry({ principal: '' }))
    expect(told).toHaveBeenCalledTimes(1)
    stop()
    log.append(entry())
    expect(told).toHaveBeenCalledTimes(1)
  })
})
