// What the Swarm package lets go of when the browser retires a space: the chunks its reader kept for it and the mounts made under it, whether the pages were running when the space was retired
// or asleep (the one sender, `main/integration-host/forget-sender.ts`, tells a host what it missed at its next start), and never what another space kept.
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { Principal } from '../../../../broker/policy/principal.js'
import { createForgetSender } from '../../../../main/integration-host/forget-sender.js'
import { referenceCid } from '../../../../protocols/swarm/reference.js'
import { A, fakeSwarm, text } from '../../../../protocols/swarm/tests/swarm.test-helpers.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { createGet } from '../../integration/read.js'
import { createReader, createSwarmRow } from '../row.js'

const SWARM = 'integration:orivon.swarm' as Principal
const FILES = { 'index.html': '<h1>home</h1>', 'docs/guide.html': '<h1>guide</h1>' }

function world () {
  const store = new Map<string, Uint8Array>()
  const root = buildSite(FILES, store)
  const swarm = fakeSwarm(store)
  const feeds = { highest: () => undefined, record: () => {} }
  return { root, swarm, feeds }
}

const context = (partition: string | undefined): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, progress: () => {}, ...(partition === undefined ? {} : { partition }) }) as unknown as IntegrationCallContext

function getter (over: ReturnType<typeof world>) {
  const reader = createReader({ fetch: over.swarm.fetch, feedIndexes: over.feeds, endpoint: A })
  const get = createGet({ ensure: async () => {}, touch: () => {}, reader, refusal: (reason) => new Error(reason), limit: (reason) => new Error(reason), unavailable: (words) => new Error(words) })
  return { reader, read: async (partition: string | undefined) => text(await get(context(partition), over.root, '/index.html')) }
}

describe('the Swarm package letting go of the spaces the browser retired', () => {
  it('asks the node again for what a retired space read, and keeps what the others read', async () => {
    const over = world()
    const { reader, read } = getter(over)
    expect(await read('space-one')).toBe('<h1>home</h1>')
    expect(await read('space-two')).toBe('<h1>home</h1>')
    const asked = over.swarm.requests.length
    await read('space-one')
    await read('space-two')
    expect(over.swarm.requests).toHaveLength(asked)
    reader.forget(['space-one'])
    await read('space-two')
    expect(over.swarm.requests).toHaveLength(asked)
    await read('space-one')
    expect(over.swarm.requests.length).toBeGreaterThan(asked)
  })

  it('hears a space retired while its host slept at the host\'s next start, and only the spaces the host was handed', async () => {
    const over = world()
    const { reader, read } = getter(over)
    const sender = createForgetSender()
    await read('space-one')
    await read('space-two')
    sender.handed(SWARM, 'space-one')
    // No host of the package runs: nothing can be told, and the sender holds what it owes.
    sender.retired(['space-one', 'space-two'])
    const asked = over.swarm.requests.length
    await read('space-one')
    expect(over.swarm.requests).toHaveLength(asked)
    sender.attach(SWARM, (spaces) => { reader.forget(spaces); return true })
    await read('space-two')
    expect(over.swarm.requests).toHaveLength(asked)
    await read('space-one')
    expect(over.swarm.requests.length).toBeGreaterThan(asked)
  })

  it('drops the mounts made under a retired space, so a read of one is refused, and keeps another space\'s', async () => {
    const over = world()
    const row = createSwarmRow({ fetch: over.swarm.fetch, feedIndexes: over.feeds, endpoint: A })
    const cid = referenceCid(over.root)
    const mounted = async (partition: string): Promise<string> => {
      const answer = await row.mount(context(undefined), 'bzz', cid, partition) as { mountId: string | null }
      expect(answer.mountId).not.toBeNull()
      return answer.mountId ?? ''
    }
    const one = await mounted('space-one')
    const two = await mounted('space-two')
    const read = async (id: string): Promise<unknown> => await row.read(context(undefined), id, '/index.html', '', 0, 100)
    expect(await read(one)).toMatchObject({ status: 200 })
    row.forget(['space-one'])
    await expect(read(one)).rejects.toThrow('not a mount of this protocol')
    expect(await read(two)).toMatchObject({ status: 200 })
  })

  it('throws nothing for a space it holds nothing of', () => {
    const over = world()
    const { reader } = getter(over)
    expect(() => { reader.forget(['never-read', '']) }).not.toThrow()
  })
})
