// The listen ranges the packages of the build declare are data of the build. An install does not compare ranges, so two packages of the build that declared one port would race for it at run
// time and the one that lost would fail to start for good: this keeps the ranges of the packages the build lists apart. It states nothing of a package an outside integration or a
// person adds, and a package's own integrations may share a range.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { PREINSTALLED_PACKETS } from '../../../packages/preinstalled.js'
import type { PacketContent } from '../../shipped-bundle/packet.js'
import { listenRangesOf } from '../../verifier/page-node.js'

/** The ranges every integration a package declares lists in `tcp.listen`, as written. */
async function rangesOf (name: string): Promise<ReadonlyArray<{ readonly lo: number, readonly hi: number }>> {
  const { packet } = await import(`../../../packages/${name}/packet.ts`) as { readonly packet: PacketContent }
  const { integrations = [] } = JSON.parse(packet.manifest([])) as { readonly integrations?: readonly Integration[] }
  return integrations.flatMap((declaration) => listenRangesOf(declaration))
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
})
