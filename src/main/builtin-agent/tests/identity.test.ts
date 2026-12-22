import { describe, expect, it } from 'vitest'
import { integrationPrincipal, parsePrincipal } from '../../../broker/policy/principal.js'
import { originFromUrl } from '../../../broker/policy/origin.js'
import { AGENT_DECLARATION, AGENT_DECLARATION_ID, AGENT_ORIGIN, AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import { add } from '../../../integrations/registry-edit.js'
import { allowedInPrivateWindows } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { isReservedOrigin } from '../../../integrations/reserved-origin.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { builtinEnv } from '../../integrations/seed-builtins.js'
import { buildInstallPlan } from '../../integrations/install-plan.js'
import { manifestRead, planDeps } from '../../integrations/tests/plan-support.js'
import { ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import { AGENT_PRINCIPAL } from '../host-spec.js'

describe('the principal of the built-in agent', () => {
  it('is the one an integration at the reserved origin has, and an integration principal like any other', () => {
    expect(AGENT_PRINCIPAL).toBe(integrationPrincipal(AGENT_ORIGIN, AGENT_DECLARATION_ID))
    expect(parsePrincipal(AGENT_PRINCIPAL)).toMatchObject({ kind: 'integration', origin: AGENT_ORIGIN, declarationId: AGENT_DECLARATION_ID })
  })

  it('is not an internal principal, which would skip the grants every integration is held to', () => {
    expect(AGENT_PRINCIPAL.startsWith('internal:')).toBe(false)
    expect(parsePrincipal(AGENT_PRINCIPAL)?.kind).not.toBe('internal')
  })

  it('cannot be named from any address a site can be published at', () => {
    const addresses = [
      'https://example.com/', 'https://agent.example.com/', 'https://orivon.invalid.example.com/', 'https://agent.orivon.invalid.evil.com/',
      'https://agent-orivon.invalid/', 'https://xn--agent-orivon-7mc.example/', 'http://agent.orivon.invalid.localhost/', 'https://agent.orivon.eth/',
      'https://user@example.com/', 'https://example.com:8443/', 'http://127.0.0.1:8080/', 'https://localhost/', 'https://agent.orivon.invalid:8443/'
    ]
    for (const address of addresses) {
      const origin = originFromUrl(address)
      expect(origin === AGENT_ORIGIN, address).toBe(false)
      if (origin !== null) expect(integrationPrincipal(origin, AGENT_DECLARATION_ID) === AGENT_PRINCIPAL, address).toBe(false)
    }
  })

  it('is reserved under every spelling of its name, so no install of a site at that name is accepted', () => {
    for (const origin of [AGENT_ORIGIN, 'https://orivon.invalid', 'https://AGENT.Orivon.Invalid', 'https://agent.orivon.invalid.', 'https://other.orivon.invalid', 'http://agent.orivon.invalid', 'https://a.b.orivon.invalid']) expect(isReservedOrigin(origin), origin).toBe(true)
    for (const origin of ['https://example.com', 'https://orivon.invalid.com', 'https://notorivon.invalid', 'https://agent.orivon.eth', 'not an origin']) expect(isReservedOrigin(origin), origin).toBe(false)
  })

  it('is refused to a row an install would add, however the declaration reads', () => {
    const edit = add([], installed(AGENT_DECLARATION, 'ai-agent', AGENT_ORIGIN))
    expect(edit).toEqual({ ok: false, reason: 'invalid-principal' })
    const lookalike = add([], installed({ ...AGENT_DECLARATION, id: 'other' }, 'ai-agent', 'https://other.orivon.invalid'))
    expect(lookalike).toEqual({ ok: false, reason: 'invalid-principal' })
  })
})

describe('an install at the reserved origin', () => {
  it('is refused as an address that cannot name a publisher, whatever the site offers', async () => {
    const offered = [AGENT_DECLARATION, { ...AGENT_DECLARATION, id: 'other' }]
    for (const origin of [AGENT_ORIGIN, 'https://other.orivon.invalid']) {
      const result = await buildInstallPlan(planDeps(manifestRead(offered, origin)).deps, { hintedUrl: ORIGIN })
      expect(result.ok && result.plan.items.map((item) => item.refusals.map((refusal) => refusal.code)), origin).toEqual([['unsafe-origin'], ['unsafe-origin']])
    }
  })
})

describe('the row of the built-in agent', () => {
  const row = describeBuiltins(builtinEnv()).find((each) => each.id === AGENT_ROW_ID)

  it('is described like an installed agent, from the declaration the bundle carries', () => {
    expect(row).toMatchObject({ builtIn: true, type: 'ai-agent', key: 'ai-agent', hosted: { origin: AGENT_ORIGIN, declaration: AGENT_DECLARATION } })
    const entries = seeded(row as NonNullable<typeof row>)
    expect(entries[0]).toMatchObject({ principal: AGENT_PRINCIPAL, origin: AGENT_ORIGIN, declaration: AGENT_DECLARATION, builtIn: true, state: 'on' })
  })

  it('runs in no private window unless the person allows it, as an installed agent does not', () => {
    const [entry] = seeded(row as NonNullable<typeof row>)
    expect(allowedInPrivateWindows(entry as IntegrationEntry)).toBe(false)
    expect(allowedInPrivateWindows({ ...(entry as IntegrationEntry), privateWindows: true })).toBe(true)
  })

  it('is idle beside, and not over, an agent that is already in use', () => {
    const entries = seeded(row as NonNullable<typeof row>, installed(AGENT_DECLARATION, 'ai-agent', 'https://site.example'))
    expect(entries.map((entry) => [entry.id, entry.state])).toEqual([[AGENT_ROW_ID, 'on'], ['https://site.example#agent', 'idle']])
  })
})
