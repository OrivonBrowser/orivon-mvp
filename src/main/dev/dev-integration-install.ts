// Test builds only: installs an integration that hosts a page past the one check an ordinary build still makes (that this build
// can run its hosting), and starts its host with no tab of its site open, so an end-to-end run can prove what a running host
// does to the rest of the browser. The install is the real one, over the real registry, grant records and pinned bundle, with
// the person's question answered Add to browser and every switch left on; only the hosting check is skipped, so conformance
// and the other refusals run as they do in production. Gated on the compiled-in flag of the developer grant, so an ordinary
// build carries none of it: scripts/guards/dev-grant-absent.mjs looks for the global below in the output. Reachable only from
// Node code already running in this process (Playwright's evaluate()), never from a renderer.
import { app, webContents } from 'electron'
import type { WebContents } from 'electron'
import type { Principal } from '../../broker/policy/principal.js'
import { patternSetFromCapabilities } from '../../broker/policy/manifest-patterns.js'
import { modeOf, setMode } from '../agent-floor/seat.js'
import { createPageTracker } from '../children/page-tracker.js'
import { watchPages } from '../children/watch-pages.js'
import type { HistoryService } from '../history/history-service.js'
import type { HostPoolReading } from '../integration-host/host-pool.js'
import { isIntegrationHost } from '../integration-host/host-view.js'
import type { TunnelKind } from '../route/route-state.js'
import type { IntegrationHost } from '../integration-host/integration-host-subsystem.js'
import { move } from '../../integrations/registry-edit.js'
import { capabilityOfGrantId } from '../integrations/capability-grant-id.js'
import { ADD_TO_BROWSER } from '../integrations/install-prompt.js'
import { createInstallRunner } from '../integrations/install-runner.js'
import type { InstallRunDeps, InstallRunResult } from '../integrations/install-runner.js'
import type { Turns } from '../integrations/turns.js'
import { hostedChannelsOf } from '../standards/hosted-providers.js'
import type { StandardsService } from '../standards/standards-service.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { conformanceStandIn, createHostCallSeam } from './dev-integration-calls.js'
import { callPageFunction } from './dev-page-call.js'
import type { HostCallSeam } from './dev-integration-calls.js'
import { createLifetimeSeam } from './dev-integration-lifetime.js'
import type { LifetimeSeam } from './dev-integration-lifetime.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** One host's view as the process holds it. */
export interface HostFacts {
  readonly url: string
  readonly pid: number
  readonly type: string
  /** Where the session keeps its data on disk; null for an in-memory session. */
  readonly storagePath: string | null
}

export interface IntegrationHostSeam extends HostCallSeam, LifetimeSeam {
  /** Installs what the site at `url` offers, the question answered Add to browser. */
  install: (url: string, ids?: readonly string[]) => Promise<InstallRunResult>
  /** Puts the row of integration `id` under `key` at place `index` among the rows of that key, as dragging it on the Integrations page does. */
  place: (id: string, key: string, index: number) => { readonly ok: boolean, readonly reason?: string }
  /** Starts the host of `principal` and resolves once its document is up. */
  start: (principal: Principal) => Promise<{ readonly ok: boolean, readonly reason?: string, readonly detail?: string }>
  /** Ends it as removing the integration does. */
  end: (principal: Principal) => Promise<void>
  /** Puts its host to sleep as an idle host is: its process leaves and its storage stays, so the next start finds what the document kept. */
  sleep: (principal: Principal) => Promise<void>
  /** Where the loopback SOCKS5 server of a tunnel integration listens, and the password it takes; starts it when it does not run. */
  tunnelServer: (principal: Principal) => Promise<{ readonly port: number, readonly secret: string }>
  /** The principals whose host holds a view now. */
  live: () => readonly Principal[]
  /** Each host the pool holds, with its kind and whether it runs in the background, and the last one the machine's memory put to sleep. */
  poolReading: () => HostPoolReading
  /** Every web contents the process holds that is an integration's, whatever the pool says. */
  hosts: () => readonly HostFacts[]
  /** Calls the host page's global function `name` with one argument and returns what it resolves to; the host of the integration's instance on the tunnel `route` when one is given, the host of its own route otherwise. */
  call: (principal: Principal, name: string, argument?: unknown, route?: TunnelKind) => Promise<unknown>
  /** Live pages the page tracker counts at `origin`: a host is no page, so it adds none. */
  pagesAt: (origin: string) => number
  /** The addresses in the profile's history that start with `prefix`; null when the history is not reachable from here. */
  historyUnder: (prefix: string) => readonly string[] | null
  /** What the host document is handed: the type and members of `window.orivonIntegration`. */
  surface: (principal: Principal) => Promise<unknown>
  /**
   * Calls a function a component's host provided for `code`, as the channel does, with `deadlineMs` left; resolves with what it
   * answered or the code it failed with. `answers` stands in for the codes the call asks for: each function answers its fixed value.
   */
  callProvided: (principal: Principal, code: string, fn: string, args: readonly unknown[], deadlineMs: number, answers?: Readonly<Record<string, Readonly<Record<string, unknown>>>>) => Promise<unknown>
  /** How many Workers the component's host has started so far. */
  componentWorkers: (principal: Principal) => Promise<number>
  /** Switches off the grant of the integration's type, as taking its network back does; the integration stays installed. */
  takeBackNetwork: (principal: Principal) => Promise<void>
  /** Switches the grant row `id` of the integration on or off, as its switch on the detail page does, or takes a capability kind (`capability:<kind>`) from the grant ledger and gives it back; the integration stays installed. */
  setGrant: (principal: Principal, id: string, on: boolean) => Promise<void>
  /** Puts the AI agent `principal` in `mode` as the person's own choice does, and reports the mode it is in now. */
  setAgentMode: (principal: Principal, mode: string) => { readonly ok: boolean, readonly reason?: string, readonly mode: string }
}

declare global {
  // Undefined except inside a process this seam was installed in.
  var __orivonDevIntegrationHosting: IntegrationHostSeam | undefined
}

const SURFACE = `(() => {
  const host = window.orivonIntegration
  return { type: typeof host, keys: host === undefined ? [] : Object.keys(host).sort(), version: host === undefined ? null : host.version, provide: typeof host?.provide, use: typeof host?.use, agent: host?.agent === undefined ? null : Object.keys(host.agent).sort() }
})()`

/** The world Electron runs a preload in when context isolation is on. */
const PRELOAD_WORLD = 999

/** Arguments as source text; a byte string is written as an array and rebuilt, since JSON has none. */
function jsonOf (args: readonly unknown[]): string {
  return `(${JSON.stringify(args, (_key, value: unknown) => value instanceof Uint8Array ? { __bytes: [...value] } : value)}).map(function revive (v) { return v && typeof v === 'object' ? (Array.isArray(v) ? v.map(revive) : v.__bytes ? new Uint8Array(v.__bytes) : Object.fromEntries(Object.entries(v).map(function (e) { return [e[0], revive(e[1])] }))) : v })`
}

let shellHistory: Pick<HistoryService, 'list'> | undefined

/** Test builds only: hands the seam the shell's history, which exists once the shell does. */
export function provideHistoryToHostSeam (history: Pick<HistoryService, 'list'>): void {
  if (SEAM_ENABLED) shellHistory = history
}

function contentsOf (host: IntegrationHost, principal: Principal, route?: TunnelKind): WebContents {
  const pid = host.adapterOf(principal, route)?.pid
  const found = webContents.getAllWebContents().find((candidate) => isIntegrationHost(candidate) && !candidate.isDestroyed() && candidate.getOSProcessId() === pid)
  if (pid === undefined || found === undefined) throw new Error(`no host is running for ${principal}${route === undefined ? '' : ` on the ${route} tunnel`}`)
  return found
}

/**
 * Test builds only: how the vectors of a code reach the integration that provides it, for an install that runs through the
 * ordinary service. A run with no network cannot reach the installed page, so each vector that expects a refusal is answered with
 * it (`conformanceStandIn`). An ordinary build has none: its installs reach the integration through its channel.
 */
export function testBuildInvokeFor (view: Pick<StandardRegistryView, 'lookup'>): InstallRunDeps['invokeFor'] {
  return SEAM_ENABLED ? conformanceStandIn(view) : undefined
}

/** Installs the seam when this is a test build. `install` is what the ordinary install is made of, and `turns` the ones every install and removal of the profile takes, so a seam install never overlaps one. */
export function installIntegrationHostSeam (install: InstallRunDeps, host: IntegrationHost | undefined, standards: StandardsService, turns?: Turns): void {
  if (!SEAM_ENABLED || host === undefined) return
  // No replacement is offered here: this seam answers every question with its second button, which would replace the Crypto.
  const { replaceOffer: _replaceOffer, ...withoutReplace } = install
  const runner = createInstallRunner({
    ...withoutReplace,
    skipRunnableGate: true,
    invokeFor: conformanceStandIn(install.standards.view),
    ask: async (_caller, spec) => ({ response: ADD_TO_BROWSER, checkboxChecked: false, clicked: true, chosen: (spec.choices ?? []).map((choice) => choice.id) })
  }, turns)
  // Its own tracker over the same event the shell's is fed from, so a host that counted as a page would show here.
  const pages = createPageTracker()
  watchPages(app, pages, isIntegrationHost)
  globalThis.__orivonDevIntegrationHosting = {
    ...createHostCallSeam({ router: standards.router, providers: standards.providers, tracker: standards.tracker, channels: () => hostedChannelsOf(standards) }),
    ...createLifetimeSeam(host.lifetime),
    install: async (url, ids) => await runner.install({ hintedUrl: url, ...(ids === undefined ? {} : { ids }) }),
    place: (id, key, index) => {
      const result = install.integrations.change((entries) => move(entries, { id, key }, index))
      return result.ok ? { ok: true } : { ok: false, reason: result.reason }
    },
    start: async (principal) => {
      const result = await host.start(principal)
      return result.ok ? { ok: true } : { ok: false, reason: result.reason, ...(result.detail === undefined ? {} : { detail: result.detail }) }
    },
    end: async (principal) => { await host.end(principal) },
    sleep: async (principal) => { await host.sleep(principal) },
    tunnelServer: async (principal) => await host.tunnels.endpoint(principal),
    live: () => host.live(),
    poolReading: () => host.reading(),
    hosts: () => webContents.getAllWebContents().filter((candidate) => isIntegrationHost(candidate) && !candidate.isDestroyed()).map((candidate) => ({
      url: candidate.getURL(),
      pid: candidate.getOSProcessId(),
      type: candidate.getType(),
      storagePath: candidate.session.storagePath ?? null
    })),
    pagesAt: (origin) => pages.countAt(origin),
    historyUnder: (prefix) => shellHistory === undefined ? null : shellHistory.list().filter((entry) => entry.url.startsWith(prefix)).map((entry) => entry.url),
    call: async (principal, name, argument, route) => await callPageFunction(contentsOf(host, principal, route), name, argument),
    surface: async (principal) => await contentsOf(host, principal).executeJavaScript(SURFACE),
    callProvided: async (principal, code, fn, args, deadlineMs, answers) => await contentsOf(host, principal).executeJavaScriptInIsolatedWorld(PRELOAD_WORLD, [{ code: `__orivonDevComponent.call(${JSON.stringify(code)}, ${JSON.stringify(fn)}, ${jsonOf(args)}, ${String(deadlineMs)}, ${JSON.stringify(answers ?? {})})` }]),
    componentWorkers: async (principal) => await contentsOf(host, principal).executeJavaScriptInIsolatedWorld(PRELOAD_WORLD, [{ code: '__orivonDevComponent.workers()' }]) as number,
    takeBackNetwork: async (principal) => {
      const record = install.integrations.grants.get(principal)
      if (record === undefined) throw new Error(`no record is held for ${principal}`)
      install.integrations.grants.put({ ...record, grants: record.grants.map((item) => item.id === record.type ? { ...item, on: false } : item) })
    },
    setGrant: async (principal, id, on) => {
      const kind = capabilityOfGrantId(id)
      if (kind !== undefined) {
        // A kind is the ledger's: taken back it is revoked there, and given back it is granted over what the declaration lists.
        const patterns = patternSetFromCapabilities(install.integrations.entries().find((entry) => entry.principal === principal)?.declaration?.capabilities ?? {})[kind]
        if (patterns === undefined) throw new Error(`no ${kind} is declared for ${principal}`)
        if (on) await install.broker.grant(principal, kind, patterns)
        else await install.broker.revokePersisted(principal, kind)
        return
      }
      const record = install.integrations.grants.get(principal)
      if (record === undefined || !record.grants.some((item) => item.id === id)) throw new Error(`no grant ${id} is held for ${principal}`)
      install.integrations.grants.put({ ...record, grants: record.grants.map((item) => item.id === id ? { ...item, on } : item) })
    },
    setAgentMode: (principal, mode) => {
      const result = setMode(principal, mode)
      return result.ok ? { ok: true, mode: result.mode } : { ok: false, reason: result.reason, mode: modeOf(principal) }
    }
  }
}
