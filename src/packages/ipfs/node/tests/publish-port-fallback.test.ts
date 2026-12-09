// When the node says punching cannot work, the browser has it listen on the port again, so a port the person forwards by hand still serves: once per
// cause, for the rest of the run, and never in a way that sends the node back and forth between the two.

import { describe, expect, it } from 'vitest'
import { PUNCH_FAILURES } from '../../../../protocols/ipfs-node/reach.js'
import { createPublishPort } from '../publish-port.js'
import { LISTEN, LISTENING, PUNCHING, world } from './publish-port-rig.test-helpers.js'

/** A node that runs and was started to punch: the router said it maps none. */
function punching (): ReturnType<typeof world> & { port: ReturnType<typeof createPublishPort> } {
  const w = world()
  w.settings.held = true
  w.node.state = 'ready'
  const port = createPublishPort(w.deps)
  port.options()
  w.router.answer({ state: 'none' })
  expect(w.node.recycles).toBe(1)
  expect(port.options()).toEqual(PUNCHING)
  return { ...w, port }
}

describe.each(PUNCH_FAILURES)('a node that punches says %s', (cause) => {
  it('is started again to listen on the port, once, and says so', () => {
    const w = punching()
    expect(w.port.punchFailed(cause)).toBe(true)
    expect(w.node.recycles).toBe(2)
    expect(w.port.options()).toEqual(LISTENING)
    expect(w.port.via()).toBe('port')
    expect(w.port.fellBack()).toBe(cause)
  })

  it('does not start the node again for the same word a second time, and does not start it to punch again', () => {
    const w = punching()
    expect(w.port.punchFailed(cause)).toBe(true)
    expect(w.port.punchFailed(cause)).toBe(false)
    w.port.options()
    expect(w.port.punchFailed(cause)).toBe(false)
    expect(w.node.recycles).toBe(2)
  })

  it('does not start the node to punch again when the router says it maps none again, and not after publishing stopped and began again', async () => {
    const w = punching()
    w.port.punchFailed(cause)
    w.port.options()
    w.router.answer({ state: 'none' })
    expect(w.node.recycles).toBe(2)
    expect(w.port.options()).toEqual(LISTENING)
    await w.port.stop()
    w.settings.held = true
    w.port.options()
    w.router.answer({ state: 'not-public' })
    expect(w.port.options()).toEqual(LISTENING)
    expect(w.node.recycles).toBe(2)
    expect(w.port.fellBack()).toBe(cause)
  })

  it('keeps the word when what is published ends and begins again, so the node is not started to punch in the same run', () => {
    const w = punching()
    w.port.punchFailed(cause)
    w.port.options()
    w.settings.held = false
    w.port.changed()
    expect(w.port.options()).toEqual({})
    w.settings.held = true
    w.port.options()
    w.router.answer({ state: 'none' })
    expect(w.port.options()).toEqual(LISTENING)
    expect(w.port.via()).toBe('port')
    expect(w.port.fellBack()).toBe(cause)
    expect(w.node.recycles).toBe(2)
  })

  it('lets a later router answer that it maps the port win: the node keeps listening and is not started again', () => {
    const w = punching()
    w.port.punchFailed(cause)
    w.port.options()
    w.router.answer({ state: 'mapped', port: LISTEN })
    expect(w.node.recycles).toBe(2)
    expect(w.port.options()).toEqual(LISTENING)
    expect(w.port.via()).toBe('port')
  })

  it('does not start a node that is on its way back to listening a third time because the router answers meanwhile', () => {
    const w = punching()
    w.port.punchFailed(cause)
    w.router.answer({ state: 'mapped', port: LISTEN })
    w.router.answer({ state: 'none' })
    expect(w.node.recycles).toBe(2)
  })

  it('says a hole is no longer punched in this run, for the sheet that asks for the yes', () => {
    const w = punching()
    expect(w.port.punchable()).toBe(true)
    w.port.punchFailed(cause)
    expect(w.port.punchable()).toBe(false)
  })

  it('does not take the node\'s reach for settled until it has run again with the port, then settles as ever', () => {
    const w = punching()
    w.port.options()
    w.clock.advance(120_000)
    expect(w.port.settled()).toBe(true)
    w.port.punchFailed(cause)
    w.clock.advance(120_000)
    expect(w.port.settled()).toBe(false)
    w.port.options()
    expect(w.port.settled()).toBe(false)
    w.clock.advance(119_999)
    expect(w.port.settled()).toBe(false)
    w.clock.advance(1)
    expect(w.port.settled()).toBe(true)
  })

  it('starts a node that is asked to start by a yes after the fall back as it was left, without starting it again', async () => {
    const w = punching()
    w.port.punchFailed(cause)
    w.port.options()
    await w.port.yes()
    expect(w.node.ensures).toBe(1)
    expect(w.node.restarts).toBe(0)
  })

  it('is left alone by a node that was not started to punch: its word is another start\'s', () => {
    const w = world()
    w.settings.held = true
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    expect(port.punchFailed(cause)).toBe(false)
    expect(w.node.recycles).toBe(0)
    expect(port.fellBack()).toBe('none')
    w.router.answer({ state: 'none' })
    expect(w.node.recycles).toBe(1)
    expect(port.options()).toEqual(PUNCHING)
  })

  it('is left alone while the node follows a tunnel, which punches nowhere', () => {
    const w = world()
    w.settings.held = true
    w.settings.tunnel = true
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    expect(port.punchFailed(cause)).toBe(false)
    expect(w.node.recycles).toBe(0)
  })

  it('is left alone when nothing is published any more: the next start listens or punches as the router then says', async () => {
    const w = punching()
    w.settings.held = false
    w.port.changed()
    expect(w.port.options()).toEqual({})
    expect(w.port.punchFailed(cause)).toBe(false)
    expect(w.port.fellBack()).toBe('none')
    w.settings.held = true
    expect(w.port.options()).toEqual(LISTENING)
  })

  it('remembers the word when the node is off, so the next start listens, and starts nothing', () => {
    const w = punching()
    w.node.state = 'off'
    expect(w.port.punchFailed(cause)).toBe(false)
    expect(w.node.recycles).toBe(1)
    expect(w.port.fellBack()).toBe(cause)
    expect(w.port.options()).toEqual(LISTENING)
  })

  it('does not hold the settle open for a node that is off and so will not start again by itself', () => {
    const w = punching()
    w.node.state = 'off'
    w.port.punchFailed(cause)
    w.clock.advance(120_000)
    expect(w.port.settled()).toBe(true)
  })
})

describe('after one cause has sent the node back to listening', () => {
  it('does not start the node again for the other cause either: no loop between the two modes', () => {
    const w = punching()
    expect(w.port.punchFailed('symmetric-nat')).toBe(true)
    w.port.options()
    expect(w.port.punchFailed('no-public-relay')).toBe(false)
    expect(w.node.recycles).toBe(2)
    expect(w.port.fellBack()).toBe('symmetric-nat')
  })

  it('starts the node again once when both words come before it has restarted', () => {
    const w = punching()
    expect(w.port.punchFailed('no-public-relay')).toBe(true)
    expect(w.port.punchFailed('symmetric-nat')).toBe(false)
    expect(w.node.recycles).toBe(2)
    expect(w.port.fellBack()).toBe('no-public-relay')
  })

  it('names the first cause in the report', () => {
    const w = punching()
    w.port.punchFailed('no-public-relay')
    w.port.options()
    w.port.punchFailed('symmetric-nat')
    expect(w.port.fellBack()).toBe('no-public-relay')
  })
})

describe('a build that cannot punch, or a node that never did', () => {
  it('has no word to act on and says none was fallen back from', () => {
    const w = world()
    w.settings.held = true
    w.settings.punches = false
    w.node.state = 'ready'
    const port = createPublishPort(w.deps)
    port.options()
    w.router.answer({ state: 'none' })
    expect(port.punchFailed('symmetric-nat')).toBe(false)
    expect(port.fellBack()).toBe('none')
    expect(w.node.recycles).toBe(0)
  })

  it('says none before anything is heard', () => {
    expect(createPublishPort(world().deps).fellBack()).toBe('none')
  })
})
