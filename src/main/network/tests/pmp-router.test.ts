import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { REMOVAL_TRIES, RENEW_RETRY_MS, createPmpRouter, renewalDelay } from '../pmp-router.js'

const PORT = 51_234
const LEASE_MS = 3_600_000

interface Request { readonly op: number, readonly port: number, readonly lifetime: number }

/** A NAT-PMP router on loopback: it records each mapping request and answers it, unless told to stay silent. */
let router: Socket
let requests: Request[]
let silent = false
/** The lifetime the router grants in seconds, when it is not the one asked for. */
let grants: number | undefined

beforeEach(async () => {
  requests = []
  silent = false
  grants = undefined
  router = createSocket({ type: 'udp4', reuseAddr: true })
  router.on('message', (message, from) => {
    const op = message.readUInt8(1)
    const reply = Buffer.alloc(op === 0 ? 12 : 16)
    reply.writeUInt8(128 + op, 1)
    if (op === 0) {
      Buffer.from([93, 184, 216, 34]).copy(reply, 8)
    } else {
      const request = { op, port: message.readUInt16BE(4), lifetime: message.readUInt32BE(8) }
      requests.push(request)
      if (silent) return
      reply.writeUInt16BE(request.port, 8)
      reply.writeUInt16BE(request.port, 10)
      reply.writeUInt32BE(request.lifetime === 0 ? 0 : grants ?? request.lifetime, 12)
    }
    router.send(reply, from.port, from.address)
  })
  await new Promise<void>((resolve) => { router.bind(5351, '127.0.0.1', resolve) })
})

afterEach(async () => { await new Promise<void>((resolve) => { router.close(() => { resolve() }) }) })

describe('a NAT-PMP router, through the library', () => {
  it('is asked for a lease in seconds', async () => {
    const gateway = createPmpRouter('127.0.0.1')
    const mapping = await gateway.map(PORT, '192.168.1.17', { protocol: 'tcp', externalPort: PORT, ttl: LEASE_MS, signal: AbortSignal.timeout(2000) })
    expect(mapping.externalPort).toBe(PORT)
    expect(requests).toEqual([{ op: 2, port: PORT, lifetime: 3600 }])
    await gateway.stop()
  })

  it('is sent the removal of the port when it is stopped', async () => {
    const gateway = createPmpRouter('127.0.0.1')
    await gateway.map(PORT, '192.168.1.17', { ttl: LEASE_MS, signal: AbortSignal.timeout(2000) })
    await gateway.stop()
    expect(requests.at(-1)).toEqual({ op: 2, port: PORT, lifetime: 0 })
    expect(requests).toHaveLength(2)
  })

  it('is sent the removal again when it does not answer, and the failure is said', async () => {
    const gateway = createPmpRouter('127.0.0.1')
    await gateway.map(PORT, '192.168.1.17', { ttl: LEASE_MS, signal: AbortSignal.timeout(2000) })
    silent = true
    await expect(gateway.stop()).rejects.toThrow()
    expect(requests.filter((request) => request.lifetime === 0)).toHaveLength(REMOVAL_TRIES)
  })

  it('is sent the removal of a port whose mapping it never confirmed', async () => {
    silent = true
    const gateway = createPmpRouter('127.0.0.1')
    await expect(gateway.map(PORT, '192.168.1.17', { ttl: LEASE_MS, signal: AbortSignal.timeout(200) })).rejects.toThrow()
    silent = false
    await gateway.stop()
    expect(requests.at(-1)).toEqual({ op: 2, port: PORT, lifetime: 0 })
  })

  it('tries a renewal that failed again soon, and a good one at half the lease', () => {
    expect(renewalDelay(true, LEASE_MS)).toBe(LEASE_MS / 2)
    expect(renewalDelay(false, LEASE_MS)).toBe(RENEW_RETRY_MS)
  })

  it('is asked again before the lease ends, and no more once stopped', async () => {
    const gateway = createPmpRouter('127.0.0.1')
    await gateway.map(PORT, '192.168.1.17', { ttl: 100, signal: AbortSignal.timeout(2000) })
    await expect.poll(() => requests.filter((request) => request.lifetime > 0).length, { timeout: 3000 }).toBeGreaterThanOrEqual(3)
    await gateway.stop()
    const after = requests.length
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(requests).toHaveLength(after)
  })

  it('is asked again before the end of a lease it gave shorter than the one asked for', async () => {
    grants = 1
    const gateway = createPmpRouter('127.0.0.1')
    await gateway.map(PORT, '192.168.1.17', { ttl: LEASE_MS, signal: AbortSignal.timeout(2000) })
    await expect.poll(() => requests.filter((request) => request.lifetime > 0).length, { timeout: 4000 }).toBeGreaterThanOrEqual(2)
    await gateway.stop()
  })
})
