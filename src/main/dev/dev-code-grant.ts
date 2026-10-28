// A way for an end-to-end spec to give a site a standard code before its page asks, as a person's Allow would. Reachable
// only from Node code already running in this process (Playwright's ElectronApplication.evaluate()), never from IPC, a
// preload or window.orivon, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts, which
// installs it. scripts/check-dev-grant-absent.mjs looks for `__orivonDevGrantCode`.
import type { Broker } from '../../broker/broker-contracts.js'

declare global {
  /**
   * Grants `groups` of `code` to `origin` as a remembered grant, through the broker's own `use.plan` and `use.grant`, so the
   * result is what an Allow on the question would have left. Returns the groups of that code the site holds afterwards: nothing
   * for a code no module defines, an empty `groups`, or groups the code does not offer a page.
   */
  var __orivonDevGrantCode: ((origin: string, code: string, groups: readonly string[]) => readonly string[]) | undefined
}

/** Installs the hook on `globalThis`; `broker` is the one the running app's IPC is wired to. */
export function installDevCodeGrantHook (broker: Pick<Broker, 'use'>): void {
  globalThis.__orivonDevGrantCode = (origin, code, groups) => {
    const plan = broker.use.plan(origin, [code], groups)
    broker.use.grant(origin, plan, { decision: 'remembered', groups: [{ code, groups }] })
    return broker.use.granted(origin).filter((row) => row.code === code).map((row) => row.group)
  }
}
