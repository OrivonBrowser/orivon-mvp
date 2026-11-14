// What the verifier host's requests are signed in to a front with: the name front's or the bridge's own secret for its own port, or the shared front's for the
// port the requests are pointed at while the whole browser is on a tunnel, and nothing for any other proxy, a tunnel profile's front included, which no setting
// of those requests names. Electron-free over the sources it is handed.

import type { RouteChallengeSource } from './lookup-session.js'
import { hostRoadFrontPort } from './host-road.js'

export interface HostFrontSources {
  readonly nameFront: RouteChallengeSource
  readonly bridge: RouteChallengeSource
  /** The credentials of the shared identity's front listening on `port`. */
  readonly sharedFront: (port: number) => ReturnType<RouteChallengeSource>
}

export function hostFrontCredentials (sources: HostFrontSources): RouteChallengeSource {
  return (info) => {
    if (!info.isProxy || info.host !== '127.0.0.1') return undefined
    return sources.nameFront(info) ?? sources.bridge(info) ?? (info.port === hostRoadFrontPort() ? sources.sharedFront(info.port) : undefined)
  }
}
