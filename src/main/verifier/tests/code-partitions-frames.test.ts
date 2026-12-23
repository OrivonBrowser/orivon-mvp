// A site framed inside another runs as its own origin's principal, the one its own tab uses (the broker takes each call's principal from the frame's own URL), so a Delete of the page that framed it
// reaches none of what it kept: not its partitions, whose retired stamps are what a node's page lets go of, and not its Swarm feed keys. Each reader of the Delete's list of principals is run here against a page whose frame kept and read.
import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { partitionOnRoute, partitionStoreKey } from '../../../protocols/verifier-host/partition-key.js'
import { createCodeFilesForgetter, createOriginProfileForgetter } from '../code-files-forget.js'
import { CodePartitions, everyPartition, codePartition } from '../code-partitions.js'
import { knownTunnels } from '../../route/tunnel-keys.js'

const PAGE = 'https://page.example'
const FRAME = 'https://hframed.bzz.orivon'
const SALT = 'a'.repeat(64)
const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(join(dir, '..'), { recursive: true, force: true }) })

/** A page that framed a content origin, which kept files and read Swarm content while framed and which an earlier version recorded as having announced a root (the file holds that list as it wrote it); the page itself kept files too. */
function framed (): { readonly parts: CodePartitions, readonly dir: string } {
  const dir = join(mkdtempSync(join(tmpdir(), 'orivon-code-frames-')), 'verifier')
  dirs.push(dir)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'code-partitions.json'), JSON.stringify({ version: 1, announced: [FRAME] }))
  const parts = new CodePartitions(dir, () => SALT)
  parts.noteKept(PAGE)
  parts.noteKept(FRAME, PAGE)
  parts.noteRead(FRAME, PAGE)
  return { parts, dir }
}
/** The principals the file lists as having announced a root. */
const announcedIn = (dir: string): string[] => (JSON.parse(readFileSync(join(dir, 'code-partitions.json'), 'utf8')) as { announced: string[] }).announced

/** Every stamp the browser tells of for the spaces of `principal`, in each partition, on the direct route and on each tunnel's: what a node's page lets go of when it is told of the retirement. */
function stampsOf (principal: string): Set<string> {
  const stamps = new Set<string>()
  for (const profile of everyPartition()) for (const route of ['direct', ...knownTunnels()] as const) stamps.add(partitionStoreKey(SALT, partitionOnRoute(route, codePartition(principal, 0, profile))))
  return stamps
}

describe('a frame\'s kept files, when the page that framed it is deleted', () => {
  it('lists the frame for no step of the Delete: the page\'s own principal is the only one the page\'s origin runs', () => {
    const { parts } = framed()
    expect(parts.principalsOf(PAGE)).toEqual([PAGE])
    expect(parts.principalsOf(FRAME)).toEqual([FRAME])
  })

  it('keeps its partitions, the stamps it is told of and its record, while the page\'s own are retired', async () => {
    const { parts, dir } = framed()
    const told: string[] = []
    parts.onRetired = (stamp) => { told.push(stamp) }
    const forget = createCodeFilesForgetter({ partitions: () => parts })
    for (const principal of parts.principalsOf(PAGE)) await forget(principal)
    for (const profile of everyPartition()) {
      expect(parts.generationOf(FRAME, profile)).toBe(0)
      expect(parts.generationOf(PAGE, profile)).toBe(1)
    }
    expect(told.length).toBeGreaterThan(0)
    expect(new Set(told)).toEqual(stampsOf(PAGE))
    expect([parts.hasKept(FRAME), announcedIn(dir).includes(FRAME), parts.hasRead(FRAME)]).toEqual([true, true, true])
    expect(parts.hasKept(PAGE)).toBe(false)
  })

  it('keeps them too when the page\'s separate storage in one profile is removed', async () => {
    const { parts } = framed()
    const told: string[] = []
    parts.onRetired = (stamp) => { told.push(stamp) }
    await createOriginProfileForgetter({ partitions: () => parts })(PAGE, 'socks5')
    expect(parts.generationOf(PAGE, 'socks5')).toBe(1)
    expect(everyPartition().map((profile) => parts.generationOf(FRAME, profile))).toEqual(everyPartition().map(() => 0))
    expect(told.some((stamp) => stampsOf(FRAME).has(stamp))).toBe(false)
  })

  it('is retired by its own Delete, which lists it and nothing of the page', async () => {
    const { parts } = framed()
    const told: string[] = []
    parts.onRetired = (stamp) => { told.push(stamp) }
    const forget = createCodeFilesForgetter({ partitions: () => parts })
    for (const principal of parts.principalsOf(FRAME)) await forget(principal)
    expect(new Set(told)).toEqual(stampsOf(FRAME))
    expect(parts.generationOf(FRAME)).toBe(1)
    expect(parts.hasKept(FRAME)).toBe(false)
    expect(parts.hasKept(PAGE)).toBe(true)
  })
})
