// The AI agent list: the one in use reads Default, each other reads Idle beside Make default. The agent that comes with the browser is a
// row like any other and is never removed, so the list is never empty. Choosing another is asked in a panel first (main asks).
import { h } from '../../shared/dom.js'
import { IDLE_WORDS, cryptoEnd } from '../wallet-words.js'
import { defaultBadge, defaultButton } from './row.js'
import { typeList } from './type-list.js'

export const aiAgentView = typeList({
  controlWidth: 140,
  control: (row, _group, ctx) => {
    const end = cryptoEnd(row)
    if (end === 'default') return [defaultBadge()]
    return [end === 'idle' ? h('span', { className: 'row-idle muted', textContent: IDLE_WORDS }) : null, defaultButton(row, ctx)]
  }
})
