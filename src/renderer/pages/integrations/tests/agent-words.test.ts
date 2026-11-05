import { describe, expect, it } from 'vitest'
import { AGENT_BLURB, NO_AGENT_HOW, NO_AGENT_TITLE } from '../agent-words.js'
import { countOf, typeNoun } from '../model.js'
import { SIDEBAR, TYPE_VIEWS, infoFor } from '../registry.js'
import { placeFor } from '../router.js'
import type { IntegrationRow, Snapshot } from '../types.js'

const agent = (id: string, state: IntegrationRow['state']): IntegrationRow => ({
  id, key: 'ai-agent', type: 'ai-agent', name: id, builtIn: false, state, order: 0, isDefault: false, health: { status: 'working' }, privateWindows: false
})

describe('the AI agent in the Integrations page', () => {
  it('has a line in the sidebar that counts the agents installed, a list of its own and an address', () => {
    const line = SIDEBAR.find((item) => item !== 'separator' && item.id === 'ai-agent')
    expect(line).toMatchObject({ label: 'AI agent', place: { view: 'type', type: 'ai-agent' } })
    const snapshot: Snapshot = { rows: [agent('a', 'on'), agent('b', 'idle')], groups: [], gaps: [] }
    expect(line !== 'separator' && line?.count?.(snapshot)).toBe(2)
    expect(line !== 'separator' && line?.count?.({ rows: [], groups: [], gaps: [] })).toBe(0)
    expect(TYPE_VIEWS['ai-agent']).toBeDefined()
    expect(infoFor('ai-agent')?.blurb).toBe(AGENT_BLURB)
    expect(placeFor('/type/ai-agent').place).toEqual({ view: 'type', type: 'ai-agent' })
  })

  it('names an agent by its type noun wherever a row says its type', () => {
    expect(typeNoun('ai-agent')).toBe('AI agent')
    expect(countOf({ rows: [agent('a', 'on')], groups: [], gaps: [] }, 'ai-agent')).toBe(1)
  })

  it('says one is in use at a time, and, while none is installed, only that none is and where one comes from', () => {
    expect(AGENT_BLURB).toContain('One is in use at a time')
    expect(NO_AGENT_TITLE).toBe('No AI agent is installed')
    for (const words of [AGENT_BLURB, NO_AGENT_TITLE, NO_AGENT_HOW]) expect(words).not.toMatch(/built.?in|Orivon'?s own|your assistant/i)
    expect(NO_AGENT_HOW).toContain('from a site')
  })
})
