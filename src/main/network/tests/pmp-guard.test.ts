// The library's NAT-PMP client hears only its router's own whole answers, and a socket error of its maps nothing.

import { EventEmitter } from 'node:events'
import { pmpNat } from '@achingbrain/nat-port-mapper'
import type { Gateway } from '@achingbrain/nat-port-mapper'
import { describe, expect, it } from 'vitest'
import { dropPmpGateway, guardPmpGateway, PMP_PORT, readable } from '../pmp-guard.js'

const ROUTER = '192.168.1.1'
/** A successful answer to the address question. */
const answer = (bytes = 12): Buffer => {
  const message = Buffer.alloc(bytes)
  if (bytes > 1) message.writeUInt8(128, 1)
  return message
}

function fake (): { gateway: Gateway, socket: EventEmitter, heard: Buffer[] } {
  const heard: Buffer[] = []
  const socket = Object.assign(new EventEmitter(), { close: () => {} })
  const emitter = new EventEmitter()
  const gateway = Object.assign(emitter, { host: ROUTER, socket, onMessage: (message: Buffer) => { heard.push(message) } }) as unknown as Gateway
  return { gateway, socket, heard }
}

describe('a NAT-PMP answer', () => {
  it('is handed on from the router\'s own port, whole', () => {
    const { gateway, socket, heard } = fake()
    expect(guardPmpGateway(gateway)).toBe(true)
    socket.emit('message', answer(), { address: ROUTER, port: PMP_PORT })
    expect(heard).toHaveLength(1)
  })

  it('is ignored from another address or port, or too short to be read', () => {
    const { gateway, socket, heard } = fake()
    guardPmpGateway(gateway)
    socket.emit('message', answer(), { address: '192.168.1.9', port: PMP_PORT })
    socket.emit('message', answer(), { address: ROUTER, port: 4000 })
    socket.emit('message', answer(3), { address: ROUTER, port: PMP_PORT })
    socket.emit('message', answer(9), { address: ROUTER, port: PMP_PORT })
    expect(heard).toEqual([])
    expect(readable(answer(12))).toBe(true)
    expect(readable(answer(11))).toBe(false)
  })

  it('is not guarded on a library whose members are not as read, and none is handed on', () => {
    expect(guardPmpGateway({ host: ROUTER } as unknown as Gateway)).toBe(false)
  })

  it('guards the library\'s own gateway, whose socket errors map nothing', () => {
    const gateway = pmpNat('127.0.0.1')
    try {
      expect(guardPmpGateway(gateway)).toBe(true)
      expect(() => { (gateway as unknown as EventEmitter).emit('error', new Error('the port is taken')) }).not.toThrow()
    } finally {
      dropPmpGateway(gateway)
    }
  })
})
