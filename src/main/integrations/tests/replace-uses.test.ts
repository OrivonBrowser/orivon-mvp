import { describe, expect, it } from 'vitest'
import type { AiAgentIntegration, ProtocolIntegration } from '../../../contracts/index.js'
import type { RegistryEdit, RegistryReplacement } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { InternalCaller } from '../../pages/internal-ipc.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'
import { createReplaceUses } from '../replace-uses.js'
import { ORIGIN, OTHER_ORIGIN, installed, seeded } from './support.js'

const agent = (id: string): AiAgentIntegration => ({ type: 'ai-agent', id, name: id, entry: 'agent.html', panel: 'panel.html' })
const protocol = (id: string): ProtocolIntegration => ({ type: 'protocol', id, name: id, schemes: ['mynet'], entry: 'p.html' })

function setup (seed: readonly IntegrationEntry[]) {
  let entries = seed
  const asked: Array<{ readonly caller: InternalCaller, readonly spec: QuestionSpec }> = []
  const service = {
    entries: () => entries,
    privateSession: false,
    change: (edit: (rows: readonly IntegrationEntry[]) => RegistryEdit | RegistryReplacement) => {
      const result = edit(entries)
      if (!result.ok) return { ok: false, reason: result.reason }
      entries = result.entries
      return { ok: true }
    }
  } as unknown as Parameters<typeof createReplaceUses>[0]['service']
  const caller = { contents: {} } as unknown as InternalCaller
  const uses = createReplaceUses({ service, turnedOff: () => false, ask: async (who, spec) => { asked.push({ caller: who, spec }); return { response: 1, checkboxChecked: false, clicked: true } } })
  return { uses, asked, caller, stateOf: (id: string, key: string): string | undefined => entries.find((row) => row.id === id && row.key === key)?.state }
}

describe('a press on a row that takes the place of the one in use', () => {
  it('asks a protocol row\'s question in the tab that pressed, and then makes it the one in use', async () => {
    const { uses, asked, caller, stateOf } = setup(seeded(installed(protocol('first'), 'mynet'), installed(protocol('second'), 'mynet', OTHER_ORIGIN)))
    expect(await uses.useProtocol({ id: `${OTHER_ORIGIN}#second`, key: 'mynet' }, caller)).toEqual({ ok: true })
    expect(asked.map((each) => each.caller)).toEqual([caller])
    expect(asked[0]?.spec.title).toBe(`Open mynet:// addresses with second (${new URL(OTHER_ORIGIN).host})?`)
    expect(stateOf(`${OTHER_ORIGIN}#second`, 'mynet')).toBe('on')
    expect(stateOf(`${ORIGIN}#first`, 'mynet')).toBe('idle')
  })

  it('asks an agent row\'s question in the tab that pressed', async () => {
    const { uses, asked, caller } = setup(seeded(installed(agent('first'), 'ai-agent'), installed(agent('second'), 'ai-agent', OTHER_ORIGIN)))
    expect(await uses.useAgent({ id: `${OTHER_ORIGIN}#second`, key: 'ai-agent' }, caller)).toEqual({ ok: true })
    expect(asked[0]?.spec.title).toBe('Replace your AI agent?')
  })

  it('answers each only for a row of its own type', async () => {
    const { uses, caller } = setup(seeded(installed(agent('first'), 'ai-agent')))
    expect(await uses.useProtocol({ id: `${ORIGIN}#first`, key: 'ai-agent' }, caller)).toEqual({ ok: false, reason: 'unknown-entry' })
  })
})
