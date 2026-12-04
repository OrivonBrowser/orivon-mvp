import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import type { Principal } from '../../../../broker/policy/principal.js'
import { THORCHAIN_ORIGIN, THORNODE_DECLARATION, THORNODE_DECLARATION_ID, THORNODE_ROW_ID } from '../../integration/declaration.js'
import type { IntegrationGrant } from '../../../../integrations/grant-record.js'
import type { IntegrationEntry } from '../../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../../loader/index.js'
import type { HostSource } from '../../../../main/integration-host/host-handler.js'
import { installedHostSpec } from '../../../../main/integration-host/installed-host-spec.js'
import { describeBuiltins } from '../../../../main/integrations/builtins/index.js'
import { builtinEnv } from '../../../../main/integrations/seed-builtins.js'
import { ORIGIN, builtIn, grantFor, installed, seeded } from '../../../../main/integrations/tests/support.js'
import { shippedSpecOf } from '../../../../main/shipped-bundle/shipped.js'
import { THORCHAIN_SHIPPED } from '../host-spec.js'

const SOURCE: HostSource = { storage: {} as unknown as LoaderStorage, bundleHash: `sha256:${'a'.repeat(64)}` }
const FUNCTIONS: Readonly<Record<string, readonly string[]>> = { THORNODE_NET_0_1: ['quote', 'inboundAddresses', 'depositStatus'] }
const functionsOf = (code: string): readonly string[] => FUNCTIONS[code] ?? []
const shippedRows = describeBuiltins(builtinEnv()).filter((row) => row.id === THORNODE_ROW_ID)
const own = (): readonly IntegrationEntry[] => seeded(...shippedRows)
const [THORNODE] = THORCHAIN_SHIPPED as readonly [(typeof THORCHAIN_SHIPPED)[number]]

const record = (origin: string, on: boolean): IntegrationGrant => grantFor(THORNODE_DECLARATION, origin, {
  grants: [{ id: 'network-node', risk: 6, optional: false, on: true }, { id: 'browser-calls', risk: 6, optional: false, on: true }, ...(THORNODE_DECLARATION.capabilities?.net?.https?.connect ?? []).map((server) => ({ id: `net:${server}`, risk: 5, optional: false, on }))]
})

function specOf (entries: readonly IntegrationEntry[], who: Principal = THORNODE.principal, source: () => HostSource = () => SOURCE, log: (message: string) => void = () => {}, held?: IntegrationGrant): ReturnType<typeof THORNODE.spec> {
  return THORNODE.spec({ entries: () => entries, grants: { get: (asked: string) => asked === held?.principal ? held : undefined } as never }, who, functionsOf, source, log)
}

describe('the host of the built-in THORChain node', () => {
  it('has a principal of the origin of its bundle, under its declaration id', () => {
    expect(THORNODE.principal).toBe(integrationPrincipal(THORCHAIN_ORIGIN, THORNODE_DECLARATION_ID))
    expect(THORNODE.rowId).toBe(THORNODE_ROW_ID)
  })

  it('starts from the row the browser describes, as a hidden page at the origin of the bundle that answers the code of its declaration', () => {
    expect(specOf(own())).toMatchObject({
      principal: THORNODE.principal, origin: THORCHAIN_ORIGIN, declarationId: THORNODE_DECLARATION_ID, kind: 'installed', allowedInPrivate: true, background: false,
      provides: { THORNODE_NET_0_1: FUNCTIONS['THORNODE_NET_0_1'] }, tunnel: false, entryUrl: `${THORCHAIN_ORIGIN}/thornode.html`, source: SOURCE
    })
  })

  it('has the spec an installed network node of the same declaration has, apart from where it is served from and the private windows it is allowed in, whichever need the person holds', () => {
    const principal = integrationPrincipal(ORIGIN, THORNODE_DECLARATION.id) as Principal
    for (const on of [false, true]) {
      const theirRecord = { ...record(ORIGIN, on), bundleHash: 'b'.repeat(64) }
      const grants = { get: (asked: string) => asked === principal ? theirRecord : undefined }
      const theirs = installedHostSpec({ entries: () => seeded(installed(THORNODE_DECLARATION, THORNODE_DECLARATION.codes[0] as string)), grants } as unknown as Parameters<typeof installedHostSpec>[0], {} as unknown as LoaderStorage, principal, functionsOf, false)
      const ours = specOf(own(), THORNODE.principal, () => SOURCE, () => {}, record(THORCHAIN_ORIGIN, on))
      expect(theirs).not.toBeNull()
      expect(ours).not.toBeNull()
      const { principal: _a, origin: _b, entryUrl: _c, source: _d, allowedInPrivate: _f, ...theirRest } = theirs ?? {}
      const { principal: _g, origin: _h, entryUrl: _i, source: _j, allowedInPrivate: _l, ...ourRest } = ours ?? {}
      expect(ourRest, `need ${on ? 'on' : 'off'}`).toEqual(theirRest)
    }
  })

  it('has the network of the two operators it declares while they are on', () => {
    const servers = THORNODE_DECLARATION.capabilities?.net?.https?.connect ?? []
    expect(servers).toEqual(['thornode.ninerealms.com:443', 'gateway.liquify.com:443'])
    expect(specOf(own(), THORNODE.principal, () => SOURCE, () => {}, record(THORCHAIN_ORIGIN, true))).toMatchObject({ egress: true, servers })
    expect(specOf(own(), THORNODE.principal, () => SOURCE, () => {}, record(THORCHAIN_ORIGIN, false))).toMatchObject({ egress: false })
  })

  it('has no host while its row is off', () => {
    const row = own().find((entry) => entry.id === THORNODE.rowId) as IntegrationEntry
    expect(specOf([{ ...row, state: 'on' }])).not.toBeNull()
    expect(specOf([{ ...row, state: 'off' }])).toBeNull()
  })

  it('has no host for any principal but its own', () => {
    for (const who of ['integration:https://site.example#thornode', 'integration:https://thorchain.orivon.invalid#other', 'integration:https://nodes.orivon.invalid#bitcoin', 'site:https://thorchain.orivon.invalid', 'internal:browser']) expect(specOf(own(), who as Principal), who).toBeNull()
  })

  it('has no host from a row that is not at the origin of its bundle, does not carry its declaration, or holds no principal', () => {
    const row = own().find((entry) => entry.id === THORNODE_ROW_ID) as IntegrationEntry
    expect(specOf([{ ...row, origin: ORIGIN }])).toBeNull()
    const { declaration: _declaration, ...bare } = row
    expect(specOf([bare])).toBeNull()
    expect(specOf([{ ...row, declaration: { type: 'search', id: 'thornode', name: 'Search', url: 'https://s.example/?q=%s' } }])).toBeNull()
    expect(specOf(seeded(builtIn('thornode', 'network-node', 'THORNODE_NET_0_1')))).toBeNull()
  })

  it('has no host, and says why, when the build carries no files for it', () => {
    const logged: string[] = []
    expect(specOf(own(), THORNODE.principal, () => { throw new Error('this build carries no files for the built-in THORChain node') }, (message) => { logged.push(message) })).toBeNull()
    expect(logged.join('\n')).toContain('no files for the built-in THORChain node')
  })

  it('is found by the list of shipped integrations through the principal alone', () => {
    const integrations = { entries: () => own(), grants: { get: () => undefined } as never }
    expect(shippedSpecOf(THORCHAIN_SHIPPED, integrations, THORNODE.principal, functionsOf, () => SOURCE)?.principal).toBe(THORNODE.principal)
    expect(shippedSpecOf(THORCHAIN_SHIPPED, integrations, 'internal:browser' as Principal, functionsOf, () => SOURCE)).toBeNull()
  })
})
