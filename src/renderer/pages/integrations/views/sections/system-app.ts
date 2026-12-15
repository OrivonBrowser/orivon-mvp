// 'Links from other apps': on the page of a protocol integration, for each scheme it serves now, whether the computer opens that scheme's links with
// Orivon, who does if not, and the control that makes Orivon the app for it. The control changes the system's choice only on the person's press.
import { h } from '../../../shared/dom.js'
import { internalBridge } from '../../../shared/bridge.js'
import { SchemeAppPart } from '../../scheme-app-part.js'
import type { SchemeAppView, SchemeRow } from '../../scheme-app-part.js'
import { BEFORE_THE_PRESS, SCHEME_APP_TITLE, pressLabel, schemeAppWords } from '../../scheme-app-words.js'
import type { EntrySection, IntegrationRow, PageContext } from '../../types.js'
import { frame, line } from './frame.js'

/** The rows of a page whose scheme may be offered: a protocol row in use. Main decides again on every request. */
const eligible = (rows: readonly IntegrationRow[]): IntegrationRow[] => rows.filter((row) => row.type === 'protocol' && row.state === 'on')

function lineOf (row: IntegrationRow, view: SchemeAppView, part: SchemeAppPart, ctx: PageContext): HTMLElement | null {
  const words = schemeAppWords(row.key, view)
  if (words === undefined) return null
  const parts: Array<HTMLElement | null> = [line(words, `entry-line scheme-app-words${view.pressed === 'declined' ? ' scheme-app-declined' : ''}`)]
  if (view.state === 'can-set') {
    const press = h('button', {
      className: 'btn small scheme-app-press',
      type: 'button',
      textContent: view.busy ? 'Asking your computer…' : pressLabel(row.key),
      disabled: view.busy,
      onclick: () => { void part.press({ id: row.id, key: row.key }, ctx.repaint).then((end) => { ctx.announce(end === 'taken' ? 'Links from other apps now open here.' : 'Your computer did not take it.') }) }
    })
    press.dataset['focus'] = `${row.id}\n${row.key}:scheme-app`
    parts.push(press, line(BEFORE_THE_PRESS, 'muted scheme-app-before'))
  }
  return h('div', { className: 'scheme-app-row' }, ...parts)
}

/** The section over a part of its own; the page's one is made when the bridge is there. */
export function systemAppSectionOver (partOf: () => SchemeAppPart): EntrySection {
  return {
    id: 'system-app',
    title: SCHEME_APP_TITLE,
    column: 'side',
    order: 85,
    render: (rows, ctx) => {
      const served = eligible(rows)
      // Only a protocol's page reaches main: the part, and the bridge it holds, are made when there is a row to ask about.
      if (ctx.isPrivate || served.length === 0) return null
      const part = partOf()
      const lines = served.flatMap((row) => {
        part.ensure(row, ctx.repaint)
        const view = part.viewFor(row)
        return view === undefined ? [] : [lineOf(row, view, part, ctx)]
      }).filter((each): each is HTMLElement => each !== null)
      return lines.length === 0 ? null : frame('system-app', SCHEME_APP_TITLE, ...lines)
    },
    remark: (rows, ctx) => {
      if (ctx.isPrivate) return
      const kept: SchemeRow[] = eligible(rows).map((row) => ({ id: row.id, key: row.key }))
      if (kept.length > 0) partOf().refresh(kept, ctx.repaint)
    }
  }
}

let page: SchemeAppPart | undefined

export const systemAppSection: EntrySection = systemAppSectionOver(() => (page ??= new SchemeAppPart(internalBridge())))
