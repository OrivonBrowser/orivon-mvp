// An update that names a server a protocol did not name before, or that makes an optional server required, asks again; an optional new
// server is drawn off; a server dropped loses its grant; what the person switched stays. A protocol that named no list reached any public
// server, so an update that names one narrows it and asks nothing.
import { describe, expect, it } from 'vitest'
import type { Integration, ProtocolIntegration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationGrantItem } from '../../../integrations/grant-record.js'
import { integrationWideningFrom } from '../../../loader/update-route.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { buildInstallPlan } from '../install-plan.js'
import { netGrantsAfter } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import { describeUpdate, promptItemsOf } from '../update-prompt.js'
import { manifestRead, planDeps } from './plan-support.js'
import { ORIGIN, installed, seeded } from './support.js'

const A = 'rpc.a.example:9545'
const B = 'rpc.b.example:443'
const protocol = (...net: readonly { server: string, optional?: boolean, why: string }[]): ProtocolIntegration =>
  ({ type: 'protocol', id: 'fix', name: 'Fix', schemes: ['fixproto'], entry: 'protocol.html', ...(net.length === 0 ? {} : { net }) })
/** A declaration with an empty list of servers: it reaches none, which is not the same as naming no list. */
const none = (): ProtocolIntegration => ({ ...protocol(), net: [] })
const need = (server: string, optional = false): { server: string, optional?: boolean, why: string } => ({ server, ...(optional ? { optional: true } : {}), why: `Reaches ${server}.` })

describe('what an update widens in the servers a protocol reaches', () => {
  it('names the servers it did not name, and a server that was optional and is now required', () => {
    expect(integrationWideningFrom(protocol(need(A, true)), protocol(need(A, true), need(B, true)))).toEqual({ id: 'fix', net: [B] })
    expect(integrationWideningFrom(protocol(need(A, true)), protocol(need(A)))).toEqual({ id: 'fix', net: [A] })
  })

  it('names nothing for a protocol that had no list and now names one, even a required server: that narrows it from any public server', () => {
    expect(integrationWideningFrom(protocol(), protocol(need(A, true)))).toBeNull()
    expect(integrationWideningFrom(protocol(), protocol(need(A), need(B, true)))).toBeNull()
  })

  it('names a protocol that drops its list of servers, which reaches every public server now, and not one that adds a list or empties it', () => {
    expect(integrationWideningFrom(protocol(need(A)), protocol())).toEqual({ id: 'fix', anyServer: true })
    expect(integrationWideningFrom(none(), protocol())).toEqual({ id: 'fix', anyServer: true })
    expect(integrationWideningFrom(protocol(), none())).toBeNull()
    expect(integrationWideningFrom(protocol(need(A)), none())).toBeNull()
  })

  it('names nothing for a server dropped, one made optional, or a rewritten why', () => {
    expect(integrationWideningFrom(protocol(need(A), need(B)), protocol(need(A)))).toBeNull()
    expect(integrationWideningFrom(protocol(need(A)), protocol(need(A, true)))).toBeNull()
    expect(integrationWideningFrom(protocol(need(A)), protocol({ ...need(A), why: 'Another reason.' }))).toBeNull()
  })
})

async function updateOf (before: ProtocolIntegration, after: ProtocolIntegration) {
  const held = seeded(installed(before, 'fixproto'))
  const deps = planDeps(manifestRead([after]), { integrations: { ...planDeps(manifestRead(undefined)).deps.integrations, entries: () => held } }).deps
  const result = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
  if (!result.ok) throw new Error(result.refusal.words)
  const row = { id: `${ORIGIN}#fix`, principal: integrationPrincipal(ORIGIN, 'fix') as NonNullable<ReturnType<typeof integrationPrincipal>>, declaration: before, declarationHash: declarationHashOf(before) }
  return { deps, update: planUpdate(deps, [row], result.plan) }
}

describe('the question an update asks about a server', () => {
  it('lists the grant of a new server, an optional one off and a required one fixed, and nothing for one it already holds', async () => {
    const { update } = await updateOf(protocol(need(A, true)), protocol(need(A, true), need(B, true), need('c.example:443')))
    const item = update.items[0]
    expect(item).toMatchObject({ kind: 'widened', widening: { net: [B, 'c.example:443'] } })
    expect(item?.grants.map((grant) => [grant.id, grant.optional, grant.startsOff])).toEqual([[`net:${B}`, true, true], ['net:c.example:443', false, undefined]])
    expect(update.asks).toBe(true)
  })

  it('gives the reason of each new server as the integration\'s own words, led by its name', async () => {
    const { update } = await updateOf(protocol(need(A, true)), protocol(need(A, true), need(B, true), need('c.example:443')))
    expect(update.items[0]?.grants.map((grant) => grant.detail)).toEqual([`Off until you turn it on. Fix says: "Reaches ${B}."`, 'Fix says: "Reaches c.example:443."'])
  })

  it('says in a line under the question that it now reaches a server it did not', async () => {
    const { deps, update } = await updateOf(protocol(need(B, true)), protocol(need(B, true), need(A, true)))
    expect(update.items[0]?.facts).toEqual([`It now reaches ${A}`])
    const asked = describeUpdate({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items: promptItemsOf(deps.standards, update), asks: update.asks })
    expect(asked.question.choices?.map((row) => row.message)).toContain(`Connects to ${A}`)
    expect(asked.question.detail).toContain(`It now reaches ${A}`)
  })

  it('says that a protocol which dropped its list of servers now reaches any public server, and asks', async () => {
    const { update } = await updateOf(protocol(need(A, true)), protocol())
    expect(update.items[0]?.kind).toBe('widened')
    expect(update.items[0]?.facts).toEqual(['It now reaches any public server on the internet'])
    expect(update.asks).toBe(true)
  })

  it('asks nothing of a protocol that had no list and now names one: it narrows the reach, and it is not worded as more', async () => {
    const { update } = await updateOf(protocol(), protocol(need(A), need(B, true)))
    expect(update.items[0]).toMatchObject({ kind: 'moved', widening: undefined, grants: [], facts: [] })
    expect(update.asks).toBe(false)
  })

  it('asks nothing for a declaration that only drops a server', async () => {
    const { update } = await updateOf(protocol(need(A), need(B)), protocol(need(A)))
    expect(update.items[0]?.kind).toBe('moved')
    expect(update.asks).toBe(false)
  })
})

const item = (id: string, optional: boolean, on: boolean): IntegrationGrantItem => ({ id, risk: 5, optional, on })

describe('the record after an update that moved a protocol, for its servers', () => {
  it('drops the grant of a server the declaration no longer names, and keeps the others as the person left them', () => {
    const held = [item('protocol', false, true), item(`net:${A}`, true, true), item(`net:${B}`, true, false)]
    expect(netGrantsAfter(held, protocol(need(B, true)))).toEqual([item('protocol', false, true), item(`net:${B}`, true, false)])
  })

  it('makes a grant the declaration now calls optional switchable, still on, and one it now requires fixed on', () => {
    expect(netGrantsAfter([item(`net:${A}`, false, true)], protocol(need(A, true)))).toEqual([item(`net:${A}`, true, true)])
    expect(netGrantsAfter([item(`net:${A}`, true, false)], protocol(need(A)))).toEqual([item(`net:${A}`, false, true)])
  })

  it('adds the grant of a server the declaration names and the record lacks as an accepted update records it: a required one on, an optional one off', () => {
    expect(netGrantsAfter([item('protocol', false, true)], protocol(need(A), need(B, true)))).toEqual([item('protocol', false, true), item(`net:${A}`, false, true), item(`net:${B}`, true, false)])
  })

  it('records a protocol that went from no list to a list the same way, so a required server it now names is on', () => {
    const held = [item('protocol', false, true)]
    expect(netGrantsAfter(held, protocol(need(A)))).toContainEqual(item(`net:${A}`, false, true))
    expect(netGrantsAfter(held, none())).toEqual(held)
  })

  it('holds no server for a declaration that is no protocol, and leaves its other grants', () => {
    const dashboard: Integration = { type: 'dashboard', id: 'home', name: 'Home' }
    expect(netGrantsAfter([item('dashboard', false, true), item('background', true, false), item('net:x.example:443', true, true)], dashboard)).toEqual([item('dashboard', false, true), item('background', true, false)])
  })
})

// The same rules for the other types that open connections, which read `net` as a protocol does.
const node = (...net: readonly { server: string, optional?: boolean, why: string }[]): Integration =>
  ({ type: 'network-node', id: 'fix', name: 'Fix', codes: ['BTC_NET_0_1'], ...(net.length === 0 ? {} : { net }) })
const tunnel = (net?: readonly { server: string, optional?: boolean, why: string }[]): Integration => ({ type: 'tunnel', id: 'fix', name: 'Fix', kinds: ['tcp'], ...(net === undefined ? {} : { net }) })
const gathering = (net?: readonly { server: string, optional?: boolean, why: string }[]): Integration => ({ type: 'data-gathering', id: 'fix', name: 'Fix', records: ['arw'], entry: 'index.html', ...(net === undefined ? {} : { net }) })

describe('what an update widens in the servers a network node, a tunnel and data gathering reach', () => {
  it('names a server the installed one did not name, and a server that turned required', () => {
    expect(integrationWideningFrom(node(need(A, true)), node(need(A, true), need(B, true)))).toEqual({ id: 'fix', net: [B] })
    expect(integrationWideningFrom(tunnel([need(A, true)]), tunnel([need(A)]))).toEqual({ id: 'fix', net: [A] })
    expect(integrationWideningFrom(gathering([need(A)]), gathering([need(A), need(B)]))).toEqual({ id: 'fix', net: [B] })
  })

  it('names nothing for one that had no list and now names one: that narrows it from any public server', () => {
    expect(integrationWideningFrom(node(), node(need(A)))).toBeNull()
    expect(integrationWideningFrom(tunnel(), tunnel([need(A)]))).toBeNull()
    expect(integrationWideningFrom(gathering(), gathering([need(A)]))).toBeNull()
  })

  it('names one that drops its list, which reaches every public server now, an empty one included', () => {
    expect(integrationWideningFrom(node(need(A)), node())).toEqual({ id: 'fix', anyServer: true })
    expect(integrationWideningFrom(tunnel([]), tunnel())).toEqual({ id: 'fix', anyServer: true })
    expect(integrationWideningFrom(gathering([need(A)]), gathering())).toEqual({ id: 'fix', anyServer: true })
    expect(integrationWideningFrom(gathering(), gathering([]))).toBeNull()
  })
})

describe('the record after an update that moved a network node, a tunnel or data gathering, for its servers', () => {
  it('drops the grant of a server it no longer names, adds the ones it newly names as the install question draws them, and keeps what the person switched', () => {
    const held = [item('network-node', false, true), item(`net:${A}`, true, false)]
    expect(netGrantsAfter(held, node(need(A, true), need(B)))).toEqual([item('network-node', false, true), item(`net:${A}`, true, false), item(`net:${B}`, false, true)])
    expect(netGrantsAfter([item('tunnel', false, true), item(`net:${A}`, true, true)], tunnel([need(B, true)]))).toEqual([item('tunnel', false, true), item(`net:${B}`, true, false)])
    expect(netGrantsAfter([item('data-gathering', false, true), item(`net:${A}`, false, true)], gathering([]))).toEqual([item('data-gathering', false, true)])
  })
})

describe('the question an update of a network node asks about a server', () => {
  it('lists the grant of a new server and asks, and says nothing of a server it already held', async () => {
    const before = node(need(A, true))
    const after = node(need(A, true), need(B))
    const held = seeded(installed(before, 'BTC_NET_0_1'))
    const deps = planDeps(manifestRead([after]), { integrations: { ...planDeps(manifestRead(undefined)).deps.integrations, entries: () => held } }).deps
    const result = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
    if (!result.ok) throw new Error(result.refusal.words)
    const row = { id: `${ORIGIN}#fix`, principal: integrationPrincipal(ORIGIN, 'fix') as NonNullable<ReturnType<typeof integrationPrincipal>>, declaration: before, declarationHash: declarationHashOf(before) }
    const update = planUpdate(deps, [row], result.plan)
    expect(update.items[0]).toMatchObject({ kind: 'widened', widening: { net: [B] } })
    expect(update.items[0]?.grants.map((grant) => [grant.id, grant.optional])).toEqual([[`net:${B}`, false]])
    expect(update.items[0]?.facts).toEqual([`It now reaches ${B}`])
    expect(update.asks).toBe(true)
  })
})
