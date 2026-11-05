// The AI agent list: the one in use reads Default, each other reads Idle beside Make default, and while none is installed
// the list says so in place of 'Nothing here yet'. Choosing another is asked in a panel first (main asks).
import { h } from '../../shared/dom.js'
import { NO_AGENT_HOW, NO_AGENT_TITLE } from '../agent-words.js'
import { countOf } from '../model.js'
import { IDLE_WORDS, cryptoEnd } from '../wallet-words.js'
import { defaultBadge, defaultButton } from './row.js'
import { typeList } from './type-list.js'

export const aiAgentView = typeList({
  controlWidth: 140,
  lead: (ctx) => countOf(ctx.snapshot, 'ai-agent') > 0
    ? null
    : h('div', { className: 'empty-state compact' }, h('strong', { textContent: NO_AGENT_TITLE }), h('p', { className: 'muted', textContent: NO_AGENT_HOW })),
  control: (row, _group, ctx) => {
    const end = cryptoEnd(row)
    if (end === 'default') return [defaultBadge()]
    return [end === 'idle' ? h('span', { className: 'row-idle muted', textContent: IDLE_WORDS }) : null, defaultButton(row, ctx)]
  }
})
