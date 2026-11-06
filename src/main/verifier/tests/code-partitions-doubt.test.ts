import { afterEach, describe, expect, it, vi } from 'vitest'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createForgetsPayer, createOriginProfileForgetter } from '../code-files-forget.js'
import { CodePartitions, MAX_KEEPING_PRINCIPALS } from '../code-partitions.js'

const SITE = 'https://tracker.example'
const OTHER = 'https://other.example'
const INTEGRATION = 'integration:https://tracker.example#feed'
const EVERY: readonly (Profile | undefined)[] = [undefined, ...PROFILES]
const dirs: string[] = []
const noted: NewProblem[] = []
setProblemNoter((problem) => { noted.push(problem); return 'note' })
afterEach(() => {
  noted.length = 0
  for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true })
})

const fresh = (): string => {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-doubt-')), 'verifier')
  dirs.push(dir)
  mkdirSync(dir, { recursive: true })
  return dir
}
const fileOf = (dir: string): string => join(dir, 'code-partitions.json')
const owedFileOf = (dir: string): string => join(dir, 'code-forgets-owed.json')
const textOf = (dir: string): string => readFileSync(fileOf(dir), 'utf8')
const seed = (dir: string, text: string): void => { writeFileSync(fileOf(dir), text) }
const opened = (dir: string): CodePartitions => new CodePartitions(dir, () => 'a'.repeat(64), () => {})
const node = () => ({
  pins: vi.fn(async (): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: [] })),
  unpin: vi.fn()
})
const NEWER = '{"version":2,"kept":["https://tracker.example"],"generations":{}}'

describe('code storage that is stopped because the file cannot be used', () => {
  it('answers from doubt: the principal may have kept or read something, and only the origin itself is known to run for it', () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    expect(parts.stopped()).toBe(true)
    for (const principal of [SITE, OTHER, INTEGRATION]) {
      expect(parts.hasKept(principal)).toBe(true)
      expect(parts.hasRead(principal)).toBe(true)
    }
    expect(parts.principalsOf(SITE)).toEqual([SITE])
  })

  it('does not let the removal of a profile\'s storage report success having done nothing: the node is asked, nothing is retired, and it says it could not finish', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    const { pins, unpin } = node()
    await expect(createOriginProfileForgetter({ partitions: () => parts, pins, unpin })(SITE, 'nym')).rejects.toThrow('code storage is stopped')
    expect(pins).toHaveBeenCalled()
    expect(textOf(dir)).toBe(NEWER)
    expect(existsSync(owedFileOf(dir))).toBe(false)
  })

  it('does not let a Delete report success either, and writes down what it owes the node so that a start that can name the partitions makes it', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    const { pins, unpin } = node()
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY, pins, unpin })(SITE)).rejects.toThrow('code storage is stopped')
    expect(textOf(dir)).toBe(NEWER)
    expect(JSON.parse(readFileSync(owedFileOf(dir), 'utf8'))).toEqual({ version: 1, origins: [SITE] })
    // The next start reads the file whole and the principal had kept something: the owed forget is made, and the debt is paid.
    seed(dir, `{"version":1,"kept":["${SITE}"]}`)
    const next = opened(dir)
    const payer = node()
    await createForgetsPayer({ partitions: () => next, profiles: EVERY, ...payer })()
    expect(payer.pins).toHaveBeenCalled()
    expect(next.generationOf(SITE)).toBe(1)
    expect(next.hasKept(SITE)).toBe(false)
    expect(opened(dir).owed().list()).toEqual([])
  })

  it('keeps the debt while the file still cannot be used, and a payer that cannot pay never rejects', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    parts.owed().add(SITE)
    const lines: string[] = []
    await expect(createForgetsPayer({ partitions: () => parts, profiles: EVERY, ...node(), log: (line) => { lines.push(line) } })()).resolves.toBeUndefined()
    expect(parts.owed().list()).toEqual([SITE])
    expect(opened(dir).owed().list()).toEqual([SITE])
    expect(textOf(dir)).toBe(NEWER)
  })

  it('is ended by the clear, which deletes the node\'s database and so the forgets owed to it', () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    parts.owed().add(SITE)
    expect(existsSync(owedFileOf(dir))).toBe(true)
    parts.clear()
    expect(existsSync(owedFileOf(dir))).toBe(false)
    expect(existsSync(fileOf(dir))).toBe(false)
    expect(parts.owed().list()).toEqual([])
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)('says first, for a file it could not read, that a restart may mend it, and is not stopped after the restart', () => {
    const dir = fresh()
    const text = `{"version":1,"kept":["${SITE}"]}`
    seed(dir, text)
    chmodSync(fileOf(dir), 0o000)
    try {
      const parts = opened(dir)
      expect(parts.stopped()).toBe(true)
      expect(parts.hasKept(OTHER)).toBe(true)
      expect(noted).toEqual([expect.objectContaining({ area: 'code-partitions', code: 'unread' })])
      expect(noted[0]?.summary).toContain('Restarting Orivon may mend that')
    } finally {
      chmodSync(fileOf(dir), 0o600)
    }
    const next = opened(dir)
    expect(next.stopped()).toBe(false)
    expect(next.hasKept(SITE)).toBe(true)
    expect(next.hasKept(OTHER)).toBe(false)
  })

  it('says that a file of another version is the reason, and that the clear starts it again', () => {
    const dir = fresh()
    seed(dir, NEWER)
    opened(dir).hasKept(SITE)
    expect(noted).toEqual([expect.objectContaining({ code: 'other-version' })])
    expect(noted[0]?.summary).toContain('is of a version this build does not read')
    expect(noted[0]?.summary).toContain('Clearing the cached data starts it again')
  })
})

describe('an item of the kept list that this build cannot read', () => {
  it('that names a principal makes a Delete of it ask the node to let go, and goes with the principal', async () => {
    const dir = fresh()
    seed(dir, `{"version":1,"kept":[{"principal":"${SITE}","n":1.0}]}`)
    const parts = opened(dir)
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.hasKept(OTHER)).toBe(false)
    expect(parts.principalsOf(SITE)).toEqual([SITE])
    expect(opened(dir).principalsOf(SITE)).toEqual([SITE])
    const { pins, unpin } = node()
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY, pins, unpin })(SITE)
    expect(pins).toHaveBeenCalledTimes(EVERY.length)
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(textOf(dir)).not.toContain('"principal"')
  })

  it('that names an integration lists it under the site that integration is for', () => {
    const dir = fresh()
    seed(dir, `{"version":1,"read":[{"principal":"${INTEGRATION}"}]}`)
    expect(opened(dir).principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(opened(dir).principalsOf(OTHER)).toEqual([OTHER])
  })

  it('that names nobody makes every principal in doubt, so a Delete asks the node and does not rename a partition in silence', async () => {
    const dir = fresh()
    seed(dir, '{"version":1,"kept":[7]}')
    const parts = opened(dir)
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.hasKept(OTHER)).toBe(true)
    expect(parts.hasRead(OTHER)).toBe(false)
    const { pins, unpin } = node()
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY, pins, unpin })(OTHER)
    expect(pins).toHaveBeenCalled()
    expect(parts.generationOf(OTHER)).toBe(1)
    expect(textOf(dir)).toContain('7')
  })
})

describe('the room a list has', () => {
  it('takes an item that names the principal it drops, so the oldest principal is not in doubt again after a restart', () => {
    const dir = fresh()
    const principals = Array.from({ length: MAX_KEEPING_PRINCIPALS }, (_, at) => `https://site${String(at)}.example`)
    seed(dir, JSON.stringify({ version: 1, kept: [...principals, { principal: 'https://site0.example', n: 1 }] }))
    const parts = opened(dir)
    expect(parts.hasKept('https://site0.example')).toBe(true)
    parts.noteKept('https://newest.example')
    expect(parts.hasKept('https://site0.example')).toBe(false)
    expect(textOf(dir)).not.toContain('"principal"')
    expect(opened(dir).hasKept('https://site0.example')).toBe(false)
  })
})
