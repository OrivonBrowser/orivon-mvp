import { describe, expect, it } from 'vitest'
import { createSwarmGatherer } from '../gatherer.js'
import { referenceCid } from '../reference.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { A, fakeSwarm, text } from './swarm.test-helpers.js'
import { swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'
import { concat } from 'viem'

async function mount (options: { errorDocument?: string }) {
  const store = new Map<string, Uint8Array>()
  const root = buildSite({ 'index.html': 'home', 'oops.html': 'no such page' }, store, options)
  const gatherer = createSwarmGatherer({ fetch: fakeSwarm(store).fetch, endpoints: [A], feedIndexes: { highest: () => undefined, record: () => {} } })
  return await gatherer.mount('site.eth', [{ type: 'contenthash', pointer: swarmContent(referenceCid(root)), provenance: { via: 'fixture' } }])
}

describe('a Swarm site and a path it does not have', () => {
  it('sends the error document it names, with 404 and no range', async () => {
    const file = await (await mount({ errorDocument: 'oops.html' })).open('/missing/page', { start: 1, end: 2 })
    const parts: Uint8Array[] = []
    for await (const part of file.body) parts.push(part)
    expect(file).toMatchObject({ status: 404, servedPath: '/oops.html', rewritten: true })
    expect(text(concat(parts))).toBe('no such page')
  })

  it('is not found without one, or when the one it names is not there', async () => {
    await expect((await mount({})).open('/missing')).rejects.toMatchObject({ failure: 'not-found' })
    await expect((await mount({ errorDocument: 'gone.html' })).open('/missing')).rejects.toMatchObject({ failure: 'not-found' })
  })
})
