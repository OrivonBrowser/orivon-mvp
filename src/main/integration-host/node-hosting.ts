// How an install tests a network node it is adding, a page or a component (a page node, or a data source that runs as a page, is a
// page), before anything of it is written: the host is started over the bundle the install just pinned, with no grant, given the network
// its declaration declares (every socket it opens is refused before the broker is asked, and the broker refuses each one as it does a running one's with nothing granted), and the vectors of each code reach the node through the channel of that host, below the router and its collapse of every
// failure to `unavailable`, so the code the node reports is the code a vector reads. The host runs under the test principal of its origin and id, which no installed integration or on-the-fly copy shares, and its session is cleared before it starts, so a crash
// that left one never lets the next check reopen it, and again when it is ended, before the install goes on. No Electron.
import { moduleCodeOf } from '../../broker/policy/standard-code.js'
import { parseTestPrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { Integration } from '../../contracts/index.js'
import { hostCodesOf, usesOf } from '../../integrations/dependency-graph.js'
import type { LoaderStorage } from '../../loader/index.js'
import { topLevel } from '../../standards/call-context.js'
import type { NodeHosting, NodeRegistry } from '../integrations/node-hosting.js'
import { PROVIDE_WAIT_MS } from './channel.js'
import type { ChannelHub } from './channel-hub.js'
import type { AcquireResult, HostSpec } from './host-pool.js'
import { checkedHostSpec, functionsAnsweredBy, libraryLinks } from './installed-host-spec.js'

/** How long a vector may wait when its function names no deadline of its own. */
const DEFAULT_DEADLINE_MS = 10_000

export interface NodeHostingDeps {
  /** The pool of hosts, read when a node is started: the browser publishes it after the install is wired. */
  readonly host: () => { readonly startUnderTest: (spec: HostSpec) => Promise<AcquireResult>, readonly end: (principal: Principal) => Promise<void> } | undefined
  readonly hub: () => Pick<ChannelHub, 'channelFor' | 'expecting'> | undefined
  /** Where the host reads the origin's pinned bundle. */
  readonly storage: (origin: string) => LoaderStorage
  /** The libraries the origin has added already, which a component under test links as it would once added. */
  readonly libraries?: (origin: string) => readonly Integration[]
  readonly registry: NodeRegistry
  readonly now?: () => number
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error)

export function createNodeHosting (deps: NodeHostingDeps): NodeHosting {
  const now = deps.now ?? Date.now
  return {
    async start ({ origin, declaration, bundleHash, registry = deps.registry, libraries = [], networks }) {
      const host = deps.host()
      // Before the hub is read: the hub attaches the pool's hooks when it is first made, so one made with no pool would hold none for the session.
      if (host === undefined) return { ok: false, reason: 'the pool of hosts is not published yet' }
      const hub = deps.hub()
      const spec = checkedHostSpec(origin, declaration, deps.storage(origin), bundleHash, functionsAnsweredBy(registry), libraryLinks(origin, [...libraries, ...deps.libraries?.(origin) ?? []]))
      // Each reason is its own words: a report that says only that no host can be started leaves the person and the reader of a log to guess which part it was.
      if (hub === undefined) return { ok: false, reason: 'the channels of the hosted integrations are not published yet' }
      if (spec === null) return { ok: false, reason: 'its declaration gives no page or component to start' }
      const { principal } = spec
      // The one principal a check starts or ends is the test principal: a spec that names any other (an installed integration's, or the site's copy of it) is refused before anything is expected, started or ended, so no path below, the failure path included, can end a host this check does not own.
      if (parseTestPrincipal(principal) === null) return { ok: false, reason: 'its host would not run under the test principal' }
      // Given before the host is forked, which is when its channel is made.
      const withdraw = hub.expecting(principal, { provides: hostCodesOf(declaration), uses: usesOf(declaration).map((use) => use.code) }, (code) => registry.functionsFor(code), networks)
      const leaving = new AbortController()
      const end = async (): Promise<void> => {
        leaving.abort()
        try {
          await host.end(principal)
        } finally {
          withdraw()
        }
      }
      try {
        // A check starts from nothing: what a crash left in the test principal's session mid-check is never reopened. Installs, updates and removals share one queue, so no other check of this principal is running.
        await host.end(principal)
        const started = await host.startUnderTest(spec)
        if (!started.ok) throw new Error(started.detail ?? started.reason)
        const channel = await hub.channelFor(principal)
        return {
          ok: true,
          answeredGroups: async (code, groups) => {
            const functions = Object.entries(registry.lookup(code)?.functions ?? {})
            const left = await channel.leftOut(moduleCodeOf(code) ?? code, { deadlineAt: now() + PROVIDE_WAIT_MS, signal: leaving.signal })
            return groups.filter((group) => {
              const own = functions.filter(([, spec]) => spec.group === group)
              return own.length === 0 || own.some(([fn]) => !left.has(fn))
            })
          },
          invokeFor: (code) => async (fn, args) => {
            const started = now()
            const deadlineMs = registry.lookup(code)?.functions[fn]?.deadlineMs ?? DEFAULT_DEADLINE_MS
            const serves = topLevel(principal, started, deadlineMs)
            return await channel.call({ code: moduleCodeOf(code) ?? code, fn, args, depth: serves.depth, deadlineAt: serves.deadlineAt, signal: leaving.signal, serves })
          },
          end
        }
      } catch (error) {
        await end().catch(() => undefined)
        return { ok: false, reason: messageOf(error) }
      }
    }
  }
}
