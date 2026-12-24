// The DNS-over-HTTPS services a route with no name resolution of its own asks, stood in for on this computer, for a spec that has to know which names were looked up through its
// tunnel: the tunnel's fixture carries a connection for one of them here (`names`), under a certificate the browser's main process is told to trust (`env`). Every name is answered
// with no address, so nothing real is dialled for one.
import { mkdtempSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Socks5FixtureOptions } from '../../src/broker/route/tests/socks5-fixture.test-helpers.js'
import { selfSigned } from '../support/self-signed.js'

export interface TunnelDoh {
  /** What the tunnel's fixture is given: each service's name and port, and the stand-in. */
  readonly names: NonNullable<Socks5FixtureOptions['names']>
  /** What the browser is launched with, so that it accepts the stand-in's certificate. */
  readonly env: Readonly<Record<string, string>>
  /** Every name asked for, in lower case, in order. */
  readonly asked: readonly string[]
  readonly close: () => Promise<void>
}

export async function startTunnelDoh (hosts: readonly string[]): Promise<TunnelDoh> {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-tunnel-doh-'))
  const { cert, key } = selfSigned(dir, hosts)
  const asked: string[] = []
  const server = createServer({ cert, key }, (request, response) => {
    const name = new URL(request.url ?? '/', 'https://doh.test').searchParams.get('name')
    if (name !== null) asked.push(name.toLowerCase())
    response.writeHead(200, { 'content-type': 'application/dns-json' }).end(JSON.stringify({ Status: 0 }))
  })
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  const target = { host: '127.0.0.1', port: (server.address() as AddressInfo).port }
  return {
    names: Object.fromEntries(hosts.map((host) => [`${host}:443`, target])),
    env: { NODE_EXTRA_CA_CERTS: join(dir, 'cert.pem') },
    asked,
    close: async () => {
      const closed = new Promise<void>((resolve) => { server.close(() => { resolve() }) })
      server.closeAllConnections()
      await closed
      rmSync(dir, { recursive: true, force: true })
    }
  }
}
