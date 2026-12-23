// What integrations say of themselves in a bug report, each under its name: the facts, which the technical details hold, and the words the
// person may add by ticking that integration's box. src/main/integration-host/ fills the reader; before that, and in a unit test, none speak.
import type { ReportFactSet, Statement } from '../../integrations/report-facts.js'
import { plainLines, quoted } from './quoted-text.js'
import { scrubDeep } from './secret-scrub.js'

export interface IntegrationStatement extends Statement {
  /** What the report page names it by; it holds no address. */
  readonly id: string
  readonly name: string
}

/** The facts of one integration as the report states them. */
export interface IntegrationReport {
  readonly name: string
  readonly facts: ReportFactSet
}

/** The words the person may add for one integration. */
export interface IntegrationDetail {
  readonly id: string
  readonly name: string
  readonly detail: string
}

/** The longest name a report shows. */
const MAX_NAME = 80

let reader: () => readonly IntegrationStatement[] = () => []

export function setIntegrationReportsReader (next: typeof reader): void {
  reader = next
}

const nameLine = (name: string): string => plainLines(name).replace(/\n/g, ' ').slice(0, MAX_NAME)

/** What integrations say now, by name. One that holds a noted secret is left out whole. It never throws: a report that cannot read them is still a report. */
function stated (): readonly IntegrationStatement[] {
  try {
    return reader()
      .filter((each) => JSON.stringify(scrubDeep(each.facts)) === JSON.stringify(each.facts))
      .map((each) => ({ ...each, name: nameLine(each.name) }))
      .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  } catch {
    return []
  }
}

export const integrationReports = (): readonly IntegrationReport[] => stated().filter((each) => Object.keys(each.facts).length > 0).map(({ name, facts }) => ({ name, facts }))

export const integrationDetails = (): readonly IntegrationDetail[] => stated().flatMap(({ id, name, detail }) => detail === undefined ? [] : [{ id, name, detail }])

/** The facts in sentences, for the report form and "Copy as text". */
export const integrationWords = (reports: readonly IntegrationReport[]): ReadonlyArray<{ readonly title: string, readonly lines: readonly string[] }> =>
  reports.map(({ name, facts }) => ({ title: name, lines: Object.keys(facts).sort().map((key) => `${key}: ${String(facts[key])}`) }))

/** The words of one integration between their marks, cut so that the whole block is at most `limit` characters; `redact` sees them whole, before any cut. */
export function detailBlock (name: string, detail: string, redact: (text: string) => string, limit: number): string {
  const who = nameLine(redact(name))
  const begin = `--- details from ${who}, included by you ---`
  const end = `--- end of the details from ${who} ---`
  const room = Math.max(0, limit - begin.length - end.length - 2)
  return [begin, quoted(redact(plainLines(detail))).slice(0, room), end].join('\n')
}
