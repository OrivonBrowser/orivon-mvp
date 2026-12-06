import { describe, expect, it, vi } from 'vitest'
import { tourFixture } from '@orivon/shim/wasi-p2/tests/support/component-fixture.js'
import { glueFromOrigin } from '../glue-import.js'
import { loadComponentFrom } from '../../../../protocols/local-node/component-source.js'

const instantiate = (): void => {}

describe('the node\'s glue in the page', () => {
  it('is imported from the URL the bundle serves it at, named by its file, and never from a data: URL', async () => {
    const load = vi.fn(async () => ({ instantiate }))
    const seam = glueFromOrigin((file) => `https://swarm.test/${file}`, load)
    expect(await seam('the glue text the loader checked', 'swarm-node.js')).toBe(instantiate)
    expect(load).toHaveBeenCalledExactlyOnceWith('https://swarm.test/swarm-node.js')
  })

  it.each([[{}], [null], [{ instantiate: 'not a function' }]])('refuses a file that exports no `instantiate` (%j)', async (module) => {
    await expect(glueFromOrigin(() => 'https://swarm.test/swarm-node.js', async () => module)('', 'swarm-node.js')).rejects.toThrow(/does not export `instantiate`/)
  })

  it('is the way the loader takes the glue when the page gives it: the checked file is read, and the module comes from the origin, not from a data: import', async () => {
    const read = vi.fn(async () => new TextEncoder().encode(tourFixture().glue))
    const loaded: string[] = []
    const seam = glueFromOrigin((file) => `https://swarm.test/${file}`, async (url) => { loaded.push(url); return { instantiate: async () => ({ 'wasi:cli/run@0.2.0': { run: async () => {} } }) } })
    await loadComponentFrom(read, 'swarm-node', {}, { instantiate: seam })
    expect(read).toHaveBeenCalledWith('swarm-node.js')
    expect(loaded).toEqual(['https://swarm.test/swarm-node.js'])
  })
})
