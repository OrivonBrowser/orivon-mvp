// The router ports of one integration's host (`orivonIntegration.router`, contracts/integration-host.ts): the browser's end of `open(port)` and
// `close(port)`. A holder of a `tcp.router` grant asks the person's router to forward a port to this computer; the router is asked for exactly
// that port, through `port-mapper.ts`, which judges every answer. This file holds the rules of the holder's side of that:
//
//   - A port is opened only while a held `tcp.router` pattern covers it, read from the broker's ledger at each ask (`patterns`), never from the
//     manifest. Without one the ask is `denied`, the same word whatever the reason (a grant not held, a port outside it, an integration switched off).
//   - Each port has a mapper of its own, so several ports of one host never replace each other, and the host holds at most `MAX_PORTS`.
//   - A port stays open until `close`, until the grant stops covering it (`recheck`, called when the ledger changes) or until the host ends (`closeAll`):
//     the browser then tells the router to let go. Nothing here outlives its host.
// Durable: the grant, the mapper and the clock come in. No Electron.

import type { Pattern, RouterMapping } from '../../contracts/index.js'
import { fail } from '../../broker/errors.js'
import { checkBind } from '../../broker/policy/bind.js'
import type { PortMapper } from './port-mapper.js'

/** The longest `open` waits for the router before it answers `searching`: a search ends by itself within twelve seconds, so this only guards a router that never reports. */
export const ANSWER_MS = 15_000
/** How many ports one host may hold open at once. */
export const MAX_PORTS = 8

export interface HostRouterDeps {
  /** The patterns of the `tcp.router` grant the integration holds now, or none when it holds none. Read at each ask. */
  readonly patterns: () => Promise<readonly Pattern[] | undefined>
  /** One mapper, for one port. */
  readonly makeMapper: () => PortMapper
  /** Whether the integration may run now: switched off, it is asked for no port. */
  readonly runs: () => boolean
  readonly answerMs?: number
  readonly log?: (line: string) => void
}

export interface HostRouter {
  /** Asks the router for `port` and answers what it said, at the latest after `ANSWER_MS`. Rejects `denied`, `invalid` and `limit`. */
  readonly open: (port: number) => Promise<RouterMapping>
  /** Tells the router to let go of `port`. A port that is not open resolves. Never rejects. */
  readonly close: (port: number) => Promise<void>
  /** Lets go of each open port the grant no longer covers. Never rejects. */
  readonly recheck: () => Promise<void>
  /** Lets go of every port, and refuses every later ask: the host has ended. Never rejects. */
  readonly closeAll: () => Promise<void>
  /** The ports held open now. */
  readonly held: () => readonly number[]
}

const isPort = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 1024 && value <= 65_535

/** Whether `patterns` cover `port`: the grammar of `listen`'s port ranges, with privileged ports never allowed. */
const covers = (patterns: readonly Pattern[] | undefined, port: number): boolean => patterns !== undefined && checkBind(patterns, port).allowed

export function createHostRouter (deps: HostRouterDeps): HostRouter {
  const answerMs = deps.answerMs ?? ANSWER_MS
  const mappers = new Map<number, PortMapper>()
  let ended = false

  async function allowed (port: number): Promise<boolean> {
    try {
      return !ended && deps.runs() && covers(await deps.patterns(), port)
    } catch {
      return false
    }
  }

  async function release (port: number): Promise<void> {
    const mapper = mappers.get(port)
    mappers.delete(port)
    if (mapper !== undefined) await mapper.close().catch(() => {})
  }

  return {
    open: async (port) => {
      if (!isPort(port)) throw fail('invalid', 'router.open takes a whole port number from 1024 to 65535')
      if (!(await allowed(port))) throw fail('denied', 'no router port was authorised')
      const held = mappers.get(port)
      if (held !== undefined) return held.state()
      if (mappers.size >= MAX_PORTS) throw fail('limit', 'this integration holds as many router ports as it may')
      const mapper = deps.makeMapper()
      mappers.set(port, mapper)
      let timer: ReturnType<typeof setTimeout> | undefined
      const said = await Promise.race([
        mapper.open(port),
        new Promise<RouterMapping>((resolve) => { timer = setTimeout(() => { resolve(mapper.state()) }, answerMs); timer.unref() })
      ])
      clearTimeout(timer)
      // The host ended, the port was closed, or the grant stopped covering it while the router was asked: nothing stays open for it, and the answer is `off`, never the
      // search's own, which may be `mapped` for a port this host no longer holds.
      if (ended || mappers.get(port) !== mapper) {
        await mapper.close().catch(() => {})
        return { state: 'off' }
      }
      // A router that did not map holds nothing, so the next ask asks it again: a router that was off, or found later, is not asked once for good.
      else if (said.state !== 'mapped' && said.state !== 'searching') await release(port)
      return said
    },

    close: async (port) => { await release(port) },

    recheck: async () => {
      try {
        const patterns = deps.runs() ? await deps.patterns() : undefined
        for (const port of [...mappers.keys()]) if (!covers(patterns, port)) await release(port)
      } catch (error) {
        // A ledger that cannot be read covers nothing.
        deps.log?.(`[router] checking the held ports failed: ${String(error)}`)
        for (const port of [...mappers.keys()]) await release(port)
      }
    },

    closeAll: async () => {
      ended = true
      await Promise.all([...mappers.keys()].map(async (port) => { await release(port) }))
    },

    held: () => [...mappers.keys()]
  }
}
