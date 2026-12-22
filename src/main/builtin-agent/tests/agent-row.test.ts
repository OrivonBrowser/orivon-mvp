import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import { agentInUse } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { BUILT_IN_SITE, agentStateOf, chosenAgent, chosenPrincipal } from '../../agent-panel/agent-page.js'
import { integrationNotOff } from '../../integration-host/integration-off.js'
import { createAgentReplace } from '../../integrations/agent-replace.js'
import type { AgentReplaceDeps } from '../../integrations/agent-replace.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { builtinEnv } from '../../integrations/seed-builtins.js'
import { ORIGIN, builtIn, installed, seeded } from '../../integrations/tests/support.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { AGENT_PRINCIPAL } from '../host-spec.js'

const helper: Integration = { type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html' }
const HELPER = { id: `${ORIGIN}#helper`, key: 'ai-agent' }
const OWN = { id: AGENT_ROW_ID, key: 'ai-agent' }
const shipped = describeBuiltins(builtinEnv()).filter((row) => row.id === AGENT_ROW_ID)
const onlyOwn = (): readonly IntegrationEntry[] => seeded(...shipped)
const stateOf = (rows: readonly IntegrationEntry[], ref: { id: string }): string | undefined => rows.find((row) => row.id === ref.id)?.state

describe('the built-in agent among the registry\'s rows', () => {
  it('is shipped as one row, with its mark, among the rows the browser describes', () => {
    expect(shipped).toHaveLength(1)
    expect(shipped[0]?.icon).toBe('orivon')
  })

  it('is the agent in use while it is on and AI agents are switched on, and not before', () => {
    expect(agentInUse(onlyOwn(), true)?.id).toBe(AGENT_ROW_ID)
    expect(agentInUse(onlyOwn(), false)).toBeUndefined()
    expect(agentInUse(onlyOwn().map((row) => ({ ...row, state: 'off' as const })), true)).toBeUndefined()
  })

  it('is not the agent in use when it stands in for a row that has no host to run, as a fixture row would', () => {
    expect(agentInUse(seeded(builtIn('orivon-agent', 'ai-agent', 'ai-agent')), true)).toBeUndefined()
  })

  it('shares the one place there is with an installed agent: whichever is added second waits idle', () => {
    const [own, theirs] = seeded(...shipped, installed(helper, 'ai-agent')) as [IntegrationEntry, IntegrationEntry]
    expect([own.state, theirs.state]).toEqual(['on', 'idle'])
    expect(agentInUse([own, theirs], true)?.id).toBe(AGENT_ROW_ID)
    expect(chosenAgent([own, theirs])?.id).toBe(AGENT_ROW_ID)
  })

  it('has its host run under the same off switch as an installed agent\'s', () => {
    expect(integrationNotOff(onlyOwn(), AGENT_PRINCIPAL, true)).toBe(true)
    expect(integrationNotOff(onlyOwn(), AGENT_PRINCIPAL, false)).toBe(false)
    expect(integrationNotOff(onlyOwn().map((row) => ({ ...row, state: 'off' as const })), AGENT_PRINCIPAL, true)).toBe(false)
    expect(integrationNotOff(onlyOwn().map((row) => ({ ...row, state: 'idle' as const })), AGENT_PRINCIPAL, true)).toBe(false)
  })
})

describe('which agent the panel asks, when it is the built-in one', () => {
  const source = (rows: readonly IntegrationEntry[], privateSession = false) => ({ entries: () => rows, privateSession, grants: { get: () => undefined } }) as unknown as Parameters<typeof agentStateOf>[0]

  it('is the built-in agent, named as one that comes with the browser, though nothing is recorded for it yet', () => {
    const state = agentStateOf(source(onlyOwn()), true)
    expect(state.kind).toBe('ready')
    if (state.kind !== 'ready') return
    expect(state.page).toMatchObject({ principal: AGENT_PRINCIPAL, name: 'Orivon AI agent', site: BUILT_IN_SITE, builtIn: true, url: 'https://agent.orivon.invalid/panel.html' })
    expect(chosenPrincipal(onlyOwn())).toBe(AGENT_PRINCIPAL)
  })

  it('is off while the switch is off, none in a private window, and none while the row is only idle', () => {
    expect(agentStateOf(source(onlyOwn()), false)).toEqual({ kind: 'off', name: 'Orivon AI agent' })
    expect(agentStateOf(source(onlyOwn(), true), true)).toEqual({ kind: 'none', privateWindow: true })
    expect(agentStateOf(source(onlyOwn().map((row) => ({ ...row, state: 'idle' as const }))), true)).toEqual({ kind: 'none' })
  })

  it('is an installed agent\'s panel, still asking for the pinned bundle it was accepted with, when that one is in use', () => {
    const rows = seeded(installed(helper, 'ai-agent'), ...shipped)
    const state = agentStateOf(source(rows), true)
    expect(state).toEqual({ kind: 'unavailable', name: 'Helper' })
  })
})

describe('going back to the built-in agent', () => {
  function setup (seed: readonly IntegrationEntry[]) {
    let entries = seed
    const asked: QuestionSpec[] = []
    const service = {
      entries: () => entries,
      privateSession: false,
      change: (edit: (rows: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement) => {
        const result = edit(entries)
        if (!result.ok) return { ok: false, reason: result.reason }
        entries = result.entries
        return { ok: true }
      }
    } as unknown as AgentReplaceDeps['service']
    const replace = createAgentReplace({ service, turnedOff: () => false })
    const ask = async (spec: QuestionSpec): Promise<QuestionResult> => { asked.push(spec); return { response: 1, checkboxChecked: false, clicked: true } }
    return { replace, ask, asked, rows: () => entries }
  }

  it('asks nothing, puts the built-in agent back in use and leaves the installed one idle', async () => {
    const { replace, ask, asked, rows } = setup(seeded(installed(helper, 'ai-agent'), ...shipped))
    expect([stateOf(rows(), HELPER), stateOf(rows(), OWN)]).toEqual(['on', 'idle'])
    expect(await replace.use(OWN, ask)).toEqual({ ok: true })
    expect(asked).toEqual([])
    expect([stateOf(rows(), HELPER), stateOf(rows(), OWN)]).toEqual(['idle', 'on'])
  })

  it('asks before an installed agent takes the place of the built-in one', async () => {
    const { replace, ask, asked, rows } = setup(seeded(...shipped, installed(helper, 'ai-agent')))
    await replace.use(HELPER, ask)
    expect(asked).toHaveLength(1)
    expect(asked[0]?.message).toContain('Orivon AI agent (built in)')
    expect([stateOf(rows(), HELPER), stateOf(rows(), OWN)]).toEqual(['on', 'idle'])
  })
})
