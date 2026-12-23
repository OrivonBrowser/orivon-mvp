// Every session a website runs in: the default one, and the session of its own a website gets when its tunnel state
// differs from the browser's default (`../route/site-partition.ts`). What must guard or adjust a website's requests
// installs through `forEachWebsiteSession`, so a website that moves into a session of its own keeps the privacy
// settings, the content blocks and the verifier's stamps it had in the shared one.
// Tied to Electron: the default session is Electron's.
import { session } from 'electron'
import type { Session } from 'electron'
import type { PageWay, TunnelKind } from '../route/route-state.js'

const announced = new Set<Session>()
/** A session an installer failed on stays refused: running the installers again would put some of them on it twice. */
const failed = new Map<Session, AggregateError>()
/** The tunnel of each session that belongs to a tunnel profile (an installed tunnel's, the proxy's or the shared installed key's): what the verifier is told of the requests made in them. */
const tunnelProfiles = new WeakMap<Session, TunnelKind>()
/** The session name of each profile session announced (`persist:tunnel-profile`, `direct-profile-memory`, ...). */
const partitions = new WeakMap<Session, string>()
/** `tunnel` is the tunnel of the session every website whose entry is that tunnel shares, one for each; undefined for any other session. `partition` is the name of a profile session, undefined for any other. */
type Installer = (target: Session, tunnel: TunnelKind | undefined, partition: string | undefined) => void
const listeners = new Set<Installer>()

/** Calls `install` with the default session now, with every website session already announced, and with each new one as it is announced. */
export function forEachWebsiteSession (install: Installer): void {
  listeners.add(install)
  install(session.defaultSession, undefined, undefined)
  for (const target of announced) install(target, tunnelProfiles.get(target), partitions.get(target))
}

/**
 * A website session exists; every installer runs on it. Every installer runs even when one throws, and the failure is
 * rethrown at the end: a session that is missing a guard must not be used, so the caller refuses it.
 */
export function announceWebsiteSession (target: Session, tunnel?: TunnelKind, partition?: string): void {
  const earlier = failed.get(target)
  if (earlier !== undefined) throw earlier
  if (announced.has(target)) return
  announced.add(target)
  if (tunnel !== undefined) tunnelProfiles.set(target, tunnel)
  if (partition !== undefined) partitions.set(target, partition)
  const failures: unknown[] = []
  for (const install of [...listeners]) {
    try {
      install(target, tunnel, partition)
    } catch (error) {
      failures.push(error)
    }
  }
  if (failures.length > 0) {
    const error = new AggregateError(failures, 'a website session could not be fitted with everything it needs')
    failed.set(target, error)
    throw error
  }
}

/** The way of a page in `target` (`PageWay`), when it is a session websites run in: the tunnel of a profile's, `own` for the default one and the direct profile's. Undefined for any other session, one made for a single tab among them. */
export function wayOfWebsiteSession (target: Session): PageWay | undefined {
  if (target === session.defaultSession) return 'own'
  return partitions.has(target) ? tunnelProfiles.get(target) ?? 'own' : undefined
}

/** The default session and every website session announced so far. */
export function websiteSessions (): Session[] {
  return [session.defaultSession, ...announced]
}
