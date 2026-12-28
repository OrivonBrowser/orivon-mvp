// The node's declaration grants no reserved port, port 53 among them: the names in its peers' addresses are the browser's to resolve, so it asks no resolver of its own.
import { describe, expect, it } from 'vitest'
import { checkBind } from '../../../../broker/policy/bind.js'
import { checkConnect } from '../../../../broker/policy/connect.js'
import type { ConnectDecision } from '../../../../broker/policy/connect.js'
import { isDeclarableConnectPattern } from '../../../../broker/policy/connect-patterns.js'
import { RESERVED_PORTS } from '../../../../broker/policy/reserved-ports.js'
import { IPFS_NODE_DECLARATION, NODE_API_PORT, NODE_PUBLISH_PORTS } from '../declaration.js'

const declared = IPFS_NODE_DECLARATION.capabilities?.net?.tcp?.connect ?? []

/** Every address here is a literal: no name is resolved, so a resolver that is asked is a defect. */
const noNames = async (): Promise<readonly string[]> => { throw new Error('a literal address is never resolved') }
const decide = async (patterns: readonly string[], address: string, port: number): Promise<ConnectDecision> => await checkConnect(patterns, address, port, noNames)
const reason = (decision: ConnectDecision): string | undefined => decision.allowed ? undefined : decision.reason

describe('the node\'s declaration and what it may connect to', () => {
  it('lists every public address and the node\'s own loopback port, as a manifest may declare them', () => {
    expect(declared).toEqual(['*:*', `localhost:${String(NODE_API_PORT)}`])
    for (const pattern of declared) expect(isDeclarableConnectPattern(pattern, 'tcp.connect'), pattern).toBe(true)
  })

  it('opens no reserved port of any address, port 53 of a public resolver among them, and every other port', async () => {
    expect(RESERVED_PORTS.has(53)).toBe(true)
    for (const address of ['1.1.1.1', '1.0.0.1', '8.8.8.8', '93.184.216.34']) {
      for (const port of RESERVED_PORTS) expect(reason(await decide(declared, address, port)), `${address}:${String(port)}`).toBe('reserved-port')
      for (const port of [443, 4001]) expect((await decide(declared, address, port)).allowed, `${address}:${String(port)}`).toBe(true)
    }
  })
})

describe('the node\'s declaration and the sockets it may listen on and bind', () => {
  const net = IPFS_NODE_DECLARATION.capabilities?.net
  const local = net?.tcp?.listen?.local ?? []

  const network = net?.tcp?.listen?.network ?? []

  it('asks to listen on loopback on the API port, and on the network only in the ports it may be reached on, which the router grant covers too', () => {
    expect(net?.tcp?.listen).toEqual({ local: [String(NODE_API_PORT)], network: [NODE_PUBLISH_PORTS] })
    expect(net?.tcp?.router).toEqual([NODE_PUBLISH_PORTS])
  })

  it('lets the broker bind the API port and no other port of this computer', () => {
    expect(checkBind(local, NODE_API_PORT).allowed).toBe(true)
    for (const port of [22, 80, 1634, 8080, NODE_API_PORT - 1, NODE_API_PORT + 1]) expect(checkBind(local, port).allowed, String(port)).toBe(false)
  })

  it('lets the broker bind a port of the network only inside the ports it may be reached on', () => {
    expect(checkBind(network, 50_000).allowed).toBe(true)
    for (const port of [22, 80, 1634, 4001, 8080, NODE_API_PORT, 49_151, 65_152]) expect(checkBind(network, port).allowed, String(port)).toBe(false)
  })

  it('asks for no datagram socket: it speaks TCP, and the browser resolves its names', () => {
    expect(net?.udp).toBeUndefined()
  })
})
