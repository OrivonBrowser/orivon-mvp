// WIDGETS_0_1 answered by the browser itself: the widgets the person added, and showing one inside the page that asks. A core
// provider (`ProviderBook.add` with `core`), so no integration can answer the code. A placement belongs to the tab that made the
// call, which the router hands only to the browser's own providers; a call with no tab behind it places nothing.
import { fail } from '../../broker/errors.js'
import type { CodeProvider, ProviderContext, ServedParties } from '../standards/standard-router.js'
import type { AddedWidget } from './widget-entries.js'
import { meetsMinimum, readRect } from './widget-placement.js'
import type { WidgetPlacer } from './widget-placement.js'

export const WIDGETS_PROVIDER_ID = 'builtin-widgets'

/** The most records `list` answers: the module's own bound. */
const MAX_LISTED = 64
/** The module's bounds on a record's id and origin: a longer one cannot be told and is left out. */
const MAX_ID = 320
const MAX_ORIGIN = 256

/** One widget as a page is told of it. */
export interface ListedWidget {
  readonly id: string
  readonly name: string
  readonly origin: string
  readonly minWidth: number | null
  readonly minHeight: number | null
}

export interface WidgetsProviderDeps {
  /** The widgets that can show in this window now. */
  readonly widgets: () => readonly AddedWidget[]
  readonly placer: WidgetPlacer
  readonly partiesOf: (context: ProviderContext) => ServedParties | undefined
}

export function listWidgets (widgets: readonly AddedWidget[]): readonly ListedWidget[] {
  return widgets.filter(({ id, origin }) => id.length <= MAX_ID && origin.length <= MAX_ORIGIN).slice(0, MAX_LISTED).map(({ id, origin, widget }) => ({ id, name: widget.name, origin, minWidth: widget.minWidth ?? null, minHeight: widget.minHeight ?? null }))
}

/** The tab whose page made the call, or a refusal: the page must still be on the origin that holds the grant. */
function ownerOf (deps: WidgetsProviderDeps, context: ProviderContext): unknown {
  const parties = deps.partiesOf(context)
  const page = parties?.page
  const owner = page?.contents()
  if (parties === undefined || page === undefined || owner === undefined || owner === null || !page.stillOn(parties.caller)) throw fail('denied', 'this call is not allowed')
  return owner
}

const rectOf = (args: readonly unknown[], from: number) => {
  const rect = readRect(args[from], args[from + 1], args[from + 2], args[from + 3])
  if (rect === null) throw fail('invalid', 'the position and the size must be finite numbers, the size above zero')
  return rect
}

export function createWidgetsProvider (deps: WidgetsProviderDeps): CodeProvider {
  return {
    id: WIDGETS_PROVIDER_ID,
    name: 'Your browser',
    where: 'this computer',
    codes: ['WIDGETS_0_1'],
    async call (_code, fn, args, context) {
      switch (fn) {
        case 'list':
          return listWidgets(deps.widgets())
        case 'place': {
          const owner = ownerOf(deps, context)
          const added = deps.widgets().find((candidate) => candidate.id === args[0])
          if (added === undefined) throw fail('invalid', 'no such widget')
          const rect = rectOf(args, 1)
          if (!meetsMinimum(rect, added.widget)) throw fail('invalid', 'the widget needs more room than that')
          return { placement: deps.placer.place(owner, added, rect) }
        }
        case 'move': {
          const owner = ownerOf(deps, context)
          return typeof args[0] === 'string' && deps.placer.move(owner, args[0], rectOf(args, 1))
        }
        case 'remove': {
          const owner = ownerOf(deps, context)
          return typeof args[0] === 'string' && deps.placer.remove(owner, args[0])
        }
        default:
          throw fail('unavailable', 'no provider can answer this call now')
      }
    }
  }
}
