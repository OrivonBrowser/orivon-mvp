// A site framed inside another runs as its own origin's principal, the one its own tab uses (the broker takes each call's principal from the frame's own URL), so a Delete of the page that framed it
// reaches none of what it kept: not its pins, not its partitions, not its Swarm feed keys. Each reader of the Delete's list of principals is run here against a page whose frame kept and read.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createCodeFilesForgetter, createOriginProfileForgetter } from '../code-files-forget.js'
import { CodePartitions, EVERY_PARTITION } from '../code-partitions.js'
import type { Profile } from '../../route/site-partition.js'

const PAGE = 'https://page.example'
const FRAME = 'https://hframed.bzz.orivon'
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

/** A page that framed a content origin, which kept files and read Swarm content while framed and which an earlier version recorded as having announced a root (the file holds that list as it wrote it); the page itself kept files too. */
function framed (): { readonly parts: CodePartitions, readonly dir: string } {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-frames-')), 'verifier')
  dirs.push(dir)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ version: 1, announced: [FRAME] }))
  const parts = new CodePartitions(dir, () => 'a'.repeat(64))
  parts.noteKept(PAGE)
  parts.noteKept(FRAME, PAGE)
  parts.noteRead(FRAME, PAGE)
  return { parts, dir }
}
/** The principals the file lists as having announced a root. */
const announcedIn = (dir: string): string[] => (JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { announced: string[] }).announced

/** A node that holds one pin for each principal and partition until it is let go of. */
function node (): { readonly pins: Mock<(principal: string, profile: Profile | undefined) => Promise<HostReplies['ipfs-pins']>>, readonly unpin: Mock<(principal: string, profile: Profile | undefined) => Promise<HostReplies['ipfs-pin']>> } {
  const gone = new Set<string>()
  const keyOf = (principal: string, profile: Profile | undefined): string => `${principal}|${profile ?? ''}`
  return {
    pins: vi.fn(async (principal, profile) => ({ ok: true, pins: gone.has(keyOf(principal, profile)) ? [] : [{ cid: `bafy-${keyOf(principal, profile)}` }] })),
    unpin: vi.fn(async (principal, profile) => { gone.add(keyOf(principal, profile)); return { ok: true, pin: { cid: 'x' } } })
  }
}

describe('a frame\'s kept files, when the page that framed it is deleted', () => {
  it('lists the frame for no step of the Delete: the page\'s own principal is the only one the page\'s origin runs', () => {
    const { parts } = framed()
    expect(parts.principalsOf(PAGE)).toEqual([PAGE])
    expect(parts.principalsOf(FRAME)).toEqual([FRAME])
  })

  it('keeps its pins, its partitions and its record, while the page\'s own are let go of and retired', async () => {
    const { parts, dir } = framed()
    const { pins, unpin } = node()
    const forget = createCodeFilesForgetter({ partitions: () => parts, pins, unpin })
    for (const principal of parts.principalsOf(PAGE)) await forget(principal)
    for (const call of [...pins.mock.calls, ...unpin.mock.calls]) expect(call[0]).not.toBe(FRAME)
    expect(unpin).toHaveBeenCalled()
    for (const profile of EVERY_PARTITION) {
      expect(parts.generationOf(FRAME, profile)).toBe(0)
      expect(parts.generationOf(PAGE, profile)).toBe(1)
    }
    expect([parts.hasKept(FRAME), announcedIn(dir).includes(FRAME), parts.hasRead(FRAME)]).toEqual([true, true, true])
    expect(parts.hasKept(PAGE)).toBe(false)
  })

  it('keeps them too when the page\'s separate storage in one profile is removed', async () => {
    const { parts } = framed()
    const { pins, unpin } = node()
    await createOriginProfileForgetter({ partitions: () => parts, pins, unpin })(PAGE, 'socks5')
    for (const call of [...pins.mock.calls, ...unpin.mock.calls]) expect(call[0]).not.toBe(FRAME)
    expect(parts.generationOf(PAGE, 'socks5')).toBe(1)
    expect(EVERY_PARTITION.map((profile) => parts.generationOf(FRAME, profile))).toEqual(EVERY_PARTITION.map(() => 0))
  })

  it('is let go of by its own Delete, which lists it and nothing of the page', async () => {
    const { parts } = framed()
    const { pins, unpin } = node()
    const forget = createCodeFilesForgetter({ partitions: () => parts, pins, unpin })
    for (const principal of parts.principalsOf(FRAME)) await forget(principal)
    expect(unpin.mock.calls.every((call) => call[0] === FRAME)).toBe(true)
    expect(unpin).toHaveBeenCalled()
    expect(parts.generationOf(FRAME)).toBe(1)
    expect(parts.hasKept(FRAME)).toBe(false)
    expect(parts.hasKept(PAGE)).toBe(true)
  })
})
