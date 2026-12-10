// What the publishing decision does once the router refused the port because the person took the grant back, and what one announce asks of a router: a start the node makes meanwhile is handed no port, a refused
// first ask leaves no grace behind, and an announce is one search of a router that maps nothing, not two.

import { describe, expect, it } from 'vitest'
import { createPublishPort } from '../publish-port.js'
import { LISTEN, PUNCHING, world } from './publish-port-rig.test-helpers.js'

describe('a router whose grant the person took back', () => {
  it('hands a node start no port, though the router once said it maps none: the start waits for the ask in hand, and reads no way meanwhile', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    const first = port.settle()
    w.router.answer({ state: 'none' })
    await first
    expect(port.options()).toEqual(PUNCHING)
    w.router.checkWith.reply = 'denied'
    await port.recheck()
    expect(port.denied()).toBe(true)
    // The node starts again: the ask a start makes reads `searching` at once and the refusal comes later.
    const again = port.settle()
    let waiting = true
    void again.then(() => { waiting = false })
    await Promise.resolve()
    await Promise.resolve()
    expect(waiting).toBe(true)
    expect(port.options()).toEqual({})
    expect(port.via()).toBe('none')
    w.router.refuse()
    await again
    expect(port.options()).toEqual({})
    expect(port.via()).toBe('none')
  })

  it('ends the grace a refused first ask opened: no later start or change asks the router for a port nobody announced', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    const checked = port.recheck()
    w.router.refuse()
    await checked
    expect(port.denied()).toBe(true)
    expect(w.router.opened).toEqual([LISTEN])
    expect(port.port()).toBeUndefined()
    port.changed()
    await port.settle()
    expect(port.options()).toEqual({})
    expect(w.router.opened).toEqual([LISTEN])
  })

  it('asks a refused router no second time when the node holds something: what is held keeps the port wanted, the grace does not', async () => {
    const w = world()
    w.settings.held = true
    const port = createPublishPort(w.deps)
    const checked = port.recheck()
    w.router.refuse()
    await checked
    expect(port.denied()).toBe(true)
    expect(w.router.opened).toEqual([LISTEN])
  })
})

describe('what one announce asks of the router', () => {
  it('is one search of a router that maps nothing, whether the check is the first ask of the run or an ask again, and a yes that no check came before asks as ever', async () => {
    const w = world()
    const port = createPublishPort(w.deps)
    const first = port.recheck()
    w.router.answer({ state: 'none' })
    await first
    await port.yes()
    expect(w.router.opened).toEqual([LISTEN])
    expect(w.router.checked).toEqual([])
    expect(w.node.restarts).toBe(1)
    await port.recheck()
    await port.yes()
    expect(w.router.opened).toEqual([LISTEN])
    expect(w.router.checked).toEqual([LISTEN])
    await port.yes()
    expect(w.router.opened).toEqual([LISTEN, LISTEN])
  })
})
