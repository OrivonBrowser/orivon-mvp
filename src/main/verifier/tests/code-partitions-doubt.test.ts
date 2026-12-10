import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createForgetsPayer, createOriginProfileForgetter } from '../code-files-forget.js'
import { CodePartitions, KeepingFull, MAX_KEEPING_TOTAL, PartitionUnnamed } from '../code-partitions.js'
import { createKeptInTheNode } from '../kept-in-the-node.js'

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

  it('does not let the removal of a profile\'s storage report success having done nothing: nothing is retired, and it says it could not finish', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    await expect(createOriginProfileForgetter({ partitions: () => parts })(SITE, 'nym')).rejects.toThrow('code storage is stopped')
    expect(textOf(dir)).toBe(NEWER)
    expect(existsSync(owedFileOf(dir))).toBe(false)
  })

  it('does not let a Delete report success either, and writes down what it owes the node so that a start that can name the partitions makes it', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY })(SITE)).rejects.toThrow('code storage is stopped')
    expect(textOf(dir)).toBe(NEWER)
    expect(JSON.parse(readFileSync(owedFileOf(dir), 'utf8'))).toEqual({ version: 1, origins: [SITE] })
    // The next start reads the file whole and the principal had kept something: the owed forget is made, and the debt is paid.
    seed(dir, `{"version":1,"kept":["${SITE}"]}`)
    const next = opened(dir)
    await createForgetsPayer({ partitions: () => next, profiles: EVERY }).pay()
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
    const payer = createForgetsPayer({ partitions: () => parts, profiles: EVERY, log: (line) => { lines.push(line) } })
    expect(payer.owes()).toBe(false)
    await expect(payer.pay()).resolves.toBeUndefined()
    expect(lines).toEqual([])
    expect(textOf(dir)).toBe(NEWER)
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
  it('that names a principal is read as kept by a Delete of it, which names every partition anew, and goes with the principal', async () => {
    const dir = fresh()
    seed(dir, `{"version":1,"kept":[{"principal":"${SITE}","n":1.0}]}`)
    const parts = opened(dir)
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.hasKept(OTHER)).toBe(false)
    expect(parts.principalsOf(SITE)).toEqual([SITE])
    expect(opened(dir).principalsOf(SITE)).toEqual([SITE])
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY })(SITE)
    for (const profile of EVERY) expect(parts.generationOf(SITE, profile)).toBe(1)
    expect(parts.hasKept(SITE)).toBe(false)
    expect(textOf(dir)).not.toContain('"principal"')
  })

  it('that names an integration lists it under the site that integration is for', () => {
    const dir = fresh()
    seed(dir, `{"version":1,"read":[{"principal":"${INTEGRATION}"}]}`)
    expect(opened(dir).principalsOf(SITE)).toEqual([SITE, INTEGRATION])
    expect(opened(dir).principalsOf(OTHER)).toEqual([OTHER])
  })

  it('that names nobody makes every principal in doubt, so a Delete of one names its partition anew and leaves the item as it was', async () => {
    const dir = fresh()
    seed(dir, '{"version":1,"kept":[7]}')
    const parts = opened(dir)
    expect(parts.hasKept(SITE)).toBe(true)
    expect(parts.hasKept(OTHER)).toBe(true)
    expect(parts.hasRead(OTHER)).toBe(false)
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY })(OTHER)
    expect(parts.generationOf(OTHER)).toBe(1)
    expect(textOf(dir)).toContain('7')
  })

  it('that names a principal lists it among the keepers, and one that names nobody leaves the keepers unknown, as does a stopped store', () => {
    const dir = fresh()
    seed(dir, `{"version":1,"kept":["${OTHER}",{"principal":"${SITE}","n":1.0}],"announced":["${INTEGRATION}"]}`)
    expect(opened(dir).keepers()?.sort()).toEqual([INTEGRATION, OTHER, SITE].sort())
    seed(dir, '{"version":1,"kept":[7]}')
    expect(opened(dir).keepers()).toBeUndefined()
    seed(dir, NEWER)
    expect(opened(dir).keepers()).toBeUndefined()
  })
})

describe('the room a list has', () => {
  it('takes an item that names the principal a retirement drops, so that principal is not in doubt again after a restart, and a full list drops none to make room', () => {
    const dir = fresh()
    const principals = Array.from({ length: MAX_KEEPING_TOTAL }, (_, at) => `https://site${String(at)}.example`)
    seed(dir, JSON.stringify({ version: 1, kept: [...principals, { principal: 'https://site0.example', n: 1 }] }))
    const parts = opened(dir)
    expect(parts.hasKept('https://site0.example')).toBe(true)
    expect(() => { parts.noteKept('https://newest.example') }).toThrow(KeepingFull)
    expect(parts.hasKept('https://site0.example')).toBe(true)
    parts.retire('https://site0.example')
    expect(parts.hasKept('https://site0.example')).toBe(false)
    expect(textOf(dir)).not.toContain('"principal"')
    expect(opened(dir).hasKept('https://site0.example')).toBe(false)
    parts.noteKept('https://newest.example')
    expect(opened(dir).hasKept('https://newest.example')).toBe(true)
  })
})

const keyOf = (principal: string, profile?: Profile): string => createHash('sha256').update(`orivon-code-partition\0${'a'.repeat(64)}\0${profile ?? ''}\0${principal}`).digest('hex')

describe('a generation this build cannot read for one partition of a principal', () => {
  const seedUnreadable = (dir: string): void => { seed(dir, JSON.stringify({ version: 1, kept: [SITE], generations: { [keyOf(SITE, 'nym')]: { n: 3 } } })) }

  it('fails the Delete at that partition, names the others anew, and owes nothing: a later start cannot name it either', async () => {
    const dir = fresh()
    seedUnreadable(dir)
    const parts = opened(dir)
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY })(SITE)).rejects.toBeInstanceOf(PartitionUnnamed)
    expect(parts.stopped()).toBe(false)
    expect(parts.owed().list()).toEqual([])
    expect(existsSync(owedFileOf(dir))).toBe(false)
    expect(parts.generationOf(SITE)).toBe(1)
    expect(parts.generationOf(SITE, 'socks5')).toBe(1)
  })

  it('is not made over at a later start: the site that keeps again after the Delete keeps what it kept, and is renamed at most once', async () => {
    const dir = fresh()
    seedUnreadable(dir)
    const parts = opened(dir)
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY })(SITE).catch(() => {})
    parts.noteKept(SITE)
    for (let start = 0; start < 3; start++) {
      const next = opened(dir)
      const kept = createKeptInTheNode({ partitions: () => next })
      const then = vi.fn()
      kept.afterOwed(then)
      expect(then).toHaveBeenCalledTimes(1)
      expect(next.generationOf(SITE)).toBe(1)
      expect(next.hasKept(SITE)).toBe(true)
    }
  })
})

describe('the forgets owed', () => {
  it('forgets every principal the site has kept for once the file can be read: its integrations too, which a stopped store could not list', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const stopped = opened(dir)
    await createCodeFilesForgetter({ partitions: () => stopped, profiles: EVERY })(SITE).catch(() => {})
    expect(stopped.owed().list()).toEqual([SITE])
    seed(dir, `{"version":1,"kept":["${SITE}","${INTEGRATION}"]}`)
    const next = opened(dir)
    await createForgetsPayer({ partitions: () => next, profiles: EVERY }).pay()
    expect(next.generationOf(SITE)).toBe(1)
    expect(next.generationOf(INTEGRATION)).toBe(1)
    expect(next.hasKept(INTEGRATION)).toBe(false)
    expect(opened(dir).owed().list()).toEqual([])
  })

  it('is not written again by a payer in the middle of a forget when the clear of the cached data deletes it', async () => {
    const dir = fresh()
    seed(dir, `{"version":1,"kept":["${SITE}"]}`)
    const parts = opened(dir)
    parts.owed().add(SITE)
    // The clear comes while the payer names the first partition: what it owed goes with the file, and the payer must not write it again afterwards.
    const retire = parts.retire.bind(parts)
    let cleared = false
    vi.spyOn(parts, 'retire').mockImplementation((principal, profile, options) => {
      if (!cleared) { cleared = true; parts.clear() }
      return retire(principal, profile, options)
    })
    await createForgetsPayer({ partitions: () => parts, profiles: EVERY }).pay()
    expect(cleared).toBe(true)
    expect(existsSync(owedFileOf(dir))).toBe(false)
    expect(parts.owed().list()).toEqual([])
  })

  it('is made before the requests are let through, once in a run', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const stopped = opened(dir)
    await createCodeFilesForgetter({ partitions: () => stopped, profiles: EVERY })(SITE).catch(() => {})
    seed(dir, `{"version":1,"kept":["${SITE}"]}`)
    const parts = opened(dir)
    const kept = createKeptInTheNode({ partitions: () => parts })
    // What the site is handed at the moment requests are let through: a partition already named anew, so its next keep is never in a deleted site's space.
    const letThrough: number[] = []
    const then = vi.fn(() => { letThrough.push(parts.generationOf(SITE)) })
    kept.afterOwed(then)
    expect(then).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(then).toHaveBeenCalledTimes(1) })
    expect(letThrough).toEqual([1])
    expect(parts.owed().list()).toEqual([])
    kept.afterOwed(then)
    await vi.waitFor(() => { expect(then).toHaveBeenCalledTimes(2) })
    expect(letThrough).toEqual([1, 1])
  })

  it('lets requests through at once while the store is stopped, and keeps the debt', () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    parts.owed().add(SITE)
    const kept = createKeptInTheNode({ partitions: () => parts })
    const then = vi.fn()
    kept.afterOwed(then)
    expect(then).toHaveBeenCalledTimes(1)
    expect(parts.owed().list()).toEqual([SITE])
  })
})
