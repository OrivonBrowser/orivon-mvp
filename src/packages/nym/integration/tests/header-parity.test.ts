// Holds the page's header lines to what the built-in tunnel's network sends today, on the same stand-in. It goes with `protocols/nym-tunnel/module-net.ts`;
// `page-network.test.ts` keeps the lines themselves.
import { connect as netConnect } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createModuleNetwork } from '../../../../protocols/nym-tunnel/module-net.js'
import { pageNetwork } from '../page-network.js'
import { answerText, standIn, upgrade } from './stand-in-server.test-helpers.js'
import type { StandIn } from './stand-in-server.test-helpers.js'

const BROTLI = ((): boolean => { try { void new DecompressionStream('brotli' as CompressionFormat); return true } catch { return false } })()

let server: StandIn | undefined
afterEach(async () => { await server?.close(); server = undefined })
const keyless = (lines: string[]): string[] => lines.map((line) => line.replace(/^(sec-websocket-key: ).*/i, '$1<key>').toLowerCase())

describe('the page\'s network beside the built-in tunnel\'s', () => {
  const builtIn = (port: number): ReturnType<typeof createModuleNetwork> => createModuleNetwork((_options, callback) => {
    const socket = netConnect(port, '127.0.0.1')
    socket.once('connect', () => { callback(null, socket) })
  })

  it('sends a request the same header lines', async () => {
    server = await standIn(answerText('200 OK', ['Content-Length: 0', 'Connection: close'], ''))
    await builtIn(server.port).fetch('https://directory.example/nodes')
    await pageNetwork(server.connect).fetch('https://directory.example/nodes')
    // Where the runtime cannot decode brotli, the page does not ask for it.
    const theirs = keyless(server.requests[0] ?? []).map((line) => BROTLI ? line : line.replace('br, ', ''))
    expect(keyless(server.requests[1] ?? [])).toEqual(theirs)
  })

  it('opens a socket with the same header lines', async () => {
    server = await standIn(upgrade())
    const theirs = new (builtIn(server.port).WebSocket)('wss://gateway.example:9001/clients')
    theirs.onerror = () => {}
    await vi.waitFor(() => { expect(server?.requests).toHaveLength(1) })
    const ours = new (pageNetwork(server.connect).WebSocket)('wss://gateway.example:9001/clients')
    await vi.waitFor(() => { expect(server?.requests).toHaveLength(2) })
    expect(keyless(server.requests[1] ?? []).sort()).toEqual(keyless(server.requests[0] ?? []).sort())
    theirs.close()
    ours.close()
  })
})
