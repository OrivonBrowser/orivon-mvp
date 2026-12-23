// How often each Ethereum server answered, stopped part way, refused, stayed silent or could not be found, for the bug report: counts and
// a place in the list asked, never an address. A problem is read from the fixed words `rpc-failover.ts` makes of it.

import type { WebFetch } from '../../../../protocols/verifier-host/egress.js'
import { CUT_SHORT, NO_ANSWER, problemOf } from './rpc-failover.js'

export const SERVER_OUTCOMES = ['answered', 'cut', 'refused', 'silent', 'nameNotFound', 'unreachable'] as const
export type ServerOutcome = typeof SERVER_OUTCOMES[number]
export const SERVER_ROLES = ['execution', 'consensus', 'checkpoint'] as const
export type ServerRole = typeof SERVER_ROLES[number]

/** One server's counts. `place`: where it stands in the list asked, from 1. */
export type ServerCounts = { readonly role: ServerRole, readonly place: number } & Readonly<Record<ServerOutcome, number>>

/** What `problem`, as `rpc-failover.ts` words it, says happened; no problem is an answer. */
export function outcomeOf (problem: string | undefined): ServerOutcome {
  if (problem === undefined) return 'answered'
  if (problem === CUT_SHORT) return 'cut'
  if (problem === NO_ANSWER) return 'silent'
  if (problem.startsWith('answered')) return 'refused'
  const code = /\(([A-Z0-9_]+)\)$/.exec(problem)?.[1] ?? ''
  if (/NAME_NOT_RESOLVED|NAME_RESOLUTION_FAILED|ENOTFOUND|EAI_AGAIN/.test(code)) return 'nameNotFound'
  if (/TIMED_OUT|ETIMEDOUT/.test(code)) return 'silent'
  return /REFUSED|RESET|BLOCKED/.test(code) ? 'refused' : 'unreachable'
}

export class ServerTally {
  private readonly counts = new Map<string, { role: ServerRole, place: number } & Record<ServerOutcome, number>>()

  /** Counts one outcome; true when it is worth sending at once: anything but an answer, and a server's first answer. */
  note (role: ServerRole, place: number, outcome: ServerOutcome): boolean {
    if (place < 1) return false
    const key = `${role} ${String(place)}`
    let counts = this.counts.get(key)
    const first = counts === undefined
    if (counts === undefined) {
      counts = { role, place, answered: 0, cut: 0, refused: 0, silent: 0, nameNotFound: 0, unreachable: 0 }
      this.counts.set(key, counts)
    }
    counts[outcome]++
    return first || outcome !== 'answered'
  }

  snapshot (): ServerCounts[] {
    return [...this.counts.values()].map((counts) => ({ ...counts }))
  }
}

/** `fetch`, telling `note` how each request ended. One the caller cancelled says nothing of the server. */
export function countedFetch (fetch: WebFetch, note: (outcome: ServerOutcome) => void): WebFetch {
  return async (url, init) => {
    try {
      const response = await fetch(url, init)
      note(response.ok ? 'answered' : 'refused')
      return response
    } catch (error) {
      const signal = init?.signal
      if (signal?.aborted !== true || (signal.reason as { name?: unknown } | undefined)?.name === 'TimeoutError') note(outcomeOf(problemOf(error)))
      throw error
    }
  }
}
