// The browser's own calls an installed network node may answer. A code only the browser calls (what its payments read to quote and make a
// swap) is browser-only: no site reaches it. A network node may provide one, and then asks the person for a grant of its own,
// because what it answers is what a payment carries. Nothing here names a code: any network node that provides a browser-only code
// is treated the same.
import type { Integration } from '../../contracts/index.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { browserCallsRow } from '../../standards/risk-table.js'
import type { IntegrationGrantRow } from '../../standards/risk-table.js'

/** What a node that provides browser-only codes is asked for: its row, the codes that make it a grant, and what the modules say it learns. */
export interface BrowserCalls extends IntegrationGrantRow {
  /** The browser-only codes the declaration provides, in its order. */
  readonly codes: readonly string[]
  /** One sentence for each thing the modules of those codes say the node learns, a line each, so that the page that runs them together still reads. */
  readonly detail: string
}

/** The grant of a network node that provides a browser-only code, or undefined for any other integration. */
export function browserCallsOf (declaration: Integration, view: Pick<StandardRegistryView, 'isBrowserOnly' | 'describe'>): BrowserCalls | undefined {
  if (declaration.type !== 'network-node') return undefined
  const codes = [...new Set(declaration.codes.filter((code) => view.isBrowserOnly(code)))]
  if (codes.length === 0) return undefined
  const groups = codes.flatMap((code) => view.describe(code)?.groups ?? [])
  const learns = [...new Set(groups.map((group) => group.learns))]
  return { ...browserCallsRow(groups.map((group) => group.risk)), codes, detail: learns.map((line) => `It learns ${line.replace(/\.$/, '')}.`).join('\n') }
}

/** Whether the codes a grant covers hold one that `installed`, the declaration the person accepted, did not list: the grant is asked again at an update. */
export function browserCallsGrew (installed: Integration, covers: readonly string[] | undefined): boolean {
  const held = installed.type === 'network-node' ? installed.codes : []
  return (covers ?? []).some((code) => !held.includes(code))
}
