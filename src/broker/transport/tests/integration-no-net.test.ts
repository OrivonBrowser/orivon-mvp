// The broker's own denial of a socket to an integration's page that holds no `net`: the page in a host is handed no `net` to ask with, so its own probe answers first, and this is
// the defence for a host renderer that sends the request itself. Whatever socket call it makes, to whatever address, is denied before anything is resolved or dialled.
import { describe, expect, it } from 'vitest'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket } from '../../tests/index.test-helpers.js'
import { createBroker } from '../../index.js'
import { integrationPrincipal } from '../../policy/principal.js'

const PRINCIPAL = integrationPrincipal('https://site.example', 'node') ?? ''

/** What a call ends in: its error code, or `allowed` when it went through. */
const ends = (call: Promise<unknown>): Promise<string> => call.then(() => 'allowed', (error: unknown) => (error as { code: string }).code)

function rig (net: Parameters<typeof manifestWith>[0]['net']) {
  const dialled: string[] = []
  const resolved: string[] = []
  const broker = createBroker(baseDeps({
    resolve: async (host) => { resolved.push(host); return { endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] } },
    dial: async (addresses) => { dialled.push(...addresses); return okSocket() },
    dialSecure: async (target) => { dialled.push(...(target.addresses ?? [])); return okSecureSocket() }
  }))
  broker.registerApp(PRINCIPAL, manifestWith(net === undefined ? {} : { net }))
  return { broker, dialled, resolved }
}

describe('the broker and a socket asked for by an integration whose page holds no net', () => {
  it('denies every kind of socket and lookup, to a name, a public address and loopback, and dials and resolves nothing', async () => {
    const { broker, dialled, resolved } = rig(undefined)
    const answers = [
      await ends(broker.net.connect(PRINCIPAL, { host: '93.184.216.34', port: 80 })),
      await ends(broker.net.connect(PRINCIPAL, { host: '127.0.0.1', port: 8080 })),
      await ends(broker.net.connectSecure(PRINCIPAL, { host: 'explorer.example', port: 443 })),
      await ends(broker.net.lookup(PRINCIPAL, { hostname: 'explorer.example' }))
    ]
    expect(answers).toEqual(['denied', 'denied', 'denied', 'denied'])
    expect(dialled).toEqual([])
    expect(resolved).toEqual([])
  })

  it('denies it also when the page was granted a socket kind for another address, which is the control: the granted one goes through', async () => {
    const { broker } = rig({ tcp: { connect: ['93.184.216.34:80'] } })
    await broker.grant(PRINCIPAL, 'tcp.connect', ['93.184.216.34:80'])
    expect(await ends(broker.net.connect(PRINCIPAL, { host: '93.184.216.34', port: 80 }))).toBe('allowed')
    expect(await ends(broker.net.connect(PRINCIPAL, { host: '93.184.216.35', port: 80 }))).toBe('denied')
    expect(await ends(broker.net.connectSecure(PRINCIPAL, { host: 'explorer.example', port: 443 }))).toBe('denied')
  })
})
