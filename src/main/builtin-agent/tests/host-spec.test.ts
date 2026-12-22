import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { AGENT_DECLARATION, AGENT_DECLARATION_ID, AGENT_ORIGIN, AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { LoaderStorage } from '../../../loader/index.js'
import type { HostSource } from '../../integration-host/host-handler.js'
import { installedHostSpec } from '../../integration-host/installed-host-spec.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { builtinEnv } from '../../integrations/seed-builtins.js'
import { ORIGIN, builtIn, grantFor, installed, seeded } from '../../integrations/tests/support.js'
import { AGENT_PRINCIPAL, builtinAgentSpec } from '../host-spec.js'
import { IDLE_MS } from '../../../integrations/lifetime.js'

const SOURCE: HostSource = { storage: {} as unknown as LoaderStorage, bundleHash: `sha256:${'a'.repeat(64)}` }
const shipped = describeBuiltins(builtinEnv()).filter((row) => row.id === AGENT_ROW_ID)
const own = (): readonly IntegrationEntry[] => seeded(...shipped)

function specOf (entries: readonly IntegrationEntry[], who: Principal = AGENT_PRINCIPAL, agentsOn = true, source: () => HostSource = () => SOURCE, log: (message: string) => void = () => {}): ReturnType<typeof builtinAgentSpec> {
  return builtinAgentSpec({ entries: () => entries, grants: { get: () => undefined } as never }, who, agentsOn, source, log)
}

describe('the host of the built-in agent', () => {
  it('starts from the row the browser describes, as a hidden page at the origin of its bundle with no network and nothing it answers', () => {
    expect(specOf(own())).toEqual({
      principal: AGENT_PRINCIPAL,
      origin: AGENT_ORIGIN,
      declarationId: AGENT_DECLARATION_ID,
      kind: 'installed',
      allowedInPrivate: false,
      background: false,
      egress: false,
      provides: {},
      tunnel: false,
      idleMs: IDLE_MS,
      agent: true,
      entryUrl: `${AGENT_ORIGIN}/index.html`,
      source: SOURCE
    })
  })

  it('has the spec an installed agent of the same declaration has, apart from where it is served from', () => {
    const everythingOn = grantFor(AGENT_DECLARATION, ORIGIN, {
      bundleHash: 'b'.repeat(64),
      grants: [{ id: 'ai-agent', risk: 7, optional: false, on: true }, { id: 'network-node', risk: 8, optional: false, on: true }, { id: 'tunnel', risk: 9, optional: false, on: true }]
    })
    const principal = integrationPrincipal(ORIGIN, AGENT_DECLARATION_ID) as Principal
    const grants = { get: (asked: string) => asked === principal ? everythingOn : undefined }
    const theirs = installedHostSpec({ entries: () => seeded(installed(AGENT_DECLARATION, 'ai-agent')), grants } as unknown as Parameters<typeof installedHostSpec>[0], {} as unknown as LoaderStorage, principal, () => [], true)
    const ours = specOf(own())
    expect(theirs).not.toBeNull()
    expect(ours).not.toBeNull()
    const { principal: _a, origin: _b, entryUrl: _c, source: _d, ...theirRest } = theirs ?? {}
    const { principal: _e, origin: _f, entryUrl: _g, source: _h, ...ourRest } = ours ?? {}
    expect(ourRest).toEqual(theirRest)
  })

  it('has no host while its row is off or idle, or while the switch for AI agents is off', () => {
    const [row] = own()
    expect(specOf([{ ...(row as IntegrationEntry), state: 'on' }])).not.toBeNull()
    expect(specOf([{ ...(row as IntegrationEntry), state: 'off' }])).toBeNull()
    expect(specOf([{ ...(row as IntegrationEntry), state: 'idle' }])).toBeNull()
    expect(specOf(own(), AGENT_PRINCIPAL, false)).toBeNull()
  })

  it('has no host for any principal but its own, however the rows read', () => {
    for (const who of ['integration:https://site.example#agent', 'integration:https://agent.orivon.invalid#other', 'site:https://agent.orivon.invalid', 'internal:browser']) expect(specOf(own(), who as Principal), who).toBeNull()
  })

  it('has no host from a row that is not at the origin of its bundle or does not carry its declaration', () => {
    const [row] = own()
    expect(specOf([{ ...(row as IntegrationEntry), origin: ORIGIN }])).toBeNull()
    const { declaration: _declaration, ...bare } = row as IntegrationEntry
    expect(specOf([bare])).toBeNull()
    expect(specOf([{ ...(row as IntegrationEntry), declaration: { type: 'search', id: 'agent', name: 'Search', url: 'https://s.example/?q=%s' } }])).toBeNull()
  })

  it('has no host from a built-in agent row that holds no principal, as a fixture of another feature would', () => {
    expect(specOf(seeded(builtIn('orivon-agent', 'ai-agent', 'ai-agent')))).toBeNull()
  })

  it('has no host, and says why, when the build carries no files for it', () => {
    const logged: string[] = []
    expect(specOf(own(), AGENT_PRINCIPAL, true, () => { throw new Error('this build carries no files for the built-in agent') }, (message) => logged.push(message))).toBeNull()
    expect(logged).toHaveLength(1)
    expect(logged[0]).toContain('no files for the built-in agent')
  })

  it('runs in a private window only when the person allowed it there', () => {
    const [row] = own()
    expect(specOf([{ ...(row as IntegrationEntry), privateWindows: true }])?.allowedInPrivate).toBe(true)
    expect(specOf([{ ...(row as IntegrationEntry), privateWindows: false }])?.allowedInPrivate).toBe(false)
  })
})
