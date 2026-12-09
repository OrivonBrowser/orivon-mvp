// The node's declaration names the two resolvers its own DNS client asks at port 53, because no wildcard grant reaches a reserved port, and grants nothing else of that port.
import { describe, expect, it } from 'vitest'
import { checkBind } from '../../../../broker/policy/bind.js'
import { checkConnect } from '../../../../broker/policy/connect.js'
import type { ConnectDecision } from '../../../../broker/policy/connect.js'
import { isDeclarableConnectPattern } from '../../../../broker/policy/connect-patterns.js'
import { IPFS_NODE_DECLARATION, NODE_API_PORT, NODE_PUBLISH_PORTS, NODE_RESOLVERS, NODE_RESOLVER_PATTERNS, NODE_RESOLVER_PORT } from '../declaration.js'

const declared = IPFS_NODE_DECLARATION.capabilities?.net?.tcp?.connect ?? []

/** Every address here is a literal: no name is resolved, so a resolver that is asked is a defect. */
const noNames = async (): Promise<readonly string[]> => { throw new Error('a literal address is never resolved') }
const decide = async (patterns: readonly string[], address: string, port: number): Promise<ConnectDecision> => await checkConnect(patterns, address, port, noNames)
const reason = (decision: ConnectDecision): string | undefined => decision.allowed ? undefined : decision.reason

describe('the node\'s declaration and the plain DNS of its peers\' names', () => {
  it('lists the two resolvers, each named with port 53, beside the wildcard and the node\'s own loopback port', () => {
    expect(NODE_RESOLVERS).toEqual(['1.1.1.1', '1.0.0.1'])
    expect(NODE_RESOLVER_PORT).toBe(53)
    expect(declared).toEqual(['*:*', `localhost:${String(NODE_API_PORT)}`, '1.1.1.1:53', '1.0.0.1:53'])
    expect(declared).toEqual(expect.arrayContaining([...NODE_RESOLVER_PATTERNS]))
  })

  it('names them as a manifest may declare them', () => {
    for (const pattern of declared) expect(isDeclarableConnectPattern(pattern, 'tcp.connect'), pattern).toBe(true)
  })

  it('lets the broker open a connection to each resolver at port 53, and to no other address at that port', async () => {
    for (const address of NODE_RESOLVERS) {
      const decision = await decide(declared, address, 53)
      expect(decision.allowed, address).toBe(true)
      if (decision.allowed) expect(decision.addresses).toEqual([address])
    }
    // The wildcard does not carry port 53 to them: only a pattern that names the port counts, and none of those names another address.
    for (const address of ['8.8.8.8', '9.9.9.9', '1.1.1.2', '1.0.0.2', '208.67.222.222']) expect((await decide(declared, address, 53)).allowed, address).toBe(false)
  })

  it('opens no other reserved port of the resolvers, and no other port of them is made special', async () => {
    for (const port of [25, 465, 587, 139, 445, 3389, 6667]) expect(reason(await decide(declared, '1.1.1.1', port)), String(port)).toBe('reserved-port')
    for (const port of [443, 4001]) expect((await decide(declared, '1.1.1.1', port)).allowed, String(port)).toBe(true)
  })

  it('needs the naming: the wildcard alone is refused port 53, which is why the resolvers were never reached without it', async () => {
    const wildcardOnly = declared.filter((pattern) => !NODE_RESOLVER_PATTERNS.includes(pattern))
    expect(wildcardOnly).toContain('*:*')
    for (const address of NODE_RESOLVERS) expect(reason(await decide(wildcardOnly, address, 53)), address).toBe('reserved-port')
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

  it('asks for no datagram socket: its resolver speaks TCP', () => {
    expect(net?.udp).toBeUndefined()
  })
})
