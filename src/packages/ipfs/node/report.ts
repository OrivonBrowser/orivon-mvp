// The node's page telling the package's main side about itself, and hearing the one thing it is asked back. The settings the person makes on the package's page live in this page's storage, and the
// browser's announcer reads them from the package's main side, so the page says them there (`../node-report.ts`): at its start, at each change of them, and whenever anything it says changes (the router's answer,
// how the node was started). It says where the node stands in being reached the same way, which is what the report's `publishing.reach` and the notice "Visitors cannot open this site now" are made of.
// What it hears back is the cause the announcer was given for punching that cannot work, and it acts on it as it does on the node's own word: the node is started again to listen on its port, once.
// Nothing is said until the page has taken in the settings an earlier version kept (`watch` is started by then), so a default is never read for a value the person set. A report that could not be delivered is sent again at the next look, so the main side never holds an older reading than the last one that got through. Durable: the door and the clock come in.
import { PUNCH_FAILURES } from '../../../protocols/ipfs-node/reach.js'
import type { PunchFailure } from '../../../protocols/ipfs-node/reach.js'
import { PUNCH_FAILED_VALUE, reportOf } from '../node-report.js'
import type { PublishPort } from './publish-port.js'
import type { NodeSettingsStore } from './settings.js'

/** How often the page looks at what it says and at what it is asked. */
export const REPORT_EVERY_MS = 2_000

export interface ReporterDeps {
  readonly settings: Pick<NodeSettingsStore, 'view'>
  readonly publishing: Pick<PublishPort, 'mapping' | 'via' | 'fellBack' | 'punchable' | 'port' | 'settled' | 'punchFailed'>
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
  let running: Promise<void> | undefined
  /** Whether the page may say anything yet: not before it has taken the settings an earlier version kept, or a default it says would be read for the person's value. */
  let live = false

  async function look (): Promise<void> {
    const asked = causeOf((await deps.values().catch(() => undefined))?.[PUNCH_FAILED_VALUE])
    if (asked !== undefined && deps.publishing.punchFailed(asked)) log('[ipfs-report] the browser asked the node to listen on its port instead of punching')
    const { publishing } = deps
    const body = JSON.stringify({ report: reportOf(deps.settings.view(), { mapping: publishing.mapping(), via: publishing.via(), fellBack: publishing.fellBack(), punchable: publishing.punchable(), port: publishing.port(), settled: publishing.settled() }) })
    if (body === said) return
    if (await deps.post(body).catch(() => false)) said = body
    else log('[ipfs-report] the report was not taken, and is sent again')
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
