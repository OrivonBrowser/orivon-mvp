// The node's page telling the package's main side about itself. The settings the person makes on the package's page live in this page's storage, and the package's main side keeps a copy of them (`../main/node-settings/`) that answers the reader's lookup switch and gives a private window its values,
// so the page says them there (`../node-report.ts`): at its start, at each change of them, and whenever anything it says changes (the router's answer, how the node was started). It says where the node stands in
// being reached the same way, which is what the report's `publishing.reach` and the notice "Visitors cannot open this site now" are made of, and what it counts of its calls (`../publish-report.ts`).
// Nothing is said until the page has taken in the settings an earlier version kept (`watch` is started by then), so a default is never read for a value the person set. A report that could not be delivered is sent again at the next look, so the main side never holds an older reading than the last one that got through. Durable: the door and the clock come in.
import { reportOf } from '../node-report.js'
import { reportKeyOf } from '../publish-report.js'
import type { PublishReport } from '../publish-report.js'
import type { PublishPort } from './publish-port.js'
import type { OpenPortChoice } from './open-port-choice.js'
import type { NodeSettingsStore } from './settings.js'

/** How often the page looks at what it says and at what it is asked. */
export const REPORT_EVERY_MS = 2_000

export interface ReporterDeps {
  readonly settings: Pick<NodeSettingsStore, 'view'>
  readonly publishing: Pick<PublishPort, 'mapping' | 'via' | 'fellBack' | 'punchable' | 'port' | 'settled'>
  /** The person's earlier choice of opening a port: while it is "off" and not yet carried, the report asks the browser to withdraw the router grant, and the choice is kept as carried once it was taken. */
  readonly portChoice: Pick<OpenPortChoice, 'pending' | 'delivered'>
  /** What the page counts of the calls it answers, said to the package's main side beside the report, one report for each group of counts and one for the state (`../publish-report.ts`). */
  readonly notes?: { readonly reports: () => readonly PublishReport[] }
  /** Says the report to the package's main side; false when it was not taken. Never rejects. */
  readonly post: (body: string) => Promise<boolean>
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (timer: unknown) => void
  readonly log?: (line: string) => void
}

export interface Reporter {
  /** Looks at what the page says, once; nothing before `watch` started. Never rejects. */
  readonly tick: () => Promise<void>
  /** Looks now and then every `REPORT_EVERY_MS`; returns the stop. */
  readonly watch: () => () => void
}

export function createReporter (deps: ReporterDeps): Reporter {
  const log = deps.log ?? (() => {})
  const setTimer = deps.setTimer ?? ((callback: () => void, ms: number) => setInterval(callback, ms))
  const clearTimer = deps.clearTimer ?? ((timer: unknown) => { clearInterval(timer as ReturnType<typeof setInterval>) })
  /** The report the main side holds now, as text. */
  let said: string | undefined
  /** The reports of counts the main side holds now, each by what it says (a group or the state), as text. */
  const countsSaidBefore = new Map<string, string>()
  let running: Promise<void> | undefined
  /** Whether the page may say anything yet: not before it has taken the settings an earlier version kept, or a default it says would be read for the person's value. */
  let live = false

  async function look (): Promise<void> {
    const { publishing } = deps
    const withdraw = deps.portChoice.pending()
    const body = JSON.stringify({ report: reportOf(deps.settings.view(), { mapping: publishing.mapping(), via: publishing.via(), fellBack: publishing.fellBack(), punchable: publishing.punchable(), port: publishing.port(), settled: publishing.settled() }, withdraw) })
    if (body !== said) {
      if (await deps.post(body).catch(() => false)) {
        said = body
        if (withdraw) deps.portChoice.delivered()
      } else log('[ipfs-report] the report was not taken, and is sent again')
    }
    await countsSaid()
  }

  /** What the page counts, said when it changed: a report that was not taken is sent again at the next look. */
  async function countsSaid (): Promise<void> {
    for (const report of deps.notes?.reports() ?? []) {
      const counted = JSON.stringify({ report })
      const key = reportKeyOf(report)
      if (countsSaidBefore.get(key) === counted) continue
      if (await deps.post(counted).catch(() => false)) countsSaidBefore.set(key, counted)
      else log('[ipfs-report] the counts were not taken, and are sent again')
    }
  }

  const tick = async (): Promise<void> => {
    if (!live) return
    // One look at a time: a second asked while one runs waits for it, so a slow door never queues reports behind each other.
    running = (running ?? Promise.resolve()).then(look, look).catch(() => {})
    await running
  }

  return {
    tick,
    watch: () => {
      live = true
      void tick()
      const timer = setTimer(() => { void tick() }, REPORT_EVERY_MS)
      return () => {
        live = false
        clearTimer(timer)
      }
    }
  }
}
