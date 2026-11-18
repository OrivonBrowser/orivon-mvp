// 'Health': how it is doing and since when, the switch that turns it off, and Restart for a node Orivon runs.
import { h } from '../../../shared/dom.js'
import { sinceWords } from '../../entry-words.js'
import { healthWords } from '../../model.js'
import type { EntrySection } from '../../types.js'
import { command } from '../command.js'
import { frame } from './frame.js'
import { stateControl } from './state-control.js'

const DOT_BY_STATUS = { working: 'ok', starting: 'idle', 'needs-setup': 'warn', 'needs-ok': 'warn', failing: 'danger', off: 'idle' } as const

export const healthSection: EntrySection = {
  id: 'health',
  title: 'Health',
  column: 'side',
  order: 30,
  render: (rows, ctx, entry) => {
    const { health } = entry
    const words = healthWords(health)
    const restart = entry.canRestart
      ? h('button', {
        className: 'btn small',
        type: 'button',
        textContent: 'Restart',
        onclick: () => { ctx.announce(`Restarting ${entry.name}`); command(ctx, 'restart', { id: entry.id }) }
      })
      : null
    if (restart !== null) restart.dataset['focus'] = `${entry.id}:restart`
    const control = entry.turnedOffByOrivon === undefined ? stateControl(rows, ctx) : null
    return frame('health', 'Health',
      h('div', { className: 'entry-health' },
        h('span', { className: 'row-health' },
          h('span', { className: `dot ${DOT_BY_STATUS[health.status]}` }),
          h('span', { className: 'health-words', textContent: words }),
          health.since === undefined ? null : h('span', { className: 'muted health-since', textContent: ` · ${sinceWords(health.since)}` })),
        restart,
        control))
  }
}
