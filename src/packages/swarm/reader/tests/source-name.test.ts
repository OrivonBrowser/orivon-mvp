// The words a load of a Swarm site shows for the node: the package's own row gives its reader the name of the node (`SWARM_SOURCE_NAME`), so the progress of a page load, its first line and the
// count that ends it name "Orivon's Swarm node", the name the row wears in the load order, and never a default the gatherer would use for a node with no name.
import { describe, expect, it } from 'vitest'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { referenceCid } from '../../../../protocols/swarm/reference.js'
import { A, fakeSwarm } from '../../../../protocols/swarm/tests/swarm.test-helpers.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { SWARM_SOURCE_NAME } from '../../integration/declaration.js'
import { createReader } from '../row.js'
import { swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const recordFor = (reference: string): NameRecord => ({ type: 'contenthash', pointer: swarmContent(referenceCid(reference)), provenance: { via: 'chain', block: 100, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } })

describe('the Swarm package\'s reader naming its node in the progress of a load', () => {
  it('names the node the way the package\'s row does, in the first line and the last count', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': '<h1>home</h1>' }, store)
    const swarm = fakeSwarm(store)
    const reader = createReader({ fetch: swarm.fetch, feedIndexes: { highest: () => undefined, record: () => {} }, endpoint: A })
    const lines: string[] = []
    await reader.gatherer.mount('site.eth', [recordFor(root)], undefined, 'site', { report: (line) => { lines.push(line) } })
    expect(SWARM_SOURCE_NAME).toBe("Orivon's Swarm node")
    expect(lines[0]).toBe(`Reading the site's index from ${SWARM_SOURCE_NAME}`)
    expect(lines.at(-1)).toMatch(new RegExp(`^${SWARM_SOURCE_NAME}: .+, \\d+ chunks? checked$`, 'u'))
  })
})
