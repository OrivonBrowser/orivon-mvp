// What Orivon's own new tab asks about the widgets the person added: which there are, where to show them in the page, and the two
// things the person can do to one (move it, remove it). The page is no integration and holds no grant: it asks through its own
// channel, and the browser puts each widget over the tab that asked, exactly as it does for a dashboard that asks WIDGETS_0_1.
import { ORDER_HELD_WORDS } from '../integrations/blocked-lists.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { moveWidget } from '../../integrations/registry-edit.js'
import { siteOf } from '../integrations/page-rows.js'
import type { AddedWidget } from './widget-entries.js'
import { MAX_PLACEMENTS, meetsMinimum, readRect } from './widget-placement.js'
import type { WidgetPlacer } from './widget-placement.js'

/** One widget as the new tab is told of it. */
export interface NewTabWidget {
  readonly id: string
  readonly name: string
  /** The site, as the Integrations page names it. */
  readonly origin: string
  readonly minWidth: number | null
  readonly minHeight: number | null
}

export interface NewTabWidgetList {
  /** In the order the person put them, and no more than a page may place at once. */
  readonly widgets: readonly NewTabWidget[]
  /** Whether the person can move and remove them here: a private window changes no list. */
  readonly editable: boolean
  /** Why moving them is held, in words, while a file of the integrations cannot be used and a move would have to be recorded in it; absent otherwise. */
  readonly orderHeld?: string
}

export type NewTabWidgetCommand =
  | { type: 'getWidgets' }
  | { type: 'placeWidget', id: string, x: number, y: number, width: number, height: number }
  | { type: 'moveWidget', placement: string, x: number, y: number, width: number, height: number }
  | { type: 'unplaceWidget', placement: string }
  | { type: 'shiftWidget', id: string, by: number }
  | { type: 'removeWidget', id: string }

/** What a command answers: the list, the handle of a placement, whether a placement was found, or none. */
export type NewTabWidgetAnswer = NewTabWidgetList | { readonly placement: string } | boolean | null

/** The most widgets the page lists: it can place no more at once. */
export const NEWTAB_WIDGET_LIMIT = MAX_PLACEMENTS

export interface NewTabWidgetsDeps {
  /** The widgets that can show in this window now. */
  readonly widgets: () => readonly AddedWidget[]
  readonly placer: WidgetPlacer
  readonly integrations: Pick<IntegrationsService, 'change' | 'onChange' | 'privateSession' | 'wouldRefuse'>
  /** Removes an added widget as the Integrations page does. Absent while the install service is not up. */
  readonly remove: (id: string) => Promise<unknown> | undefined
}

export interface NewTabWidgets {
  /** The answer to a command of the page whose web contents is `owner`. */
  answer: (command: NewTabWidgetCommand, owner: unknown) => Promise<NewTabWidgetAnswer>
  /** Called after every change to the widgets that can show. Returns the removal. */
  onChange: (listener: () => void) => () => void
}

const MAX_ID = 320
const MAX_HANDLE = 32

const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_ID
const isHandle = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_HANDLE

const ORIGIN_SHOWN = 26

/** A long site is cut at its start, so the registrable end of the host stays in view. */
const tail = (site: string): string => site.length <= ORIGIN_SHOWN ? site : `\u2026${site.slice(site.length - ORIGIN_SHOWN + 1)}`

export function createNewTabWidgets (deps: NewTabWidgetsDeps): NewTabWidgets {
  /** The widgets listed, in the order the person sees them. */
  const shown = (): readonly AddedWidget[] => deps.widgets().filter(({ id }) => id.length <= MAX_ID).slice(0, NEWTAB_WIDGET_LIMIT)

  /** Whether moving the first widget past the second would be refused for a file of the integrations that cannot be used; any move of the list is refused for the same file. */
  const orderHeld = (): boolean => {
    const [first, second] = shown()
    return !deps.integrations.privateSession && first !== undefined && second !== undefined && deps.integrations.wouldRefuse((entries) => moveWidget(entries, first.id, second.id)) === 'list-unreadable'
  }

  const list = (): NewTabWidgetList => ({
    widgets: shown().map(({ id, origin, widget }) => ({ id, name: widget.name, origin: tail(siteOf(origin)), minWidth: widget.minWidth ?? null, minHeight: widget.minHeight ?? null })),
    editable: !deps.integrations.privateSession,
    ...(orderHeld() ? { orderHeld: ORDER_HELD_WORDS } : {})
  })

  const place = (command: Extract<NewTabWidgetCommand, { type: 'placeWidget' }>, owner: unknown): { placement: string } | null => {
    const added = isId(command.id) ? shown().find((candidate) => candidate.id === command.id) : undefined
    const rect = readRect(command.x, command.y, command.width, command.height)
    if (added === undefined || rect === null) return null
    if (!meetsMinimum(rect, added.widget)) {
      console.warn('[widgets] the new tab did not place', added.id, 'because the place is below its minimum')
      return null
    }
    try {
      return { placement: deps.placer.place(owner, added, rect) }
    } catch (error) {
      console.warn('[widgets] the new tab could not place', command.id, error)
      // The tab is gone, the page holds as many as it may, or the widget's address no longer resolves: the cell stays empty.
      return null
    }
  }

  /** The widget `by` places away (-1 or 1) among those the page lists, or undefined at the end of the list. */
  const neighbour = (id: string, by: number): AddedWidget | undefined => {
    const widgets = shown()
    const at = widgets.findIndex((candidate) => candidate.id === id)
    return at < 0 || (by !== 1 && by !== -1) ? undefined : widgets[at + by]
  }

  return {
    onChange: deps.integrations.onChange,
    async answer (command, owner) {
      switch (command.type) {
        case 'getWidgets':
          return list()
        case 'placeWidget':
          return place(command, owner)
        case 'moveWidget': {
          const rect = readRect(command.x, command.y, command.width, command.height)
          if (!isHandle(command.placement) || rect === null) return false
          try {
            return deps.placer.move(owner, command.placement, rect)
          } catch {
            return false
          }
        }
        case 'unplaceWidget': {
          if (!isHandle(command.placement)) return false
          try {
            return deps.placer.remove(owner, command.placement)
          } catch {
            return false
          }
        }
        case 'shiftWidget': {
          const beside = !deps.integrations.privateSession && isId(command.id) ? neighbour(command.id, command.by) : undefined
          if (beside !== undefined) deps.integrations.change((entries) => moveWidget(entries, command.id, beside.id))
          return list()
        }
        case 'removeWidget': {
          // Only a widget: the page can name no other row of the registry.
          if (!deps.integrations.privateSession && isId(command.id) && shown().some((candidate) => candidate.id === command.id)) await deps.remove(command.id)
          return list()
        }
      }
    }
  }
}
