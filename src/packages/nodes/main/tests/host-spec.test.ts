import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import type { Principal } from '../../../../broker/policy/principal.js'
import { BITCOIN_DECLARATION, BITCOIN_DECLARATION_ID, BITCOIN_ROW_ID, NODES_ORIGIN, PRICES_DECLARATION, PRICES_DECLARATION_ID, PRICES_ROW_ID } from '../../integration/declaration.js'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../../loader/index.js'
import type { HostSource } from '../../../../main/integration-host/host-handler.js'
import { installedHostSpec } from '../../../../main/integration-host/installed-host-spec.js'
import { describeBuiltins } from '../../../../main/integrations/builtins/index.js'
import { builtinEnv } from '../../../../main/integrations/seed-builtins.js'
import { ORIGIN, builtIn, grantFor, installed, seeded } from '../../../../main/integrations/tests/support.js'
import { shippedSpecOf } from '../../../../main/shipped-bundle/shipped.js'
import { NODES_SHIPPED } from '../host-spec.js'

const SOURCE: HostSource = { storage: {} as unknown as LoaderStorage, bundleHash: `sha256:${'a'.repeat(64)}` }
const FUNCTIONS: Readonly<Record<string, readonly string[]>> = {
  BTC_NET_0_1: ['getUTXOs', 'getBlockHeight'],
  ETH_PRICE_0_1: ['price'],
  BTC_PRICE_0_1: ['price']
}
const functionsOf = (code: string): readonly string[] => FUNCTIONS[code] ?? []
const shippedRows = describeBuiltins(builtinEnv()).filter((row) => row.id === BITCOIN_ROW_ID || row.id === PRICES_ROW_ID)
const own = (): readonly IntegrationEntry[] => seeded(...shippedRows)
const [BITCOIN, PRICES] = NODES_SHIPPED as readonly [(typeof NODES_SHIPPED)[number], (typeof NODES_SHIPPED)[number]]

const record = (declaration: typeof BITCOIN_DECLARATION, origin: string, on: boolean): IntegrationGrant => grantFor(declaration, origin, {
  grants: [{ id: 'network-node', risk: 6, optional: false, on: true }, ...(declaration.net ?? []).map((need) => ({ id: `net:${need.server}`, risk: 5, optional: false, on }))]
})

function specOf (shipped: typeof BITCOIN, entries: readonly IntegrationEntry[], who: Principal = shipped.principal, source: () => HostSource = () => SOURCE, log: (message: string) => void = () => {}, held?: IntegrationGrant): ReturnType<typeof shipped.spec> {
  return shipped.spec({ entries: () => entries, grants: { get: (asked: string) => asked === held?.principal ? held : undefined } as never }, who, functionsOf, source, log)
}

describe('the hosts of the built-in network nodes', () => {
  it('are two integrations of one origin, each with a principal and a page of its own', () => {
    expect(BITCOIN.principal).toBe(integrationPrincipal(NODES_ORIGIN, BITCOIN_DECLARATION_ID))
    expect(PRICES.principal).toBe(integrationPrincipal(NODES_ORIGIN, PRICES_DECLARATION_ID))
    expect(BITCOIN.principal).not.toBe(PRICES.principal)
    expect([BITCOIN.rowId, PRICES.rowId]).toEqual([BITCOIN_ROW_ID, PRICES_ROW_ID])
  })

  it('start from the row the browser describes, as a hidden page at the origin of the bundle that answers the codes of its declaration', () => {
    expect(specOf(BITCOIN, own())).toMatchObject({
      principal: BITCOIN.principal, origin: NODES_ORIGIN, declarationId: BITCOIN_DECLARATION_ID, kind: 'installed', allowedInPrivate: true, background: false,
      provides: { BTC_NET_0_1: FUNCTIONS['BTC_NET_0_1'] }, tunnel: false, entryUrl: `${NODES_ORIGIN}/bitcoin.html`, source: SOURCE
    })
    expect(specOf(PRICES, own())).toMatchObject({
      principal: PRICES.principal, origin: NODES_ORIGIN, declarationId: PRICES_DECLARATION_ID, kind: 'installed', allowedInPrivate: true, background: false,
      provides: { ETH_PRICE_0_1: ['price'], BTC_PRICE_0_1: ['price'] }, tunnel: false, entryUrl: `${NODES_ORIGIN}/prices.html`, source: SOURCE
    })
  })

  it('have the spec an installed network node of the same declaration has, apart from where it is served from and the private windows it is allowed in, whichever need the person holds', () => {
    for (const [shipped, declaration] of [[BITCOIN, BITCOIN_DECLARATION], [PRICES, PRICES_DECLARATION]] as const) {
      const principal = integrationPrincipal(ORIGIN, declaration.id) as Principal
      for (const on of [false, true]) {
        const theirRecord = { ...record(declaration, ORIGIN, on), bundleHash: 'b'.repeat(64) }
        const grants = { get: (asked: string) => asked === principal ? theirRecord : undefined }
        const theirs = installedHostSpec({ entries: () => seeded(installed(declaration, declaration.codes[0] as string)), grants } as unknown as Parameters<typeof installedHostSpec>[0], {} as unknown as LoaderStorage, principal, functionsOf, false)
        const ours = specOf(shipped, own(), shipped.principal, () => SOURCE, () => {}, record(declaration, NODES_ORIGIN, on))
        expect(theirs).not.toBeNull()
        expect(ours).not.toBeNull()
        const { principal: _a, origin: _b, entryUrl: _c, source: _d, allowedInPrivate: _f, ...theirRest } = theirs ?? {}
        const { principal: _g, origin: _h, entryUrl: _i, source: _j, allowedInPrivate: _l, ...ourRest } = ours ?? {}
        expect(ourRest, `${declaration.id}, need ${on ? 'on' : 'off'}`).toEqual(theirRest)
      }
    }
  })

  it('have the network of the servers the Bitcoin node declares while they are on, and none for the prices node, which declares none', () => {
    const servers = (BITCOIN_DECLARATION.net ?? []).map((need) => need.server)
    expect(servers).toHaveLength(2)
    expect(specOf(BITCOIN, own(), BITCOIN.principal, () => SOURCE, () => {}, record(BITCOIN_DECLARATION, NODES_ORIGIN, true))).toMatchObject({ egress: true, servers })
    expect(specOf(BITCOIN, own(), BITCOIN.principal, () => SOURCE, () => {}, record(BITCOIN_DECLARATION, NODES_ORIGIN, false))).toMatchObject({ egress: false })
    expect(specOf(PRICES, own(), PRICES.principal, () => SOURCE, () => {}, record(PRICES_DECLARATION, NODES_ORIGIN, true))).toMatchObject({ egress: false })
  })

  it('have no host while their row is off', () => {
    for (const shipped of [BITCOIN, PRICES]) {
      const row = own().find((entry) => entry.id === shipped.rowId) as IntegrationEntry
      expect(specOf(shipped, [{ ...row, state: 'on' }])).not.toBeNull()
      expect(specOf(shipped, [{ ...row, state: 'off' }])).toBeNull()
    }
  })

  it('have no host for any principal but their own: the one of the other node is not the one asked', () => {
    expect(specOf(BITCOIN, own(), PRICES.principal)).toBeNull()
    expect(specOf(PRICES, own(), BITCOIN.principal)).toBeNull()
    for (const who of ['integration:https://site.example#bitcoin', 'integration:https://nodes.orivon.invalid#other', 'site:https://nodes.orivon.invalid', 'internal:browser']) expect(specOf(BITCOIN, own(), who as Principal), who).toBeNull()
  })

  it('have no host from a row that is not at the origin of their bundle, does not carry their declaration, or holds no principal', () => {
    const row = own().find((entry) => entry.id === BITCOIN_ROW_ID) as IntegrationEntry
    expect(specOf(BITCOIN, [{ ...row, origin: ORIGIN }])).toBeNull()
    const { declaration: _declaration, ...bare } = row
    expect(specOf(BITCOIN, [bare])).toBeNull()
    expect(specOf(BITCOIN, [{ ...row, declaration: { type: 'search', id: 'bitcoin', name: 'Search', url: 'https://s.example/?q=%s' } }])).toBeNull()
    expect(specOf(BITCOIN, seeded(builtIn('esplora', 'network-node', 'BTC_NET_0_1')))).toBeNull()
  })

  it('have no host, and say why, when the build carries no files for them', () => {
    const logged: string[] = []
    expect(specOf(BITCOIN, own(), BITCOIN.principal, () => { throw new Error('this build carries no files for the built-in network nodes') }, (message) => { logged.push(message) })).toBeNull()
    expect(logged.join('\n')).toContain('no files for the built-in network nodes')
  })

  it('are found by the list of shipped integrations through the principal alone', () => {
    const integrations = { entries: () => own(), grants: { get: () => undefined } as never }
    expect(shippedSpecOf(NODES_SHIPPED, integrations, PRICES.principal, functionsOf, () => SOURCE)?.principal).toBe(PRICES.principal)
    expect(shippedSpecOf(NODES_SHIPPED, integrations, 'internal:browser' as Principal, functionsOf, () => SOURCE)).toBeNull()
  })
})
