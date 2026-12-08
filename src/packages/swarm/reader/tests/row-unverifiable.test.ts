// What the Swarm row answers when the chunks it read fail the check their address names: the contract's `unverifiable`, at the mount and at a read, so the browser shows a page that says the
// content cannot be verified and never the page of a site that is not supported, which is what a refusal reads as.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { referenceCid } from '../../../../protocols/swarm/reference.js'
import { A, fakeSwarm } from '../../../../protocols/swarm/tests/swarm.test-helpers.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { createSwarmRow } from '../row.js'

const context = (): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, progress: () => {} }) as unknown as IntegrationCallContext

function world () {
  const store = new Map<string, Uint8Array>()
  const root = buildSite({ 'index.html': '<h1>home</h1>' }, store)
  const swarm = fakeSwarm(store)
  const row = createSwarmRow({ fetch: swarm.fetch, feedIndexes: { highest: () => undefined, record: () => {} }, endpoint: A })
  // The mount is asked for the address in its one canonical spelling.
  return { store, root, cid: referenceCid(root), swarm, row }
}

describe('the Swarm row answering bytes that fail their check', () => {
  it('answers a mount whose root chunk differs from its address as unverifiable, and not as a refusal', async () => {
    const { root, cid, swarm, row } = world()
    swarm.tamper(root)
    const answer = await row.mount(context(), 'bzz', cid, 'space-one')
    expect(answer).toMatchObject({ mountId: null, identity: null, problem: 'unverifiable', detail: expect.any(String) })
  })

  it('answers a read whose chunk differs from its address as unverifiable: a 502, no byte, and never a thrown error', async () => {
    const { store, cid, swarm, row } = world()
    const mounted = await row.mount(context(), 'bzz', cid, 'space-one') as { mountId: string | null }
    expect(mounted.mountId).not.toBeNull()
    const page = [...store].find(([, chunk]) => Buffer.from(chunk).includes('<h1>home</h1>'))
    if (page === undefined) throw new Error('no chunk of the fixture site carries its page')
    swarm.tamper(page[0])
    const answer = await row.read(context(), mounted.mountId, '/index.html', '', 0, 1_048_576)
    expect(answer).toMatchObject({ status: 502, size: null, end: true, problem: 'unverifiable', detail: expect.any(String) })
    expect((answer as { bytes: Uint8Array }).bytes).toHaveLength(0)
  })

  it('still answers a path the content does not hold as a bare 404', async () => {
    const { cid, row } = world()
    const mounted = await row.mount(context(), 'bzz', cid, 'space-one') as { mountId: string | null }
    expect(await row.read(context(), mounted.mountId, '/missing.html', '', 0, 1_048_576)).toMatchObject({ status: 404, end: true })
  })
})
