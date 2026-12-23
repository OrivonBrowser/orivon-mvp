// What the panel's entry says when the data of an agent was deleted, over a fake side panel: the panel view and the question are the shell's and are stood in for.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { seatAgentSwitch } from '../../integrations/agent-switch.js'
import { ORIGIN, OTHER_ORIGIN, installed, seeded } from '../../integrations/tests/support.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { AGENT_ENTRY } from '../agent-entry.js'
import { createAgentPanel } from '../agent-panel.js'
import type { AgentPanelDeps } from '../agent-panel.js'

const { guests } = vi.hoisted(() => ({ guests: [] as Array<{ readonly notice?: { readonly text: string } }> }))
vi.mock('electron', () => ({ session: {} }))
vi.mock('../../integration-host/panel-view.js', () => ({ createPanelView: async () => { throw new Error('no panel is opened here') } }))
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion: async () => { throw new Error('nothing is asked here') } }))
vi.mock('../../side-panel/side-panel-host.js', () => ({
  onGuestChosen: () => {},
  setGuestEntries: () => {},
  panelOf: () => ({ view: () => AGENT_ENTRY, setGuest: (guest: { readonly notice?: { readonly text: string } }) => { guests.push(guest) } })
}))

const agent = (id: string, name: string): Integration => ({ type: 'ai-agent', id, name, entry: 'agent.html', panel: 'panel.html' })
/** Two installed agents: Helper is the one in use, Second waits idle. */
const rows: readonly IntegrationEntry[] = seeded(installed(agent('helper', 'Helper'), 'ai-agent'), installed(agent('second', 'Second'), 'ai-agent', OTHER_ORIGIN))
const principalOf = (id: string): string => rows.find((row) => row.id === id)?.principal ?? ''

function panel (): ReturnType<typeof createAgentPanel> {
  seatAgentSwitch({ get: () => true, set: () => {} })
  return createAgentPanel({
    integrations: { entries: () => rows, grants: { get: () => ({ bundleHash: 'pinned' }) }, privateSession: false, onChange: () => () => {} },
    windows: () => [{} as ShellWindow],
    work: { last: () => null }
  } as unknown as AgentPanelDeps)
}

afterEach(() => { guests.length = 0; seatAgentSwitch({ get: () => false, set: () => {} }) })

describe('the entry once the data of an agent was deleted', () => {
  it('says so of the agent in use', () => {
    panel().dataDeleted(principalOf(`${ORIGIN}#helper`))
    expect(guests.map((guest) => guest.notice?.text)).toEqual(['What Helper kept was deleted, and what it was doing has ended. It starts again, fresh, when you open it.'])
  })

  it('stays as it is, with the panel and Stop of the agent in use, when it was another agent\'s', () => {
    panel().dataDeleted(principalOf(`${OTHER_ORIGIN}#second`))
    expect(guests).toEqual([])
  })
})
