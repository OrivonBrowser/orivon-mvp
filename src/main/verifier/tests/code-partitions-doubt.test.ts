import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { PROFILES } from '../../route/site-partition.js'
import type { Profile } from '../../route/site-partition.js'
import { createCodeFilesForgetter, createForgetsPayer, createOriginProfileForgetter } from '../code-files-forget.js'
import { CodePartitions, KeepingFull, MAX_KEEPING_TOTAL, PartitionUnnamed } from '../code-partitions.js'
import { ForgetStats } from '../forgotten-stats.js'
import { KeyedPrincipals } from '../keyed-principals.js'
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

/** What the node is asked about announces, lasting addresses and the partition a call ran in: nothing, because these specs are about the files. */
const NOTHING_ELSE_TO_ASK = (dir: string) => ({
  publish: async (): Promise<HostReplies['ipfs-publish']> => ({ ok: false, failure: 'not-found', reason: 'none' }),
  announcing: () => false,
  nodeReady: () => false,
  keyed: () => new KeyedPrincipals(dir, () => {}),
  stats: new ForgetStats(() => {}),
  changed: () => {},
  profileOf: () => undefined,
  barredOf: () => false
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
    await createForgetsPayer({ partitions: () => next, profiles: EVERY, ...payer }).pay()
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
    const { pins, unpin } = node()
    const payer = createForgetsPayer({ partitions: () => parts, profiles: EVERY, pins, unpin, log: (line) => { lines.push(line) } })
    expect(payer.owes()).toBe(false)
    await expect(payer.pay()).resolves.toBeUndefined()
    expect(pins).not.toHaveBeenCalled()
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

/** A node that holds pins by the partition the store names now, as the host does. */
function holdingNode (parts: () => CodePartitions) {
  const held = new Map<string, string[]>()
  const unpinned: string[] = []
  const at = (principal: string, profile: Profile | undefined): string => `${principal}|${profile ?? ''}#${String(parts().generationOf(principal, profile))}`
  return {
    held,
    unpinned,
    pins: vi.fn(async (principal: string, profile: Profile | undefined): Promise<HostReplies['ipfs-pins']> => ({ ok: true, pins: (held.get(at(principal, profile)) ?? []).map((cid) => ({ cid })) })),
    unpin: vi.fn(async (principal: string, profile: Profile | undefined, cid: string): Promise<HostReplies['ipfs-pin']> => {
      const name = at(principal, profile)
      unpinned.push(`${name}:${cid}`)
      held.set(name, (held.get(name) ?? []).filter((each) => each !== cid))
      return { ok: true } as HostReplies['ipfs-pin']
    })
  }
}

describe('a generation this build cannot read for one partition of a principal', () => {
  const seedUnreadable = (dir: string): void => { seed(dir, JSON.stringify({ version: 1, kept: [SITE], generations: { [keyOf(SITE, 'nym')]: { n: 3 } } })) }

  it('fails the Delete at that partition, names the others anew, and owes nothing: a later start cannot name it either', async () => {
    const dir = fresh()
    seedUnreadable(dir)
    const parts = opened(dir)
    const server = holdingNode(() => parts)
    await expect(createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY, pins: server.pins, unpin: server.unpin })(SITE)).rejects.toBeInstanceOf(PartitionUnnamed)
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
    const server = holdingNode(() => parts)
    await createCodeFilesForgetter({ partitions: () => parts, profiles: EVERY, pins: server.pins, unpin: server.unpin })(SITE).catch(() => {})
    parts.noteKept(SITE)
    server.held.set(`${SITE}|#1`, ['cid-new'])
    const unpinnedByDelete = server.unpinned.length
    for (let start = 0; start < 3; start++) {
      const next = opened(dir)
      const kept = createKeptInTheNode({ partitions: () => next, pins: server.pins, unpin: server.unpin, ...NOTHING_ELSE_TO_ASK(dir) })
      const then = vi.fn()
      kept.afterOwed(then)
      expect(then).toHaveBeenCalledTimes(1)
      expect(next.generationOf(SITE)).toBe(1)
    }
    expect(server.unpinned.length).toBe(unpinnedByDelete)
    expect(server.held.get(`${SITE}|#1`)).toEqual(['cid-new'])
  })
})

describe('the forgets owed to the node', () => {
  it('forgets every principal the site has kept for once the file can be read: its integrations too, which a stopped store could not list', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const stopped = opened(dir)
    const { pins, unpin } = node()
    await createCodeFilesForgetter({ partitions: () => stopped, profiles: EVERY, pins, unpin })(SITE).catch(() => {})
    expect(stopped.owed().list()).toEqual([SITE])
    seed(dir, `{"version":1,"kept":["${SITE}","${INTEGRATION}"]}`)
    const next = opened(dir)
    const payer = node()
    await createForgetsPayer({ partitions: () => next, profiles: EVERY, ...payer }).pay()
    expect(new Set(payer.pins.mock.calls.map((call) => (call as unknown as string[])[0]))).toEqual(new Set([SITE, INTEGRATION]))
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
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => { await gate; return { ok: true, pins: [] } })
    const paying = createForgetsPayer({ partitions: () => parts, profiles: EVERY, pins, unpin: vi.fn() }).pay()
    await vi.waitFor(() => { expect(pins).toHaveBeenCalled() })
    parts.clear()
    release()
    await paying
    expect(existsSync(owedFileOf(dir))).toBe(false)
    expect(parts.owed().list()).toEqual([])
  })

  it('is made before the requests are let through, once in a run, and asks the host without the wait', async () => {
    const dir = fresh()
    seed(dir, NEWER)
    const stopped = opened(dir)
    await createCodeFilesForgetter({ partitions: () => stopped, profiles: EVERY, ...node() })(SITE).catch(() => {})
    seed(dir, `{"version":1,"kept":["${SITE}"]}`)
    const parts = opened(dir)
    const { pins, unpin } = node()
    const kept = createKeptInTheNode({ partitions: () => parts, pins, unpin, ...NOTHING_ELSE_TO_ASK(dir) })
    const then = vi.fn()
    kept.afterOwed(then)
    expect(then).not.toHaveBeenCalled()
    await vi.waitFor(() => { expect(then).toHaveBeenCalledTimes(1) })
    expect(pins.mock.calls.length).toBeGreaterThan(0)
    for (const call of pins.mock.calls) expect((call as unknown as unknown[])[3]).toBe(true)
    const asked = pins.mock.calls.length
    kept.afterOwed(then)
    await vi.waitFor(() => { expect(then).toHaveBeenCalledTimes(2) })
    expect(pins.mock.calls.length).toBe(asked)
  })

  it('gives up at a deadline when the node does not answer, lets the requests through, says so, and keeps the debt even when the node answers later', async () => {
    vi.useFakeTimers()
    try {
      const dir = fresh()
      seed(dir, NEWER)
      const stopped = opened(dir)
      await createCodeFilesForgetter({ partitions: () => stopped, profiles: EVERY, ...node() })(SITE).catch(() => {})
      seed(dir, `{"version":1,"kept":["${SITE}"]}`)
      const parts = opened(dir)
      let answer: (reply: HostReplies['ipfs-pins']) => void = () => {}
      let asked = false
      const pins = vi.fn(async (): Promise<HostReplies['ipfs-pins']> => {
        if (asked) return { ok: true, pins: [] }
        asked = true
        return await new Promise((resolve) => { answer = resolve })
      })
      const lines = vi.spyOn(console, 'error').mockImplementation(() => {})
      const kept = createKeptInTheNode({ partitions: () => parts, pins, unpin: vi.fn(), ...NOTHING_ELSE_TO_ASK(dir) })
      const then = vi.fn()
      kept.afterOwed(then)
      await vi.advanceTimersByTimeAsync(9_000)
      expect(then).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1_500)
      expect(then).toHaveBeenCalledTimes(1)
      expect(lines.mock.calls.map((call) => String(call[0])).join('\n')).toContain('gave up')
      answer({ ok: true, pins: [] })
      await vi.advanceTimersByTimeAsync(100)
      expect(parts.owed().list()).toEqual([SITE])
      expect(then).toHaveBeenCalledTimes(1)
      lines.mockRestore()
    } finally {
      vi.useRealTimers()
    }
  })

  it('lets requests through at once while the store is stopped, and keeps the debt', () => {
    const dir = fresh()
    seed(dir, NEWER)
    const parts = opened(dir)
    parts.owed().add(SITE)
    const { pins, unpin } = node()
    const kept = createKeptInTheNode({ partitions: () => parts, pins, unpin, ...NOTHING_ELSE_TO_ASK(dir) })
    const then = vi.fn()
    kept.afterOwed(then)
    expect(then).toHaveBeenCalledTimes(1)
    expect(pins).not.toHaveBeenCalled()
    expect(parts.owed().list()).toEqual([SITE])
  })
})
