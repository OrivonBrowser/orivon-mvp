// The AI agent list: the one in use reads Default, each other reads Idle beside Make default. The agent that comes with the browser is a
// row like any other and is never removed, so the list is never empty. Choosing another is asked in a panel first (main asks). Above the
// rows, the switch that lets an agent run at all: off until the person turns it on.
import { h } from '../../shared/dom.js'
import { AGENT_SWITCH_TITLE, agentSwitchDetail } from '../agent-words.js'
import { offersMakeDefault } from '../model.js'
import type { PageContext, TypeView } from '../types.js'
import { IDLE_WORDS, cryptoEnd } from '../wallet-words.js'
import { command } from './command.js'
import { defaultBadge, defaultButton } from './row.js'
import { putFirst, typeList } from './type-list.js'

const DETAIL_ID = 'agent-switch-detail'
/** The address hash that gives the switch the keyboard, as the Settings link of the side panel's notice asks. */
export const SWITCH_HASH = '#ai-agent'
/** The address the switch last took the keyboard for, so a redraw of the same address leaves the keyboard where the person put it. */
let focusedFor: string | null = null

const list = typeList({
  controlWidth: 140,
  control: (row, _group, ctx) => {
    const end = cryptoEnd(row)
    if (end === 'default') return [defaultBadge()]
    return [end === 'idle' ? h('span', { className: 'row-idle muted', textContent: IDLE_WORDS }) : null, offersMakeDefault(row, ctx.isPrivate) ? defaultButton(row, ctx) : null]
  }
})

/** The switch of `ai.agent`; null in a build that has none. */
export function agentSwitch (ctx: PageContext): HTMLElement | null {
  const on = ctx.snapshot.agentsOn
  if (on === undefined) return null
  const input = h('input', {
    type: 'checkbox',
    checked: on,
    onchange: () => { command(ctx, 'setAgentsOn', { on: input.checked }) }
  })
  input.setAttribute('aria-label', `${AGENT_SWITCH_TITLE} are ${on ? 'on' : 'off'}`)
  input.setAttribute('aria-describedby', DETAIL_ID)
  input.dataset['focus'] = 'ai-agent:switch'
  const address = ctx.address()
  if (address.endsWith(SWITCH_HASH) && focusedFor !== address) {
    focusedFor = address
    queueMicrotask(() => { input.focus() })
  }
  return h('div', { id: 'row-ai-agent', className: 'scores-header' },
    h('div', { className: 'scores-header-text' },
      h('strong', { className: 'scores-header-title', textContent: AGENT_SWITCH_TITLE }),
      h('p', { id: DETAIL_ID, className: 'scores-header-detail', textContent: agentSwitchDetail(on) })),
    h('label', { className: 'switch' }, input, h('span', { className: 'track' })))
}

export const aiAgentView: TypeView = {
  render: (root, info, ctx, place) => {
    list.render(root, info, ctx, place)
    const header = agentSwitch(ctx)
    if (header !== null) putFirst(root, header)
  },
  ...(list.leave === undefined ? {} : { leave: list.leave }),
  // The switch above the list shows no mark.
  ...(list.remark === undefined ? {} : { remark: list.remark })
}
