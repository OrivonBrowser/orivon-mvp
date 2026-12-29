// Wiring no first frame needs, run once the first window has shown (or none will): named steps, one to a turn of the event loop, so the window's own
// page loads and is served between them. A step that needs doing before a web page loads is covered: the gate on web pages (./web-ready.ts) waits for
// the last of them. ./after-start.ts is the later list, of work that waits for the start to have ended. DESIGN.md says what belongs here.
import { holdWebContent } from './web-ready.js'

/** How long web pages wait for the steps, counted from the gate's opening: a window shows a second after it is made at the latest (`../shell/window-frame.ts`), and the steps are tens of milliseconds. */
export const AFTER_WINDOW_WEB_WAIT_MS = 10_000
/** A step that took at least this long is named in the line that says what the steps cost. */
const NAMED_STEP_MS = 20

export interface AfterWindow {
  /** Lists a step; steps run in the order listed. The start lists them all before it makes the window. */
  readonly add: (name: string, run: () => void | Promise<void>) => void
  /** The first window showed, or none will: runs the steps, the first a turn later. A second call does nothing. */
  readonly start: () => void
}

export interface AfterWindowOptions {
  readonly hold?: typeof holdWebContent
  readonly now?: () => number
  readonly log?: (line: string) => void
}

/** Makes the list and holds web pages for it: call it before the gate can open (`openWebContent`). */
export function createAfterWindow ({ hold = holdWebContent, now = () => performance.now(), log = (line) => { console.log(line) } }: AfterWindowOptions = {}): AfterWindow {
  const steps: Array<{ readonly name: string, readonly run: () => void | Promise<void> }> = []
  let started = false
  let finish: () => void = () => {}
  hold('the steps after the first window', new Promise<void>((resolve) => { finish = resolve }), AFTER_WINDOW_WEB_WAIT_MS)
  const turn = async (): Promise<void> => { await new Promise<void>((resolve) => { setImmediate(resolve) }) }
  const runAll = async (): Promise<void> => {
    const since = now()
    const slow: string[] = []
    for (const { name, run } of steps) {
      await turn()
      const from = now()
      try {
        await run()
      } catch (error) {
        console.error(`[startup] the ${name} step after the first window failed:`, error)
      }
      const took = Math.round(now() - from)
      if (took >= NAMED_STEP_MS) slow.push(`${name} ${String(took)} ms`)
    }
    log(`[startup] ${String(steps.length)} steps after the first window took ${String(Math.round(now() - since))} ms${slow.length === 0 ? '' : ` (${slow.join(', ')})`}`)
    finish()
  }
  return {
    add: (name, run) => { steps.push({ name, run }) },
    start: () => {
      if (started) return
      started = true
      // orivon:floating-ok -- runAll catches everything a step can throw
      void runAll()
    }
  }
}
