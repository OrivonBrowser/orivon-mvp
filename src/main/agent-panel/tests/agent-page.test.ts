import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { setState } from '../../../integrations/registry-edit.js'
import { grantFor, installed, ORIGIN, seeded } from '../../integrations/tests/support.js'
import { agentStateOf, chosenAgent, chosenPrincipal } from '../agent-page.js'

const helper: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
const PRINCIPAL = integrationPrincipal(ORIGIN, 'helper') ?? ''

function source (rows: readonly IntegrationEntry[], options: { privateSession?: boolean, bundle?: boolean } = {}) {
  const record = options.bundle === false ? undefined : { ...grantFor(helper), bundleHash: 'a'.repeat(64) }
  return {
    entries: () => rows,
    privateSession: options.privateSession ?? false,
    grants: { get: (principal: string) => principal === PRINCIPAL ? record : undefined }
  } as unknown as Parameters<typeof agentStateOf>[0]
}

const one = (): readonly IntegrationEntry[] => seeded(installed(helper, 'ai-agent'))

describe('which AI agent the panel asks', () => {
  it('is the installed agent that is on, with the address of its panel at its own site and the site it came from', () => {
    expect(agentStateOf(source(one()), true)).toEqual({
      kind: 'ready',
      page: { principal: PRINCIPAL, origin: ORIGIN, declarationId: 'helper', name: 'Helper', site: 'site.example', builtIn: false, url: `${ORIGIN}/panel.html` }
    })
  })

  it('is none while no agent is installed, and says so rather than naming a built-in', () => {
    expect(agentStateOf(source([]), true)).toEqual({ kind: 'none' })
  })

  it('is off, naming the agent, while the person has AI agents switched off', () => {
    expect(agentStateOf(source(one()), false)).toEqual({ kind: 'off', name: 'Helper' })
  })

  it('is none for an agent that is only idle, since only the agent in use is ever asked', () => {
    const idle = setState(one(), { id: `${ORIGIN}#helper`, key: 'ai-agent' }, 'idle')
    expect(idle.ok).toBe(true)
    if (idle.ok) expect(agentStateOf(source(idle.entries), true)).toEqual({ kind: 'none' })
  })

  it('is unavailable when no bundle is pinned for it, so its panel has nothing to be served from', () => {
    expect(agentStateOf(source(one(), { bundle: false }), true)).toEqual({ kind: 'unavailable', name: 'Helper' })
  })

  it('is unavailable when the panel is not a file of its own site', () => {
    const outside: Integration = { ...helper, panel: 'data:text/html,hello' }
    expect(agentStateOf(source(seeded(installed(outside, 'ai-agent'))), true)).toEqual({ kind: 'unavailable', name: 'Helper' })
  })

  it('is none in a private window unless the person allowed the agent there, and says it is a private window', () => {
    expect(agentStateOf(source(one(), { privateSession: true }), true)).toEqual({ kind: 'none', privateWindow: true })
    expect(agentStateOf(source([], { privateSession: true }), true)).toEqual({ kind: 'none', privateWindow: true })
    const allowed = one().map((row) => ({ ...row, privateWindows: true }))
    expect(agentStateOf(source(allowed, { privateSession: true }), true).kind).toBe('ready')
  })
})

describe('the agent the person chose, whatever the switch says', () => {
  it('is the installed row that is on, and its principal', () => {
    expect(chosenAgent(one())?.name).toBe('Helper')
    expect(chosenPrincipal(one())).toBe(PRINCIPAL)
    expect(chosenPrincipal([])).toBeUndefined()
  })
})
