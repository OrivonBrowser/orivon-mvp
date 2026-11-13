import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { WEB3_DECLARATION, WEB3_DECLARATION_ID, WEB3_ORIGIN, WEB3_ROW_ID } from '../../../builtin-web3/declaration.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import type { HostSource } from '../../integration-host/host-handler.js'
import { installedHostSpec } from '../../integration-host/installed-host-spec.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { builtinEnv } from '../../integrations/seed-builtins.js'
import { ORIGIN, builtIn, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { WEB3_PRINCIPAL, builtinWeb3Spec } from '../host-spec.js'

const SOURCE: HostSource = { storage: {} as unknown as LoaderStorage, bundleHash: `sha256:${'a'.repeat(64)}` }
const FUNCTIONS: Readonly<Record<string, readonly string[]>> = { PROTOCOL_0_1: ['canonical', 'mount', 'read'] }
const functionsOf = (code: string): readonly string[] => FUNCTIONS[code] ?? []
const shipped = describeBuiltins(builtinEnv()).filter((row) => row.id === WEB3_ROW_ID)
const own = (): readonly IntegrationEntry[] => seeded(...shipped)

function specOf (entries: readonly IntegrationEntry[], who: Principal = WEB3_PRINCIPAL, source: () => HostSource = () => SOURCE, log: (message: string) => void = () => {}): ReturnType<typeof builtinWeb3Spec> {
  return builtinWeb3Spec({ entries: () => entries }, who, functionsOf, source, log)
}

describe('the host of the built-in web3:// integration', () => {
  it('starts from the row the browser describes, as a hidden page at the origin of its bundle that answers the protocol code and has no network', () => {
    expect(specOf(own())).toEqual({
      principal: WEB3_PRINCIPAL,
      origin: WEB3_ORIGIN,
      declarationId: WEB3_DECLARATION_ID,
      kind: 'installed',
      allowedInPrivate: true,
      background: false,
      egress: false,
      provides: FUNCTIONS,
      tunnel: false,
      entryUrl: `${WEB3_ORIGIN}/index.html`,
      source: SOURCE
    })
  })

  it('has the spec an installed protocol of the same declaration has, apart from where it is served from, its network and the private windows it is allowed in', () => {
    const everythingOn = grantFor(WEB3_DECLARATION, ORIGIN, { bundleHash: 'b'.repeat(64), grants: [{ id: 'protocol', risk: 6, optional: false, on: true }] })
    const principal = integrationPrincipal(ORIGIN, WEB3_DECLARATION_ID) as Principal
    const grants = { get: (asked: string) => asked === principal ? everythingOn : undefined }
    const theirs = installedHostSpec({ entries: () => seeded(installed(WEB3_DECLARATION, 'web3')), grants } as unknown as Parameters<typeof installedHostSpec>[0], {} as unknown as LoaderStorage, principal, functionsOf, false)
    const ours = specOf(own())
    expect(theirs).not.toBeNull()
    expect(ours).not.toBeNull()
    const { principal: _a, origin: _b, entryUrl: _c, source: _d, egress: _e, allowedInPrivate: _f, ...theirRest } = theirs ?? {}
    const { principal: _g, origin: _h, entryUrl: _i, source: _j, egress: _k, allowedInPrivate: _l, ...ourRest } = ours ?? {}
    expect(ourRest).toEqual(theirRest)
  })

  it('has no host while its row is off', () => {
    const [row] = own()
    expect(specOf([{ ...(row as IntegrationEntry), state: 'on' }])).not.toBeNull()
    expect(specOf([{ ...(row as IntegrationEntry), state: 'off' }])).toBeNull()
  })

  it('has no host for any principal but its own, however the rows read', () => {
    for (const who of ['integration:https://site.example#web3', 'integration:https://web3.orivon.invalid#other', 'site:https://web3.orivon.invalid', 'internal:browser']) expect(specOf(own(), who as Principal), who).toBeNull()
  })

  it('has no host from a row that is not at the origin of its bundle or does not carry its declaration', () => {
    const [row] = own()
    expect(specOf([{ ...(row as IntegrationEntry), origin: ORIGIN }])).toBeNull()
    const { declaration: _declaration, ...bare } = row as IntegrationEntry
    expect(specOf([bare])).toBeNull()
    expect(specOf([{ ...(row as IntegrationEntry), declaration: { type: 'search', id: 'web3', name: 'Search', url: 'https://s.example/?q=%s' } }])).toBeNull()
  })

  it('has no host from a built-in row that holds no principal, as a fixture of another feature would', () => {
    expect(specOf(seeded(builtIn('web3', 'protocol', 'web3')))).toBeNull()
  })

  it('has no host, and says why, when the build carries no files for it', () => {
    const logged: string[] = []
    expect(specOf(own(), WEB3_PRINCIPAL, () => { throw new Error('this build carries no files for web3://') }, (message) => { logged.push(message) })).toBeNull()
    expect(logged.join('\n')).toContain('no files for web3://')
  })
})
