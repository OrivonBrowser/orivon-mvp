// The built-in agent starts with only the groups that read, and the person turns another on in its entry under Integrations. Everything between is
// the real thing: the first question's answer, the record kept for the agent, the entry's command, the broker, and the code access the agent
// opens each task with. The agent's next task has the tool of the group and no line that says the group is off.
import { IDBFactory } from 'fake-indexeddb'
import { describe, expect, it } from 'vitest'
import { CodeGrantLedger } from '../../../broker/grants/code-grant-ledger.js'
import { MeterLedger } from '../../../broker/grants/meter-ledger.js'
import { createUseCapability } from '../../../broker/capabilities/use.js'
import type { CodeHandle } from '../../../contracts/index.js'
import { createCodeAccess } from '../../../packages/agent/integration/codes/access.js'
import { idbCountStorage, openCodeCounter } from '../../../packages/agent/integration/codes/counts.js'
import { instructionsFor } from '../../../packages/agent/integration/answer.js'
import { AGENT_ROW_ID } from '../../../packages/agent/integration/declaration.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { aiAgentSource } from '../../integrations/builtins/ai-agent.js'
import { entryCommands } from '../../integrations/entry-commands.js'
import type { DetailFacts } from '../../integrations/entry-detail.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { useGroupSettings } from '../../integrations/use-groups.js'
import { profile } from '../../integrations/tests/support.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createFirstRunGrants } from '../first-run.js'
import { AGENT_PRINCIPAL } from '../host-spec.js'

const allowWhatStartsOn = (spec: QuestionSpec): QuestionResult => ({ response: 1, checkboxChecked: false, clicked: true, chosen: (spec.choices ?? []).filter((choice) => choice.on === true || choice.fixed === true).map((choice) => choice.id) })

async function agentWithDefaults () {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns(aiAgentSource())
  const registry = createStandardRegistry([...OFFICIAL_MODULES])
  const standards = { view: registry.asView() }
  const meter = new MeterLedger({ now: () => 1000 })
  const ledger = new CodeGrantLedger({ now: () => 1000, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger, standards: registry, now: () => 1000, canonical: (origin) => origin, meter })
  const first = createFirstRunGrants({ integrations: service, use, standards, now: () => 1000, log: () => {} })
  expect(await first.ensure(async (spec) => allowWhatStartsOn(spec))).toBe('allowed')
  const facts: DetailFacts = { titleOf: () => undefined, healthOf: () => ({ status: 'working' }), connectionOf: async () => 'not rated', siteGrants: () => [], restarts: new Map(), useGroups: useGroupSettings(standards, () => ({ use })) }
  const commands = entryCommands(service, facts, () => {})
  /** What the agent's page is handed at the start of a task: a handle for each code it asks for, built from what the broker holds now. */
  const surface = {
    use: async (codes: string[]) => codes.map((code): CodeHandle | null => {
      const handle = use.handleForPrincipal(AGENT_PRINCIPAL, code, { provided: true })
      return handle === null ? null : Object.freeze({ code, ...Object.fromEntries(handle.functions.map((name) => [name, async () => ({})])) }) as unknown as CodeHandle
    })
  }
  const access = createCodeAccess(surface, await openCodeCounter(idbCountStorage(new IDBFactory())))
  return { service, commands, use, access }
}

const PUBLISH = 'Publish files from this computer to the IPFS network'

describe('turning on a group of the built-in agent, in its entry', () => {
  it('finds the record the first question kept: the agent\'s entry is changed like any integration\'s', async () => {
    const { service, commands } = await agentWithDefaults()
    expect(service.entries().find((row) => row.id === AGENT_ROW_ID)?.principal).toBe(AGENT_PRINCIPAL)
    expect(service.grants.get(AGENT_PRINCIPAL)?.uses.find((use) => use.code === 'IPFS_0_2')?.groups).toEqual(['read', 'preview'])
    expect(commands.setUseGroup(AGENT_ROW_ID, 'IPFS_0_2', 'publish', true)).toEqual({ ok: true })
    expect(service.grants.get(AGENT_PRINCIPAL)?.uses.find((use) => use.code === 'IPFS_0_2')?.groups).toEqual(['read', 'preview', 'publish'])
  })

  it('gives the next task the tool of the group and no line that says it is off, and the other groups that are off stay named', async () => {
    const { commands, access } = await agentWithDefaults()
    const before = await access.tools()
    expect(before.tools.map((tool) => tool.name)).not.toContain('IPFS_0_2__provide')
    expect(before.off.map((group) => `${group.code}.${group.group}`)).toContain('IPFS_0_2.publish')
    expect(instructionsFor({ planned: false, notAllowed: before.notAllowed, off: before.off })).toContain(`${PUBLISH} (IPFS_0_2)`)

    expect(commands.setUseGroup(AGENT_ROW_ID, 'IPFS_0_2', 'publish', true)).toEqual({ ok: true })

    const after = await access.tools()
    expect(after.tools.map((tool) => tool.name)).toContain('IPFS_0_2__provide')
    expect(after.off.map((group) => `${group.code}.${group.group}`)).not.toContain('IPFS_0_2.publish')
    const told = instructionsFor({ planned: true, notAllowed: after.notAllowed, off: after.off })
    expect(told).not.toContain(PUBLISH)
    expect(told).toContain('Keep files on this computer through IPFS (IPFS_0_2)')
  })

  it('takes the tool away again for the next task when the group is turned off', async () => {
    const { commands, access } = await agentWithDefaults()
    commands.setUseGroup(AGENT_ROW_ID, 'IPFS_0_2', 'publish', true)
    commands.setUseGroup(AGENT_ROW_ID, 'IPFS_0_2', 'publish', false)
    const after = await access.tools()
    expect(after.tools.map((tool) => tool.name)).not.toContain('IPFS_0_2__provide')
    expect(after.off.map((group) => `${group.code}.${group.group}`)).toContain('IPFS_0_2.publish')
  })

  it('keeps the model\'s own code a label: the agent cannot do without it', async () => {
    const { commands, service } = await agentWithDefaults()
    expect(commands.setUseGroup(AGENT_ROW_ID, 'LLM_0_1', 'respond', false)).toEqual({ ok: false, reason: 'invalid-request' })
    expect(service.grants.get(AGENT_PRINCIPAL)?.uses.find((use) => use.code === 'LLM_0_1')?.groups).toEqual(['respond'])
  })
})
