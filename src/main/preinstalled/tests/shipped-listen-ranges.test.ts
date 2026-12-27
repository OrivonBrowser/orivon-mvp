// The listen ranges the packages of the build declare are data of the build. An install does not compare ranges, so two packages of the build that declared one port would race for it at run
// time and the one that lost would fail to start for good: this keeps the ranges of the packages the build lists apart. It states nothing of a package an outside integration or a
// person adds, and a package's own integrations may share a range.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import type { PacketContent } from '../../shipped-bundle/packet.js'
import { listenRangesOf } from '../../verifier/page-node.js'

/** What the package declares. */
async function declarationsOf (name: string): Promise<readonly Integration[]> {
  const { packet } = await import(`../../../packages/${name}/packet.ts`) as { readonly packet: PacketContent }
  return (JSON.parse(packet.manifest([])) as { readonly integrations?: readonly Integration[] }).integrations ?? []
}

/** The ranges every integration a package declares lists in `tcp.listen`, as written. */
const rangesOf = async (name: string): Promise<ReadonlyArray<{ readonly lo: number, readonly hi: number }>> => (await declarationsOf(name)).flatMap((declaration) => listenRangesOf(declaration))

/** The loopback ports the package dials itself among those it listens on: where its node and the reader beside it meet. */
async function metAt (name: string): Promise<readonly number[]> {
  const declarations = await declarationsOf(name)
  const dialled = declarations.flatMap((declaration) => declaration.capabilities?.net?.tcp?.connect ?? []).flatMap((pattern) => /^(?:localhost|127\.0\.0\.1):(\d+)$/.exec(pattern)?.[1] ?? []).map(Number)
  const ranges = declarations.flatMap((declaration) => listenRangesOf(declaration))
  return [...new Set(dialled)].filter((port) => ranges.some(({ lo, hi }) => port >= lo && port <= hi))
}

describe('the listen ranges the packages of the build declare', () => {
  it('are found for at least one package, so the check below reads something', async () => {
    const found = await Promise.all(PREINSTALLED_PACKETS.map(async ({ name }) => (await rangesOf(name)).length))
    expect(found.some((count) => count > 0)).toBe(true)
  })

  it('never overlap between two packages', async () => {
    const claims = (await Promise.all(PREINSTALLED_PACKETS.map(async ({ name }) => (await rangesOf(name)).map((range) => ({ name, ...range }))))).flat()
    const overlaps = claims.flatMap((one, at) => claims.slice(at + 1).filter((other) => other.name !== one.name && one.lo <= other.hi && other.lo <= one.hi).map((other) => `${one.name} ${String(one.lo)}-${String(one.hi)} with ${other.name} ${String(other.lo)}-${String(other.hi)}`))
    expect(overlaps).toEqual([])
  })

  it('name alone each port a package dials itself, so its listener can move when another program holds the port, which one in a range does not', async () => {
    const met = await Promise.all(PREINSTALLED_PACKETS.map(async ({ name }) => ({ name, ports: await metAt(name), ranges: await rangesOf(name) })))
    expect(met.filter(({ ports }) => ports.length > 0).map(({ name }) => name)).toEqual(expect.arrayContaining(['ipfs', 'swarm']))
    expect(met.flatMap(({ name, ports, ranges }) => ports.filter((port) => !ranges.some(({ lo, hi }) => lo === port && hi === port)).map((port) => `${name} ${String(port)}`))).toEqual([])
  })
})
