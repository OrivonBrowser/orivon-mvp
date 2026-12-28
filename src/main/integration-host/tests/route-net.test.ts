// The sockets of a host on a route: a listener, a stream or a datagram socket that receives, is refused on a tunnel the nodes do not run through, so nothing there can start a node or be one;
// what a host on a route the nodes may serve opens holds its local port for that route.
import { describe, expect, it, vi } from 'vitest'
import { createLoopbackRule } from '../route-instances.js'
import { routeNet } from '../route-net.js'
import type { RouteNet } from '../route-net.js'

function socket (localPort: number) {
  const unlinks: Array<() => void> = []
  return { localPort, onUnlink: (listener: () => void) => { unlinks.push(listener) }, close: () => { for (const unlink of unlinks) unlink() } }
}

/** The broker's sockets, each one recording that it was opened. */
function broker () {
  const opened: string[] = []
  const sockets: Array<ReturnType<typeof socket>> = []
  const open = (what: string, port: number) => async () => { opened.push(what); const made = socket(port); sockets.push(made); return made as never }
  const net = {
    connect: vi.fn(async () => { opened.push('connect'); return {} as never }),
    connectSecure: vi.fn(async () => { opened.push('connectSecure'); return {} as never }),
    lookup: vi.fn(async () => { opened.push('lookup'); return [] as never }),
    udpBind: open('udpBind', 6881),
    listen: open('listen', 4001),
    listenSecure: open('listenSecure', 4002)
  } as unknown as RouteNet
  return { net, opened, sockets }
}

const ORIGIN = 'integration:https://offer.example#node'
const refused = async (run: () => Promise<unknown>): Promise<boolean> => await run().then(() => false, (error: { code?: string }) => error.code === 'denied')

describe('the sockets of a host on a tunnel the nodes do not run through', () => {
  it('refuses every listener and every datagram bind before the broker is asked, and still lets it connect', async () => {
    const { net, opened } = broker()
    const rule = createLoopbackRule(() => false)
    const sockets = routeNet(() => net, 'socks5', rule)
    expect(await refused(async () => await sockets.udpBind(ORIGIN, { port: 6881 } as never))).toBe(true)
    expect(await refused(async () => await sockets.listen(ORIGIN, { port: 4001 } as never))).toBe(true)
    expect(await refused(async () => await sockets.listenSecure(ORIGIN, { port: 4002 } as never))).toBe(true)
    expect(opened).toEqual([])
    await sockets.connect(ORIGIN, { host: 'example.com', port: 443 } as never)
    expect(opened).toEqual(['connect'])
  })

  it('reads whether the nodes serve the tunnel at each call, so a bind refused while they do not is allowed once they do', async () => {
    const { net, opened } = broker()
    let serving = false
    const sockets = routeNet(() => net, 'socks5', createLoopbackRule(() => serving))
    expect(await refused(async () => await sockets.udpBind(ORIGIN, { port: 6881 } as never))).toBe(true)
    serving = true
    await sockets.udpBind(ORIGIN, { port: 6881 } as never)
    expect(opened).toEqual(['udpBind'])
  })
})

describe('the sockets of a host on a route the nodes may serve, and of the own host', () => {
  it('opens a listener, a stream and a datagram socket, and holds each one\'s local port for its route until it closes', async () => {
    for (const label of ['socks5', 'own'] as const) {
      const { net, opened, sockets: made } = broker()
      const rule = createLoopbackRule(() => true)
      const sockets = routeNet(() => net, label, rule)
      await sockets.udpBind(ORIGIN, { port: 6881 } as never)
      await sockets.listen(ORIGIN, { port: 4001 } as never)
      await sockets.listenSecure(ORIGIN, { port: 4002 } as never)
      expect(opened).toEqual(['udpBind', 'listen', 'listenSecure'])
      const other = label === 'own' ? 'nym' : 'own'
      for (const port of [6881, 4001, 4002]) expect(rule.gateFor(other)(port), `${other} reaches ${String(port)} held by ${label}`).toBe(false)
      for (const each of made) each.close()
      for (const port of [6881, 4001, 4002]) expect(rule.gateFor(other)(port), `${other} reaches ${String(port)} once closed`).toBe(true)
    }
  })
})
