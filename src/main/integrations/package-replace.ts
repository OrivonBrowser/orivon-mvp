// When a page asks for a package whose name another version of it holds. Each version of a package that is served from content is another
// origin, so the one rule that a name belongs to the origin that added it first cannot say who may move it on: the page that asked for the
// version it holds may ask for the next, and no other page may. Pure over what it is handed.
import { holdsName } from '../../integrations/package-name.js'
import type { IntegrationsService } from './integrations-service.js'
import type { PackageNames } from './package-names.js'

/**
 * Whether the page at `asker` may replace the package `holder` holds: it is the origin that holds the name, or the page that asked for the version
 * the holder was added from. A name held by an origin that no page asked for is replaced by nothing a page asks.
 */
export function mayReplace (names: Pick<PackageNames, 'of'>, holder: string, asker: string): boolean {
  return holdsName(holder, asker) || names.of(holder)?.askedBy === asker
}

type Room = Pick<IntegrationsService, 'entries' | 'roomForRows' | 'roomForRecords'>

/**
 * `service` as it reads once everything `origin` holds is gone: its rows are not there to clash with or to count, and the room they took is free.
 * The plan of a replacing install is made against this view, so the old version does not refuse the new one for a code, a name or a place it holds.
 */
export function withoutOrigin<T extends Room> (service: T, origin: string): T {
  const rows = service.entries().filter((entry) => entry.origin === origin).length
  const records = new Set(service.entries().filter((entry) => entry.origin === origin).map((entry) => entry.id)).size
  return { ...service, entries: () => service.entries().filter((entry) => entry.origin !== origin), roomForRows: () => service.roomForRows() + rows, roomForRecords: () => service.roomForRecords() + records }
}
