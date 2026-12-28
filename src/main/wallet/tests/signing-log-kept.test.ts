import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SigningLogEntry } from '../../../wallet/signing-log-entry.js'
import { SIGNING_LOG_FILE, SigningLog } from '../signing-log.js'

const entry = (over: Partial<SigningLogEntry> = {}): SigningLogEntry => ({
  at: 1_700_000_000_000, principal: 'https://shop.example', accountEntryId: 'builtin:orivon-mnemonic', accountId: 'main', kind: 'sign',
  operation: 'eth-transaction', scheme: 'secp256k1-ecdsa', path: 'm/44\'/60\'/0\'/0/0', outcome: 'signed', ...over
})

/** Lines a newer build or a hand edit could have left: an outcome this build does not know, keys it does not know, a byte that is no text, a stray word. */
const NEWER_OUTCOME = JSON.stringify(entry({ at: 11, outcome: 'escrowed' as SigningLogEntry['outcome'] }))
const EXTRA_KEYS = `${JSON.stringify(entry({ at: 12 })).slice(0, -1)},"note": { "a": 1.50 }}`
const STRAY = 'a stray word'
const NO_TEXT = Buffer.concat([Buffer.from(`${JSON.stringify(entry({ at: 13 })).slice(0, -1)},"who":"caf`), Buffer.from([0xe9]), Buffer.from('"}')])

let dir: string
let path: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-signing-log-kept-'))
  path = join(dir, SIGNING_LOG_FILE)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

const newline = Buffer.from('\n')
const fileOf = (...lines: Array<string | Buffer>): Buffer => Buffer.concat(lines.flatMap((line) => [Buffer.from(line), newline]))
const linesOf = (): Buffer[] => {
  const bytes = readFileSync(path)
  const lines: Buffer[] = []
  for (let from = 0; from < bytes.length;) {
    const end = bytes.indexOf(0x0a, from)
    lines.push(bytes.subarray(from, end))
    from = end + 1
  }
  return lines
}

describe('a signing-log line this build cannot read', () => {
  it('is in the file byte for byte after a rotation, whatever it holds', () => {
    writeFileSync(path, fileOf(JSON.stringify(entry({ at: 1 })), NEWER_OUTCOME, EXTRA_KEYS, STRAY, NO_TEXT, JSON.stringify(entry({ at: 2 }))))
    const log = new SigningLog({ dir, maxLines: 6, rotateEvery: 1 })
    expect(log.append(entry({ at: 3 }))).toBe(true)
    const lines = linesOf()
    expect(lines).toHaveLength(6)
    expect(lines[0]?.equals(Buffer.from(NEWER_OUTCOME))).toBe(true)
    expect(lines[1]?.equals(Buffer.from(EXTRA_KEYS))).toBe(true)
    expect(lines[2]?.equals(Buffer.from(STRAY))).toBe(true)
    expect(lines[3]?.equals(NO_TEXT)).toBe(true)
    expect(readdirSync(dir)).toEqual([SIGNING_LOG_FILE])
  })

  it('is never shown as an entry, and does not move the places of the lines that are', () => {
    writeFileSync(path, fileOf(JSON.stringify(entry({ at: 1 })), NEWER_OUTCOME, STRAY, JSON.stringify(entry({ at: 2 }))))
    const log = new SigningLog({ dir })
    expect(log.recent().map((each) => each.at)).toEqual([2, 1])
    expect(log.page({ limit: 10 }).entries.map((each) => each.seq)).toEqual([1, 0])
  })

  it('goes with the oldest lines like any other once it is past the limit, and the places of the lines left stay', () => {
    writeFileSync(path, fileOf(NEWER_OUTCOME, JSON.stringify(entry({ at: 1 })), JSON.stringify(entry({ at: 2 })), STRAY, JSON.stringify(entry({ at: 3 }))))
    const log = new SigningLog({ dir, maxLines: 3, rotateEvery: 1 })
    expect(log.page({ limit: 10 }).entries.map((each) => each.seq)).toEqual([2, 1, 0])
    log.append(entry({ at: 4 }))
    expect(linesOf().map((line) => line.toString('utf8'))).toEqual([STRAY, JSON.stringify(entry({ at: 3 })), JSON.stringify(entry({ at: 4 }))])
    expect(log.page({ limit: 10 }).entries.map((each) => [each.seq, each.entry.at])).toEqual([[3, 4], [2, 3]])
  })

  it('is not read by the log when the file is opened for a line, and names no line in what it warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    writeFileSync(path, fileOf(NEWER_OUTCOME, STRAY))
    const log = new SigningLog({ dir, maxLines: 3, rotateEvery: 1 })
    log.append(entry({ at: 1 }))
    log.append(entry({ at: 2 }))
    expect(warn.mock.calls.flat().join('\n')).not.toMatch(/escrowed|stray/)
  })
})
