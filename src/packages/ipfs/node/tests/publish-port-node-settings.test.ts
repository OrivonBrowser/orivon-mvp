import { describe, expect, it } from 'vitest'
import { createPublishPort } from '../publish-port.js'
import { LISTEN, world } from './publish-port-rig.test-helpers.js'

/** What the node's settings and the page's choice do to the publishing decision: each change is a call of `changed`, which the page makes when the choice or the announce setting moves. */
describe('the settings the page holds, and the router', () => {
  it('asks no router for a port when settings change and nobody published: no yes, nothing held', () => {
    const w = world()
    const port = createPublishPort(w.deps)
    for (let change = 0; change < 6; change++) port.changed()
    expect(w.router.opened).toEqual([])
  })

  it('asks no router for a port while the page\'s own choice is off, and even after the person said yes to publishing', async () => {
    const w = world()
    w.settings.open = false
    const port = createPublishPort(w.deps)
    await port.yes()
    port.changed()
    port.changed()
    expect(w.router.opened).toEqual([])
    expect(port.options()).toEqual({})
  })

  it('leaves the mapping to the choice: with it on and a yes said, turning announcing off lets go of the port', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    const said = port.yes()
    w.router.answer({ state: 'mapped', port: LISTEN })
    await said
    expect(w.router.opened).toHaveLength(1)
    w.settings.announcing = false
    port.changed()
    expect(w.router.current().state).toBe('off')
  })
})
