// Packet rows that a test build adds switched off: `ORIVON_TEST_ROWS_OFF` names the packages (`orivon.<name>`, separated by commas), and a start that adds one of their packets
// turns its rows off before the first web page, so a spec starts a profile without that package answering (a spec that must not reach the network names the package whose
// node would). A name may carry a row type after a slash (`orivon.<name>/<type>`): only that package's rows of that type go off, and the rest of the package stays as it was added. A type may
// carry the id a declaration gave one of its load rows after a colon (`orivon.<name>/<type>:<row>`), for the row of "Load sites from" that reads through a program the package's other row runs, and
// for any other type the id of the declaration itself, for one of several declarations of a type that a package holds (a node of its own and a page that only reads for a website, both `network-node`).
// Read only where the compiled-in flag the developer grant uses is set: scripts/guards/dev-grant-absent.mjs looks for its name in an ordinary build. Only a packet this
// start added is switched, so a row the person turned on later is never turned off again.
import { RESERVED_PACKAGE_PREFIX } from '../../integrations/package-name.js'
import { setState } from '../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { ListedSite } from './listed.js'
import type { PreinstallResult } from './run.js'
import { originOf } from '../integrations/install-entry-points.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** The rows of a package to switch off: those of `type`, and when `row` is given only the load row a declaration gave that id, or for a row that is no load row the rows of the declaration of that id. */
export interface RowSelector {
  readonly type: string
  readonly row?: string
}

/** The packages a test build asks to start off, by their `orivon.` name: each maps to the rows that go off, or to `undefined` when every row of the package does. */
export type RowsOff = ReadonlyMap<string, readonly RowSelector[] | undefined>

/** `text` as the seam reads it: names separated by commas, each `orivon.<name>` for every row of the package, `orivon.<name>/<type>` for its rows of that type, or `orivon.<name>/<type>:<row>` for its load row of that id, or for the rows of the declaration of that id when the type has no load rows. A package named whole is never narrowed by a row named beside it. */
export function parseRowsOff (text: string): RowsOff {
  const named = new Map<string, RowSelector[] | undefined>()
  for (const part of text.split(',').map((each) => each.trim()).filter((each) => each !== '')) {
    const slash = part.indexOf('/')
    const name = slash < 0 ? part : part.slice(0, slash).trim()
    const rest = slash < 0 ? '' : part.slice(slash + 1).trim()
    if (name === '') continue
    const colon = rest.indexOf(':')
    const type = colon < 0 ? rest : rest.slice(0, colon).trim()
    const row = colon < 0 ? '' : rest.slice(colon + 1).trim()
    if (type === '') {
      named.set(name, undefined)
      continue
    }
    const selectors = named.get(name)
    if (named.has(name) && selectors === undefined) continue
    named.set(name, [...selectors ?? [], row === '' ? { type } : { type, row }])
  }
  return named
}

/** The id a declaration gave the load row an entry is: `<origin>#<declaration>@<record>.<row>` (`loadRowEntryId`), and none for a row that is not one. */
function loadRowIdOf (entry: Pick<IntegrationEntry, 'id'>): string | undefined {
  const at = entry.id.indexOf('@', entry.id.indexOf('#') + 1)
  if (at < 0) return undefined
  const dot = entry.id.indexOf('.', at)
  return dot < 0 ? undefined : entry.id.slice(dot + 1)
}

const selected = (entry: IntegrationEntry, selectors: readonly RowSelector[] | undefined): boolean =>
  selectors === undefined || selectors.some((selector) => selector.type === entry.type && (selector.row === undefined || selector.row === (loadRowIdOf(entry) ?? entry.declaration?.id)))

/** The packages, with their `orivon.` prefix, and the rows that a test build asks to start off. */
export function testRowsOff (env: NodeJS.ProcessEnv = process.env): RowsOff {
  return SEAM_ENABLED ? parseRowsOff(env['ORIVON_TEST_ROWS_OFF'] ?? '') : new Map()
}

/** Switches off the rows of each packet in `results` that this start added and that a test build names, only the named ones when it names any. Returns the origins it switched. */
export function switchOffNamed (results: readonly PreinstallResult[], packets: readonly ListedSite[], service: Pick<IntegrationsService, 'entries' | 'change'>, named: RowsOff = testRowsOff()): readonly string[] {
  const switched: string[] = []
  if (named.size === 0) return switched
  for (const { site } of packets) {
    const name = `${RESERVED_PACKAGE_PREFIX}${site.folder}`
    if (!named.has(name)) continue
    const selectors = named.get(name)
    let origin: string
    try {
      origin = originOf(site)
    } catch {
      continue
    }
    if (results.find((result) => result.origin === origin)?.outcome !== 'installed') continue
    const rows = service.entries().filter((entry) => entry.origin === origin && !entry.builtIn && selected(entry, selectors))
    if (rows.length > 0 && rows.every((row) => service.change((entries) => setState(entries, { id: row.id, key: row.key }, 'off')).ok)) switched.push(origin)
  }
  return switched
}
