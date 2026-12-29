// Holds a protocol row to the scheme files Orivon defines: a row that serves a scheme with a file (`src/standards/schemes/`) answers that file's
// offline vectors, through the way the row is reached, as it answers its module's. One that serves no such scheme is held to its module alone.
import type { Integration } from '../../contracts/index.js'
import { PROTOCOL_CODE } from '../../integrations/dependency-graph.js'
import type { ConformanceInvoke, ConformanceReport } from '../../standards/conformance.js'
import { schemeFile } from '../../standards/schemes/index.js'
import { runSchemeConformance } from '../../standards/schemes/run.js'
import { addReports } from './conformance-at-install.js'

/** The vectors of every listed scheme that has a file, run and added together; undefined for a declaration that is not a protocol, or serves no such scheme. */
export async function schemeConformance (declaration: Integration, code: string, invoke: ConformanceInvoke): Promise<ConformanceReport | undefined> {
  if (declaration.type !== 'protocol' || code !== PROTOCOL_CODE) return undefined
  let total: ConformanceReport | undefined
  for (const scheme of declaration.schemes) {
    const file = schemeFile(scheme)
    if (file === undefined) continue
    const report = await runSchemeConformance(file, invoke)
    total = total === undefined ? report : addReports(total, report)
  }
  return total
}
