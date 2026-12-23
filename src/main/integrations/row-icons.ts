// The icons of some rows of the installed list, held for what draws them without waiting: the address bar's tunnel list, Settings and the Available networks popup.
// Read again at each change of the registry, and a change of them is told to whoever listens.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { withBuiltInRows } from './installed-icons.js'
import type { InstalledIcons } from './installed-icons.js'
import type { IntegrationsService } from './integrations-service.js'

export interface RowIcons {
  readonly of: (id: string) => string | undefined
  readonly onChange: (listener: () => void) => () => void
}

export function createRowIcons (integrations: Pick<IntegrationsService, 'entries' | 'onChange'>, icons: Pick<InstalledIcons, 'urlsFor'>, pick: (entries: readonly IntegrationEntry[]) => readonly IntegrationEntry[]): RowIcons {
  let held: ReadonlyMap<string, string> = new Map()
  const listeners = new Set<() => void>()
  const signature = (urls: ReadonlyMap<string, string>): string => JSON.stringify([...urls])
  const read = (): void => {
    const entries = integrations.entries()
    icons.urlsFor(withBuiltInRows(pick(entries), entries)).then((urls) => {
      if (signature(urls) === signature(held)) return
      held = urls
      for (const listener of listeners) listener()
    }).catch((error: unknown) => { console.warn(`[integrations] the icons of some rows were not read: ${String(error)}`) })
  }
  integrations.onChange(read)
  read()
  return { of: (id) => held.get(id), onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } }
}
