// The host a stamp is recorded for is the host that answered the mount that handed it, not the route of the load: a load on a tunnel is answered by the integration's own host when that
// host leaves by the same tunnel (`serveRoute`), and a Delete tells that host, never an instance that was handed nothing. Composed over the answerer, the provider and the sender.
import { describe, expect, it } from 'vitest'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import { createForgetSender } from '../../integration-host/forget-sender.js'
import type { ForgetSend } from '../../integration-host/forget-sender.js'
import type { TunnelKind } from '../../route/route-state.js'
import { createProtocolAnswerer } from '../../verifier/protocol-answerer.js'
import { createIntegrationProvider } from '../integration-provider.js'
import { serveRoute } from '../serve-check.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standard-router.js'

const HANDLE = 'p0123456789ab'
const X = 'integration:https://x.example#x'
const SPACE = 's'.repeat(43)

type Message = Extract<FromHost, { type: 'protocol-call' }>
const mount = (route?: 'nym'): Message => ({
  type: 'protocol-call', id: 1, row: HANDLE, scheme: 'fixproto', onBehalfOf: 'load of fixproto://hello', partition: SPACE, deadlineMs: 1000,
  call: { fn: 'mount', name: 'hello', partition: SPACE },
  ...(route === undefined ? {} : { route })
})

/** X's provider as the browser wires it for a mount: the host it asks is the one `serveRoute` names for the load's tunnel, given the tunnel X's own host leaves by. */
function through (ownTunnel: TunnelKind | undefined, refusing = false) {
  const asked: Array<TunnelKind | undefined> = []
  const sent: string[] = []
  const forgets = createForgetSender()
  const told: string[] = []
  const hearing = (host: string): ForgetSend => (spaces, cleared) => { told.push(`${host}:${cleared === true ? 'all' : spaces.join(',')}`); return true }
  const parties = new WeakMap<ProviderContext, Partial<ServedParties>>()
  const provider: CodeProvider = createIntegrationProvider({
    principal: X, name: 'x', where: 'w', codes: ['PROTOCOL_0_1'],
    channelFor: async (_principal, route) => { asked.push(route); return { call: async () => { sent.push('call'); return { mountId: 'm1', identity: 'fixproto:hello', problem: null, detail: null } } } as never },
    partiesOf: (context) => ({ caller: 'internal:verifier', internal: true, ...parties.get(context) }) as ServedParties,
    serves: (served) => serveRoute({ routedApp: () => false, siteTunnel: () => undefined, ownTunnel: () => ownTunnel }, served),
    registry: { lookup: () => null, checkResult: () => ({ ok: true }) } as never,
    strike: () => {}
  })
  const answerer = createProtocolAnswerer({
    call: async (_principal, code, fn, args, options) => {
      const context: ProviderContext = { depth: 1, deadlineAt: Date.now() + 10_000, signal: new AbortController().signal, ...(options.hostAsked === undefined ? {} : { hostAsked: options.hostAsked }) }
      parties.set(context, options.tunnel === undefined ? {} : { tunnel: options.tunnel })
      return await provider.call(code, fn, args, context)
    },
    providerOf: () => X,
    handed: async (who, space, to) => { if (refusing) throw new Error('the site has no share left'); forgets.handed(who, space, { keeping: true, ...(to.route === undefined ? {} : { route: to.route }) }) }
  })
  forgets.attach(X, hearing('own'))
  forgets.attach(X, hearing('nym'), 'nym')
  return { answerer, forgets, told, asked, sent }
}

describe('the host a stamp is recorded for', () => {
  it('is the integration\'s own host when its own tunnel is the one the load is on, so a Delete tells that host and not the instance on the tunnel', async () => {
    const { answerer, forgets, told, asked } = through('nym')
    expect(await answerer.answer(mount('nym'), 1)).toMatchObject({ ok: true })
    expect(asked).toEqual([undefined])
    forgets.retired([SPACE])
    expect(told).toEqual([`own:${SPACE}`])
  })

  it('is the instance on the tunnel when the integration\'s own host leaves another way, and never the own host', async () => {
    const { answerer, forgets, told, asked } = through(undefined)
    expect(await answerer.answer(mount('nym'), 1)).toMatchObject({ ok: true })
    expect(asked).toEqual(['nym'])
    forgets.retired([SPACE])
    expect(told).toEqual([`nym:${SPACE}`])
  })

  it('is none when the sender refuses the record: the call is not sent to the host, which is told nothing at a Delete', async () => {
    const { answerer, forgets, told, sent } = through('nym', true)
    expect(await answerer.answer(mount('nym'), 1)).toEqual({ ok: false, code: 'unavailable' })
    expect(sent).toEqual([])
    forgets.retired([SPACE])
    expect(told).toEqual([])
  })

  it('is the own host for a load on no tunnel', async () => {
    const { answerer, forgets, told } = through('nym')
    await answerer.answer(mount(), 1)
    forgets.retired([SPACE])
    expect(told).toEqual([`own:${SPACE}`])
  })
})
