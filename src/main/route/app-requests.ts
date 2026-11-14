// Where the requests made with no session (a utility process's `net`, the runtime's own, the verifier host's) go: `app.setProxy`. They
// follow the shared identity: its front while the whole browser is on a tunnel, else the bridge while the mirror carries the computer's
// setting on it, else Orivon's composed script where the mirror holds one (so that a name on the integration path reaches the name
// front here too), else the system's proxy. A front that cannot be had stops them. Electron-free over the calls it is handed.

import type { Session } from 'electron'
import { within } from './within.js'

/** What a proxy is set to: Electron's own shape. */
type AppProxyConfig = Parameters<Session['setProxy']>[0]

/** The rule that reaches nothing bypasses nothing: the implicit bypass of loopback and link-local is cancelled too. */
export const CONFINED_BYPASS = '<-loopback>'

export interface AppRequestsDeps {
  /** Points the requests made with no session at a proxy. */
  readonly setAppProxy?: ((config: AppProxyConfig) => Promise<void>) | undefined
  /** The port of the shared identity's front, started when asked. */
  readonly frontPort: () => Promise<number>
  /** The host rules the requests reach without the front: this machine and nothing else. */
  readonly routedBypass: string
  /** The rule that reaches nothing. */
  readonly unreachable: () => string
  /** The bridge's config while the sessions that follow the system are set to it: the bridge decides every host for them, so it does for these requests too, and a name on the integration path never meets the computer's own setting here. */
  readonly bridge?: (() => AppProxyConfig | undefined) | undefined
  /** The composed script the sessions that follow the system are set to now, while the mirror holds one. */
  readonly composed?: (() => AppProxyConfig | undefined) | undefined
  /** What they are pointed at when no script is composed, in place of the system's proxy, which would ignore a proxy the start names: that proxy. */
  readonly base?: AppProxyConfig | undefined
  readonly callMs: number
}

export interface AppRequests {
  /** Stops them now, ahead of the queue: a request fails until `point` runs and none goes direct. */
  readonly stop: () => void
  /** Points them where the shared identity is: its front when `routed`, else the bridge, else the composed script, else the proxy the start names or the system's. Waits for a stop under way. */
  readonly point: (routed: boolean) => Promise<void>
  /** Sets them again to what they were last set to, for a network service that starts with the launch's own proxy: nothing when they were never set. */
  readonly resend: () => Promise<void>
}

export function createAppRequests (deps: AppRequestsDeps): AppRequests {
  const { setAppProxy, callMs } = deps
  let stopped: Promise<unknown> = Promise.resolve()
  /** What the requests were last set to, noted as the call is made and not when it ends: a call that ends late, or never, still left them on it, and a set again must not send an older one. Undefined while none was. */
  let last: AppProxyConfig | undefined
  const confine = async (): Promise<void> => {
    if (setAppProxy === undefined) return
    last = { mode: 'fixed_servers', proxyRules: deps.unreachable(), proxyBypassRules: CONFINED_BYPASS }
    await within(setAppProxy(last), callMs)
  }
  return {
    stop: () => {
      if (setAppProxy === undefined) return
      stopped = confine().catch((error: unknown) => { console.error('[route] could not stop the runtime\'s own requests:', error) })
    },
    resend: async () => {
      await stopped
      if (setAppProxy === undefined || last === undefined) return
      await within(setAppProxy(last), callMs)
    },
    point: async (routed) => {
      await stopped
      if (setAppProxy === undefined) return
      try {
        const config: AppProxyConfig = routed
          ? { mode: 'fixed_servers', proxyRules: `http://127.0.0.1:${String(await deps.frontPort())}`, proxyBypassRules: deps.routedBypass }
          : deps.bridge?.() ?? deps.composed?.() ?? deps.base ?? { mode: 'system' }
        last = config
        await within(setAppProxy(config), callMs)
      } catch (error) {
        console.error('[route] could not point the runtime\'s own requests:', error)
        if (!routed) return
        try {
          await confine()
        } catch (stopping) {
          console.error('[route] could not stop the runtime\'s own requests:', stopping)
        }
      }
    }
  }
}
