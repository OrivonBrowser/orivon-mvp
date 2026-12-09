import { describe, expect, it } from 'vitest'
import { createPublishPort } from '../publish-port.js'
import { LISTEN, LISTENING, PUNCHING, world } from './publish-port-rig.test-helpers.js'

/** The page asks the router before it reads the options of a start (`settle`), so the start is the way the answer asks. */
describe('a start that asks the router first', () => {
  it('listens on the port the router mapped', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    const settled = port.settle()
    w.router.answer({ state: 'mapped', port: LISTEN })
    await settled
    expect(w.router.opened).toEqual([LISTEN])
    expect(port.options()).toEqual(LISTENING)
    expect(port.via()).toBe('port')
  })

  it('punches a hole from a second port when the router maps none and the build can', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    const settled = port.settle()
    w.router.answer({ state: 'none' })
    await settled
    expect(port.options()).toEqual(PUNCHING)
    expect(port.via()).toBe('punch')
  })

  it('listens on the port when the router maps none and the build cannot punch', async () => {
    const w = world()
    w.settings.held = true
    w.settings.punches = false
    const port = createPublishPort(w.deps)
    const settled = port.settle()
    w.router.answer({ state: 'none' })
    await settled
    expect(port.options()).toEqual(LISTENING)
  })

  it('gives the node no port at all when the router is not asked (no grant, or a tunnel): the answer `off`', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    const settled = port.settle()
    w.router.answer({ state: 'off' })
    await settled
    expect(port.options()).toEqual({})
    expect(port.via()).toBe('none')
  })

  it('asks nothing while the page\'s choice is off', async () => {
    const w = world()
    w.settings.held = true
    w.settings.open = false
    const port = createPublishPort(w.deps)
    await port.settle()
    expect(w.router.opened).toEqual([])
    expect(port.options()).toEqual({})
  })

  it('does not reject when the router cannot be asked', async () => {
    const w = world({ mapper: { ...world().deps.mapper, open: async () => { throw new Error('denied') } } })
    w.settings.held = true
    const port = createPublishPort(w.deps)
    await expect(port.settle()).resolves.toBeUndefined()
  })
})
