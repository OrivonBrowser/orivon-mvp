import { describe, expect, it } from 'vitest'
import { bindFamilies } from '../family-bind.js'
import type { BindScope } from '../../../contracts/index.js'

// The pairing rule under `family: 'both'`, against a fake opener: the two
// cases a real machine cannot be made to produce on demand (no IPv6, a port
// taken in one family only).

interface Opened { address: string, port: number }

function fake (refuse: (address: string, port: number) => string | undefined): {
  open: (address: string, port: number) => Promise<Opened>
  close: (socket: Opened) => Promise<void>
  live: Opened[]
  tried: string[]
} {
  const live: Opened[] = []
  const tried: string[] = []
  return {
    live,
    tried,
    open: async (address, port) => {
      tried.push(`${address} ${String(port)}`)
      const code = refuse(address, port)
      if (code !== undefined) throw Object.assign(new Error('bind refused'), { code })
      const socket = { address, port }
      live.push(socket)
      return socket
    },
    close: async (socket) => { live.splice(live.indexOf(socket), 1) }
  }
}

const never = new AbortController().signal

describe('bindFamilies', () => {
  it("'both' opens IPv4 then IPv6 on one port and reports the IPv6 address", async () => {
    const net = fake(() => undefined)
    const bound = await bindFamilies({ ranges: [{ lo: 5000, hi: 5100 }], family: 'both', scope: 'local', signal: never, ...net })
    expect(bound.sockets.map((s) => s.address)).toEqual(['127.0.0.1', '::1'])
    expect(new Set(bound.sockets.map((s) => s.port))).toEqual(new Set([bound.port]))
    expect(bound.address).toBe('::1')
  })

  it("'both' with scope network opens every interface of each", async () => {
    const net = fake(() => undefined)
    const bound = await bindFamilies({ ranges: [{ lo: 5000, hi: 5000 }], family: 'both', scope: 'network', signal: never, ...net })
    expect(bound.sockets.map((s) => s.address)).toEqual(['0.0.0.0', '::'])
  })

  it('a port taken in the second family is released in the first and another is tried', async () => {
    let refused: number | undefined
    const net = fake((address, port) => {
      if (address !== '::1') return undefined
      refused ??= port
      return port === refused ? 'EADDRINUSE' : undefined
    })
    const bound = await bindFamilies({ ranges: [{ lo: 5000, hi: 5009 }], family: 'both', scope: 'local', signal: never, ...net })
    expect(bound.port).not.toBe(refused)
    expect(net.live).toHaveLength(2)
  })

  for (const family of ['127.0.0.1', '::1']) {
    it(`a named port taken on ${family} fails with EADDRINUSE and leaves nothing bound`, async () => {
      const net = fake((address) => address === family ? 'EADDRINUSE' : undefined)
      await expect(bindFamilies({ ranges: [{ lo: 5000, hi: 5000 }], family: 'both', scope: 'local', signal: never, ...net }))
        .rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
      expect(net.live).toHaveLength(0)
    })
  }

  it("'ipv6' passes over a port something else holds on 127.0.0.1, and keeps one that is this origin's own", async () => {
    let held: number | undefined
    const net = fake((address, port) => {
      if (address !== '127.0.0.1') return undefined
      held ??= port
      return port === held ? 'EADDRINUSE' : undefined
    })
    const bound = await bindFamilies({ ranges: [{ lo: 5000, hi: 5009 }], family: 'ipv6', scope: 'network', signal: never, ...net })
    expect(held).toBeDefined()
    expect(bound.port).not.toBe(held)
    expect(net.live.map((s) => s.address)).toEqual(['::'])

    const own = fake((address) => address === '127.0.0.1' ? 'EADDRINUSE' : undefined)
    const mine = await bindFamilies({ ranges: [{ lo: 5000, hi: 5000 }], family: 'ipv6', scope: 'local', signal: never, ownsIpv4: (port) => port === 5000 ? 'local' : undefined, ...own })
    expect(mine.port).toBe(5000)
    expect(own.tried).toEqual(['127.0.0.1 5000', '::1 5000'])
  })

  // macOS and Windows let 0.0.0.0 and :: open beside a program that holds 127.0.0.1, so neither bind says it is there.
  it("'both' on every interface passes over a port something else holds on 127.0.0.1, where the system would let it in", async () => {
    let held: number | undefined
    const net = fake((address, port) => {
      if (address !== '127.0.0.1') return undefined
      held ??= port
      return port === held ? 'EADDRINUSE' : undefined
    })
    const bound = await bindFamilies({ ranges: [{ lo: 5000, hi: 5009 }], family: 'both', scope: 'network', signal: never, ...net })
    expect(held).toBeDefined()
    expect(bound.port).not.toBe(held)
    expect(net.live.map((s) => s.address)).toEqual(['0.0.0.0', '::'])
  })

  it("this origin's own IPv4 socket on every interface excuses a taken 127.0.0.1 only where it keeps others off that address", async () => {
    const taken = (): ReturnType<typeof fake> => fake((address) => address === '127.0.0.1' ? 'EADDRINUSE' : undefined)
    const asked = { ranges: [{ lo: 5000, hi: 5000 }], family: 'ipv6', scope: 'network', signal: never, ownsIpv4: (): BindScope => 'network' } as const
    expect((await bindFamilies({ ...asked, anyKeepsLoopback: true, ...taken() })).port).toBe(5000)
    await expect(bindFamilies({ ...asked, anyKeepsLoopback: false, ...taken() })).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
  })

  it('the retries are bounded', async () => {
    const net = fake((address) => address === '::1' ? 'EADDRINUSE' : undefined)
    await expect(bindFamilies({ ranges: [{ lo: 5000, hi: 9000 }], family: 'both', scope: 'local', signal: never, ...net }))
      .rejects.toMatchObject({ code: 'limit' })
    expect(net.tried.length).toBeLessThanOrEqual(128)
    expect(net.live).toHaveLength(0)
  })

  for (const code of ['EAFNOSUPPORT', 'EADDRNOTAVAIL']) {
    it(`a machine without IPv6 (${code}): 'both' is IPv4 alone, 'ipv6' is unreachable with that code`, async () => {
      const without = fake((address) => address.includes(':') ? code : undefined)
      const bound = await bindFamilies({ ranges: [{ lo: 5000, hi: 5000 }], family: 'both', scope: 'network', signal: never, ...without })
      expect(bound.address).toBe('0.0.0.0')
      expect(bound.sockets).toHaveLength(1)
      await expect(bindFamilies({ ranges: [{ lo: 5000, hi: 5000 }], family: 'ipv6', scope: 'local', signal: never, ...without }))
        .rejects.toMatchObject({ code: 'unreachable', platformCode: code })
    })
  }

  it('an abort between the two binds closes the first and rejects revoked', async () => {
    const abort = new AbortController()
    const net = fake(() => undefined)
    await expect(bindFamilies({
      ranges: [{ lo: 5000, hi: 5000 }], family: 'both', scope: 'local', signal: abort.signal,
      open: async (address, port) => { const socket = await net.open(address, port); abort.abort(); return socket },
      close: net.close
    })).rejects.toMatchObject({ code: 'revoked' })
    expect(net.live).toHaveLength(0)
  })
})
