// What main answers when the verifier host's own request (a gateway, a chain node, a checkpoint, a DNS-over-HTTPS server) meets the sign-in of the
// proxy that carries it. The host is forked with `respondToAuthRequestsFromMainProcess` and no session, so its requests use the application's network context
// (`app.setProxy`, which points them at a front of Orivon's) and the sign-in is raised here as the application's `login` event, with no web contents and the
// process's `pid` in the request's details: the front's secret never enters the host. A challenge from the host's process is answered here for the one front
// its requests are pointed at, or cancelled, and no other listener sees it; a challenge from a page or any other process is left to them.
// Pure over the process and the credentials it is handed: no `electron` value. Tied to Electron (the event's shape).

import type { RouteChallengeSource } from '../route/lookup-session.js'

type Answer = (username?: string, password?: string) => void

/** The part of a `UtilityProcess` this reads: its pid once it has spawned, until it has exited. */
export interface ForkedHost {
  readonly pid: number | undefined
  once (event: 'spawn' | 'exit', listener: () => void): unknown
}

export interface HostLogin {
  /** Notes a process the verifier host was forked as: its requests' sign-ins are answered here from the moment it spawns until it exits. */
  readonly forked: (child: ForkedHost) => void
  /** For the application's `login` listener, ahead of every other: whether the challenge came from the host's process, which is then answered or cancelled and is left to no one else. */
  readonly answer: (contents: unknown, details: unknown, info: unknown, callback: Answer) => boolean
}

function pidOf (details: unknown): number | undefined {
  if (typeof details !== 'object' || details === null) return undefined
  const { pid } = details as { readonly pid?: unknown }
  return typeof pid === 'number' ? pid : undefined
}

function challengeOf (info: unknown): Parameters<RouteChallengeSource>[0] | undefined {
  if (typeof info !== 'object' || info === null) return undefined
  const { isProxy, host, port } = info as Record<string, unknown>
  return typeof isProxy === 'boolean' && typeof host === 'string' && typeof port === 'number' ? { isProxy, host, port } : undefined
}

/**
 * `credentials` answers the challenge of the front the host's requests are pointed at, for that front's own port on this computer, and of no other. A proxy's challenge it has nothing for is
 * left to the other listeners while `systemProxy` says the host's requests leave by the system's own settings: that proxy is the person's to sign in to. Every other is cancelled here.
 */
export function createHostLogin (credentials: RouteChallengeSource, systemProxy: () => boolean = () => false): HostLogin {
  const live = new Set<number>()
  return {
    forked: (child) => {
      let noted: number | undefined
      const note = (): void => {
        if (noted !== undefined || child.pid === undefined) return
        noted = child.pid
        live.add(noted)
      }
      note()
      child.once('spawn', note)
      child.once('exit', () => { if (noted !== undefined) live.delete(noted) })
    },
    answer: (contents, details, info, callback) => {
      const pid = pidOf(details)
      if (contents !== null || pid === undefined || !live.has(pid)) return false
      const asked = challengeOf(info)
      const given = asked === undefined ? undefined : credentials(asked)
      if (given === undefined && asked?.isProxy === true && systemProxy()) return false
      if (given === undefined) callback()
      else callback(given.username, given.password)
      return true
    }
  }
}
