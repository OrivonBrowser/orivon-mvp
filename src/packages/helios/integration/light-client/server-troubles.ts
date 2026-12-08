// What the execution servers answered badly while one read was being answered, for the one log line of a read that fails: the
// words of Helios's own error name one server's refusal and hide the rest. Each trouble is a status or a code, never a
// server's text, and each server is shown masked as everywhere else in the log.

import { causes } from '../../../../protocols/resolution/eth-call.js'
import { maskEndpoint } from '../../../../protocols/servers/endpoint-mask.js'
import { NO_ANSWER } from './rpc-failover.js'

/** What a failed read carries of the servers it asked, as one line. */
const TROUBLES = 'serverTroubles'

/** How telling a problem is of why a read could not be answered: a rate limit first (a read asked later may succeed), then an outage, then a refusal that is the same each time. */
function rank (problem: string): number {
  if (problem === 'answered 429') return 0
  return problem === NO_ANSWER || problem.startsWith('could not be reached') || /^answered 5\d\d$/.test(problem) ? 1 : 2
}

export interface Watch {
  /** Each server's trouble since the watch began, the most telling first, or nothing when no server was in trouble. */
  readonly troubles: () => string | undefined
  readonly stop: () => void
}

export class ServerTroubles {
  private readonly watching = new Set<Map<string, Set<string>>>()

  /** Hears each outcome of an execution server, as `failoverRpc`'s `note` does: `undefined` when it answered, else why not. */
  heard (endpoint: string, problem: string | undefined): void {
    if (problem === undefined) return
    for (const seen of this.watching) {
      const own = seen.get(endpoint) ?? new Set<string>()
      own.add(problem)
      seen.set(endpoint, own)
    }
  }

  /** Starts listening for the troubles of one read. Every server heard from while it runs is named, whichever request of the read it answered. */
  watch (): Watch {
    const seen = new Map<string, Set<string>>()
    this.watching.add(seen)
    return {
      troubles: () => {
        const servers = [...seen].map(([endpoint, problems]) => ({ endpoint, problems: [...problems].sort((a, b) => rank(a) - rank(b)) }))
        if (servers.length === 0) return undefined
        servers.sort((a, b) => rank(a.problems[0]!) - rank(b.problems[0]!))
        return servers.map(({ endpoint, problems }) => `${maskEndpoint(endpoint)} ${problems.join(', ')}`).join('; ')
      },
      stop: () => { this.watching.delete(seen) }
    }
  }
}

/** `error` marked with what the servers answered while it was being read, when they were in trouble. */
export function withServerTroubles (error: unknown, troubles: string | undefined): unknown {
  if (troubles === undefined || typeof error !== 'object' || error === null) return error
  return Object.assign(error, { [TROUBLES]: troubles })
}

/** The servers' troubles an error was marked with, looking along its causes. */
export function serverTroublesOf (error: unknown): string | undefined {
  for (const cause of causes(error)) {
    const troubles = typeof cause === 'object' && cause !== null ? (cause as Record<string, unknown>)[TROUBLES] : undefined
    if (typeof troubles === 'string') return troubles
  }
  return undefined
}
