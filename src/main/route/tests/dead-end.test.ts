import { connect, createServer } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { startDeadEnd } from '../dead-end.js'
import type { DeadEnd } from '../dead-end.js'

let held: DeadEnd | undefined
afterEach(async () => { await held?.close(); held = undefined })

describe('the dead end', () => {
  it('listens on loopback at a port of its own', async () => {
    held = await startDeadEnd()
    const other = await startDeadEnd()
    expect(held.port).toBeGreaterThan(0)
    expect(other.port).not.toBe(held.port)
    await other.close()
  })

  it('accepts a connection and closes it without reading or answering', async () => {
    held = await startDeadEnd()
    const events = await new Promise<string>((resolve) => {
      const socket = connect(held?.port ?? 0, '127.0.0.1')
      let seen = ''
      socket.on('data', (chunk) => { seen += chunk.toString() })
      socket.on('close', () => { resolve(seen) })
      socket.on('error', () => {})
      socket.on('connect', () => { socket.write('CONNECT example.com:443 HTTP/1.1\r\n\r\n') })
    })
    expect(events).toBe('')
  })
})

describe('the sessions\' dead end', () => {
  it('listens on a port the nodes hold, so the broker\'s own-port check and the web-request gate both refuse it to a page', async () => {
    vi.resetModules()
    const fresh = await import('../dead-end.js')
    const ports = await import('../../verifier/loopback-port.js')
    const gate = await import('../../sessions/own-port-question.js')
    expect(gate.gatedPorts().size).toBe(0)
    held = await fresh.startSessionsDeadEnd()
    expect(held.port).toBe(ports.nodePort('sessions-dead-end'))
    expect(ports.heldNodePorts().has(held.port)).toBe(true)
    expect(gate.gatedPorts().has(held.port)).toBe(true)
    expect(gate.refusesOwnPort(`http://127.0.0.1:${String(held.port)}/`)).toBe(true)
  })

  it('listens on any free port when the one chosen for it cannot be bound, and never fails for that', async () => {
    vi.resetModules()
    const fresh = await import('../dead-end.js')
    const ports = await import('../../verifier/loopback-port.js')
    const taken = ports.nodePort('sessions-dead-end')
    const squatter = createServer()
    await new Promise<void>((resolve) => { squatter.listen(taken, '127.0.0.1', () => { resolve() }) })
    try {
      held = await fresh.startSessionsDeadEnd()
      expect(held.port).toBeGreaterThan(0)
      expect(held.port).not.toBe(taken)
    } finally {
      await new Promise<void>((resolve) => { squatter.close(() => { resolve() }) })
    }
  })
})
