// A site that offers widgets, and the rows they become, for the specs of the widgets' entries, provider and rows.
import type { IntegrationWidget } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { AddedWidget } from '../widget-entries.js'

export const WIDGET_SITE = 'https://weather.eth'
export const WEATHER: IntegrationWidget = { id: 'weather', name: 'Weather', entry: 'widgets/weather.html', minWidth: 200, minHeight: 100 }
export const CLOCK: IntegrationWidget = { id: 'clock', name: 'Clock', entry: 'clock.html' }

export function widgetRow (widget: IntegrationWidget = WEATHER, over: Partial<IntegrationEntry> = {}): IntegrationEntry {
  return { id: `${WIDGET_SITE}#widget:${widget.id}`, type: 'dashboard', key: `widget:${widget.id}`, origin: WIDGET_SITE, builtIn: false, name: widget.name, scope: 'browser', state: 'on', order: 0, widget, installedAt: 1, ...over }
}

export function added (widget: IntegrationWidget = WEATHER): AddedWidget {
  const entry = widgetRow(widget)
  return { id: entry.id, origin: WIDGET_SITE, widget, entry }
}
