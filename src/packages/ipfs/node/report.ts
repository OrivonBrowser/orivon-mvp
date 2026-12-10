// The node's page telling the package's main side about itself, and hearing the one thing it is asked back. The settings the person makes on the package's page live in this page's storage, and the
// browser's announcer reads them from the package's main side, so the page says them there (`../node-report.ts`): at its start, at each change of them, and whenever anything it says changes (the router's answer,
// how the node was started). It says where the node stands in being reached the same way, which is what the report's `publishing.reach` and the notice "Visitors cannot open this site now" are made of.
// What it hears back is the cause the announcer was given for punching that cannot work, and it acts on it as it does on the node's own word: the node is started again to listen on its port, once. It hears with it
// what the announcer alone knows of publishing (`told.ts`): a yes asks the router for the port and starts the node with it, and a node that holds something, or no longer does, changes whether the port is asked for.
// Nothing is said until the page has taken in the settings an earlier version kept (`watch` is started by then), so a default is never read for a value the person set. A report that could not be delivered is sent again at the next look, so the main side never holds an older reading than the last one that got through. Durable: the door and the clock come in.
import { PUNCH_FAILURES } from '../../../protocols/ipfs-node/reach.js'
import type { PunchFailure } from '../../../protocols/ipfs-node/reach.js'
import { PUNCH_FAILED_VALUE, reportOf } from '../node-report.js'
import { reportKeyOf } from '../publish-report.js'
import type { PublishReport } from '../publish-report.js'
import type { PublishPort } from './publish-port.js'
import type { OpenPortChoice } from './open-port-choice.js'
import type { NodeSettingsStore } from './settings.js'
import type { ToldOfPublishing } from './told.js'

/** How often the page looks at what it says and at what it is asked. */
export const REPORT_EVERY_MS = 2_000

export interface ReporterDeps {
  readonly settings: Pick<NodeSettingsStore, 'view'>
  readonly publishing: Pick<PublishPort, 'mapping' | 'via' | 'fellBack' | 'punchable' | 'port' | 'settled' | 'punchFailed' | 'yes' | 'changed'>
  /** What the browser's announcer says of publishing, which the publish port reads (`held`) and this takes in at each look. */
  readonly told: ToldOfPublishing
  /** The person's earlier choice of opening a port: while it is "off" and not yet carried, the report asks the browser to withdraw the router grant, and the choice is kept as carried once it was taken. */
  readonly portChoice: Pick<OpenPortChoice, 'pending' | 'delivered'>
  /** What the page counts of the calls it answers, said to the package's main side beside the report, one report for each group of counts and one for the state (`../publish-report.ts`). */
  readonly notes?: { readonly reports: () => readonly PublishReport[] }
  /** Says the report to the package's main side; false when it was not taken. Never rejects. */
  readonly post: (body: string) => Promise<boolean>
  /** The texts the main side lends this page, or undefined when they cannot be read. Never rejects. */
  readonly values: () => Promise<Readonly<Record<string, string>> | undefined>
  readonly setTimer?: (callback: () => void, ms: number) => unknown
  readonly clearTimer?: (timer: unknown) => void
  readonly log?: (line: string) => void
}

export interface Reporter {
  /** Looks at what the main side asks and at what the page says, once; nothing before `watch` started. Never rejects. */
  readonly tick: () => Promise<void>
  /** Takes in whether the node holds something it announces, once, without anything else: a node reads it before its start options are, so a node that holds something starts with its port. Never rejects. */
  readonly hear: () => Promise<void>
  /** Looks now and then every `REPORT_EVERY_MS`; returns the stop. */
  readonly watch: () => () => void
}

const causeOf = (value: string | undefined): PunchFailure | undefined => PUNCH_FAILURES.find((failure) => failure === value)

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

  /** Whether the node holds something it announces changed as the values say: the router is asked for the port, or told to let go, as it is wanted now. */
  function heard (values: Readonly<Record<string, string>> | undefined): void {
    if (deps.told.takeHeld(values)) deps.publishing.changed()
  }

  async function look (): Promise<void> {
    const values = await deps.values().catch(() => undefined)
    const asked = causeOf(values?.[PUNCH_FAILED_VALUE])
    if (asked !== undefined && deps.publishing.punchFailed(asked)) log('[ipfs-report] the browser asked the node to listen on its port instead of punching')
    heard(values)
    // A yes asks the router and starts the node with the port, which takes as long as the router does: the look does not wait for it.
    if (deps.told.takeYes(values)) void deps.publishing.yes()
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
    hear: async () => { heard(await deps.values().catch(() => undefined)) },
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
