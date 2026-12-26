// A page load in a tunnel reaches the row of its scheme through the real answerer and the real router: the row's instance on that tunnel answers it, and what the
// instance asks in turn is asked of the node's instance on the same tunnel, never of an own host that may leave directly.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { FromHost } from '../../../protocols/verifier-host/protocol.js'
import type { HostProcessAdapter } from '../../integration-host/host-process.js'
import { ORIGIN, OTHER_ORIGIN, installed } from '../../integrations/tests/support.js'
import type { TunnelKind } from '../../route/route-state.js'
import { READ, document, setup } from '../../standards/tests/hosted-fakes.js'
import type { Document, HostDocument, Routes } from '../../standards/tests/hosted-fakes.js'
import { createProtocolAnswerer } from '../protocol-answerer.js'

type Message = Extract<FromHost, { type: 'protocol-call' }>

const HANDLE = 'p0123456789ab'
/** A protocol row that declares no socket but reads through a node, so what a tunnelled load asks of it is checked. */
const reading = { type: 'protocol', id: 'rows', name: 'ROWS', hosting: 'page', entry: 'scheme.html', schemes: ['x'], uses: [{ code: 'ETH_NET_0_1', why: 'reads the chain' }] } as unknown as Integration

/** The row's call for `x://shop`, as the host posts it: in the tunnel `route` when the load is a tunnel's. */
const canonical = (route?: TunnelKind, over: Partial<Message> = {}): Message => ({
  type: 'protocol-call', id: 1, row: HANDLE, scheme: 'x', onBehalfOf: 'load of x://shop', partition: 'space-a', deadlineMs: 1000, call: { fn: 'canonical', name: 'shop' },
  ...(route === undefined ? {} : { route }),
  ...over
})

/** A node answering ETH_NET and a protocol row, offered from `rowOrigin`, that reads through it, each with a document for its own host and for its instance on nym. */
function rig (routes: Routes = {}, rowOrigin = ORIGIN) {
  const nodeP = integrationPrincipal(ORIGIN, 'mine') ?? ''
  const rowP = integrationPrincipal(rowOrigin, 'rows') ?? ''
  const nodes = { own: document(), nym: document() }
  const rows = { own: document(), nym: document() }
  const hosts: HostDocument[] = [
    { principal: nodeP, adapter: nodes.own.adapter },
    { principal: nodeP, adapter: nodes.nym.adapter, route: 'nym' },
    { principal: rowP, adapter: rows.own.adapter },
    { principal: rowP, adapter: rows.nym.adapter, route: 'nym' }
  ]
  const made = setup({ routes, authorized: true, ownerOfPort: nodeP, hosts })
  expect(made.service.install(installed(reading, 'x', rowOrigin)).ok).toBe(true)
  const nodeEntry = made.row('mine')
  const rowEntry = made.service.entries().find((entry) => entry.id === `${rowOrigin}#rows`)
  const nodeProvider = nodeEntry === undefined ? undefined : made.hosted.providerFor(nodeEntry)
  const rowProvider = rowEntry === undefined ? undefined : made.hosted.providerFor(rowEntry)
  if (nodeProvider === undefined || rowProvider === undefined) throw new Error('no provider')
  made.standards.providers.add(nodeProvider)
  made.standards.providers.add(rowProvider)
  const up = (host: Document, principal: Principal, provides: string[], route?: TunnelKind): void => {
    made.observers[0]?.(principal, host.adapter as HostProcessAdapter, route)
    host.deliver({ type: 'ready', provides })
  }
  up(nodes.own, nodeP, [READ])
  up(nodes.nym, nodeP, [READ], 'nym')
  up(rows.own, rowP, ['PROTOCOL_0_1'])
  up(rows.nym, rowP, ['PROTOCOL_0_1'], 'nym')
  const answerer = createProtocolAnswerer({
    call: async (principal, code, fn, args, options) => await made.standards.router.callInternal(principal, code, fn, [...args], options),
    providerOf: (handle, scheme) => handle === HANDLE && scheme === 'x' ? rowP : undefined
  })
  const calls = (host: Document): Array<{ id: number }> => host.sent.filter((message) => (message as { type?: string }).type === 'call') as Array<{ id: number }>
  const settle = async (): Promise<void> => { await new Promise((resolve) => setTimeout(resolve, 20)) }
  const routesOf = (principal: Principal): Array<TunnelKind | undefined> => made.started.flatMap((started, index) => started === principal ? [made.startedRoutes[index]] : [])
  return { answerer, nodes, rows, calls, settle, routesOf, nodeP, rowP }
}

describe('a protocol row asked for a load, through the real answerer and router', () => {
  it('answers a load in a tunnel by its instance on that tunnel, and what the instance asks, with or without naming the call, is asked of the node\'s instance on it: nothing leaves directly', async () => {
    const r = rig()
    const done = r.answerer.answer(canonical('nym'), 1)
    await r.settle()
    expect(r.calls(r.rows.own), 'the row\'s own host, which may leave directly, is not asked').toHaveLength(0)
    const answering = r.calls(r.rows.nym)
    expect(answering).toHaveLength(1)
    r.rows.nym.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [] })
    r.rows.nym.deliver({ type: 'call-code', id: 6, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: answering[0]?.id })
    await r.settle()
    expect(r.calls(r.nodes.nym), 'both requests are asked of the node on the tunnel').toHaveLength(2)
    expect(r.calls(r.nodes.own)).toHaveLength(0)
    expect(r.routesOf(r.rowP)).toEqual(['nym'])
    expect(r.routesOf(r.nodeP)).toEqual(['nym', 'nym'])
    r.rows.nym.deliver({ type: 'reply', id: answering[0]?.id, ok: true, value: { name: 'shop', refusal: null } })
    expect(await done).toEqual({ ok: true, value: { name: 'shop', refusal: null } })
  })

  it('answers it by the instance when the whole browser is on that tunnel and the row\'s own host leaves by it too: a request of the own host carries no tunnel, so the node it reads through, which leaves directly, would be asked by its own host', async () => {
    const r = rig({ kinds: { [OTHER_ORIGIN]: 'nym' } }, OTHER_ORIGIN)
    const done = r.answerer.answer(canonical('nym'), 1)
    await r.settle()
    expect(r.calls(r.rows.own)).toHaveLength(0)
    const answering = r.calls(r.rows.nym)
    expect(answering).toHaveLength(1)
    r.rows.nym.deliver({ type: 'call-code', id: 5, code: 'ETH_NET_0_1', fn: 'chainId', args: [], serving: answering[0]?.id })
    await r.settle()
    expect(r.calls(r.nodes.nym)).toHaveLength(1)
    expect(r.calls(r.nodes.own), 'the node\'s own host leaves directly, and is not the one asked').toHaveLength(0)
    r.rows.nym.deliver({ type: 'reply', id: answering[0]?.id, ok: true, value: { name: 'shop', refusal: null } })
    expect(await done).toMatchObject({ ok: true })
  })

  it('asks the row\'s own host for a load in no tunnel, whatever the row reads through', async () => {
    const r = rig()
    const done = r.answerer.answer(canonical(), 1)
    await r.settle()
    expect(r.calls(r.rows.nym)).toHaveLength(0)
    const answering = r.calls(r.rows.own)
    expect(answering).toHaveLength(1)
    expect(r.routesOf(r.rowP)).toEqual([undefined])
    r.rows.own.deliver({ type: 'reply', id: answering[0]?.id, ok: true, value: { name: 'shop', refusal: null } })
    expect(await done).toMatchObject({ ok: true })
  })

  it('asks the instance for each of the three calls of a tunnelled load, so a mount and a read are never answered by the own host either', async () => {
    const r = rig()
    const mount = r.answerer.answer(canonical('nym', { id: 2, call: { fn: 'mount', name: 'shop', partition: 'space-a' } }), 1)
    await r.settle()
    const mounting = r.calls(r.rows.nym)
    expect(mounting).toHaveLength(1)
    r.rows.nym.deliver({ type: 'reply', id: mounting[0]?.id, ok: true, value: { mountId: 'm1', identity: 'x:shop', problem: null, detail: null } })
    expect(await mount).toMatchObject({ ok: true })
    const read = r.answerer.answer(canonical('nym', { id: 3, call: { fn: 'read', name: 'shop', mountId: 'm1', path: '/', query: '', offset: 0, length: 16 } }), 1)
    await r.settle()
    const reading = r.calls(r.rows.nym)
    expect(reading).toHaveLength(2)
    r.rows.nym.deliver({ type: 'reply', id: reading[1]?.id, ok: true, value: {} })
    await read
    expect(r.calls(r.rows.own)).toHaveLength(0)
    expect(r.routesOf(r.rowP)).toEqual(['nym', 'nym'])
  })
})
