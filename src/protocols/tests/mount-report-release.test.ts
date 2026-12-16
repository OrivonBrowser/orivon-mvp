// A mounted site outlives the load that mounted it, so it must not keep that load's progress alive.
import { describe, expect, it } from 'vitest'
import { collectGarbage } from '@orivon/shim/tests/support/collect-garbage.js'
import { buildSite } from '../../../test/apps/swarm-gateway/encode.mjs'
import type { MountedSite } from '../resolution/providers.js'
import type { StepReport } from '../resolution/progress.js'
import type { NameRecord } from '../resolution/records.js'
import { createIpfsGatherer } from '../../packages/ipfs/library/gatherer.js'
import { memorySequenceStore } from '../../packages/ipfs/library/ipns.js'
import { buildDag, fakeGateways } from '../../packages/ipfs/library/tests/dag.test-helpers.js'
import { createSwarmGatherer } from '../../packages/swarm/library/gatherer.js'
import { referenceCid } from '../../packages/swarm/library/reference.js'
import { A, fakeSwarm } from '../../packages/swarm/library/tests/swarm.test-helpers.js'
import { createRecordSource } from '../verifier-host/record-source.js'
import { ipfsContent, swarmContent } from '../resolution/tests/content-pointers.test-helpers.js'

const provenance = { via: 'chain', block: 7, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const

/** Mounts with a report that holds a marker, and hands back the site and a weak reference to that marker: nothing else holds the report. */
async function mountedWith (mount: (report: StepReport) => Promise<Pick<MountedSite, 'ddoc'>>): Promise<{ site: Pick<MountedSite, 'ddoc'>, marker: WeakRef<object> }> {
  const marker = { held: true }
  const site = await mount(() => { void marker.held })
  return { site, marker: new WeakRef(marker) }
}

async function expectReleased (made: { site: Pick<MountedSite, 'ddoc'>, marker: WeakRef<object> }): Promise<void> {
  await collectGarbage()
  expect(made.marker.deref()).toBeUndefined()
  // The site is still in use after the collection: only the load's report is let go.
  expect(made.site.ddoc().status).not.toBe('failed')
}

describe('a mounted site holds nothing of the load that mounted it', () => {
  it('for IPFS', async () => {
    const dag = await buildDag({ 'index.html': '<h1>site</h1>' })
    const gatherer = createIpfsGatherer({ fetch: fakeGateways(dag.blocks).fetch, gateways: ['https://a.gateway'], resolveTxt: async () => [], ipnsSequences: memorySequenceStore() })
    const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(dag.root.toString()), provenance }
    await expectReleased(await mountedWith(async (report) => await gatherer.mount('vitalik.eth', [record], undefined, 'site', { report, fallback: true })))
  })

  it('for Swarm', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': '<h1>home</h1>' }, store)
    const gatherer = createSwarmGatherer({ fetch: fakeSwarm(store).fetch, endpoints: [A], feedIndexes: { highest: () => undefined, record: () => {} } })
    const record: NameRecord = { type: 'contenthash', pointer: swarmContent(referenceCid(root)), provenance }
    await expectReleased(await mountedWith(async (report) => await gatherer.mount('site.eth', [record], undefined, 'site', { report })))
  })

  it('for a web server', async () => {
    const source = createRecordSource({
      row: 'https',
      transport: {
        fetch: async () => new Response('run()'),
        directFetch: async () => { throw new Error('directFetch must not be called') },
        resolveHost: async () => ['93.184.216.34'],
        direct: false
      }
    })
    const record: NameRecord = { type: 'https', pointer: { kind: 'url', scheme: 'https', url: 'https://site.example' }, provenance: { via: 'fixture' } }
    await expectReleased(await mountedWith(async (report) => await source.mount('site.eth', [record], undefined, undefined, { report })))
  })
})
